// Lookout for i server.
// - Collects from IBM i on a fixed interval, whether or not anyone is watching.
// - While a dashboard is open, also reads the light figures (CPU, jobs, ASP) about every second
//   and pushes them to it (live.js).
// - Serves the dashboard, a JSON API, Prometheus metrics and Kubernetes-style health probes.
// No framework. The only optional dependency is the `odbc` package (live mode).
//
// This file wires the parts together and runs the collection loop:
//   config.js        settings from the environment
//   access.js        sign-in and roles
//   collector.js     the live IBM i data source (ODBC)
//   live.js          the fast lane: light readings pushed to open dashboards
//   alertmanager.js  the optional Alertmanager client
//   notify.js        alert emails: what is set up, and the "Send test email" button
//   routes.js        the request handler; http.js has its building blocks
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../public/js/engine.js';
import { createDemo } from '../public/js/demo.js';
import { log } from './log.js';
import { readConfig } from './config.js';
import { createAccess, AccessError } from './access.js';
import { createLiveSource } from './collector.js';
import { createFastLane, createLiveReader, demoReader } from './live.js';
import { createAlertmanager } from './alertmanager.js';
import { createNotifier, readNotifyConfig } from './notify.js';
import { createHandler } from './routes.js';
import { createReports } from './report.js';
import { createIncidentStore } from './incidents.js';
import { createAuditLog } from './audit.js';
import { createScheduleStore, runDue } from './schedules.js';
import { createHistoryStore } from './history-store.js';
import { HOUR } from '../public/js/time.js';
import { buildId } from './build.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', 'public');
const { version } = JSON.parse(await readFile(join(here, '..', 'package.json'), 'utf8'));
const build = await buildId(ROOT);
const config = readConfig(process.env);

// ---------- sign-in ----------
let access;
try { access = createAccess(config, log); } catch (e) {
  if (!(e instanceof AccessError)) throw e;
  log.error(e.message, e.hint ? { hint: e.hint } : undefined);
  process.exit(1);
}

// ---------- data source ----------
let live = null, demo = null, liveOdbc = null;
if (config.live) {
  let odbc;
  try { odbc = liveOdbc = (await import('odbc')).default; } catch {
    log.error('odbc package missing', { hint: 'Run npm install odbc and install the IBM i Access ODBC driver.' });
    process.exit(1);
  }
  live = createLiveSource({ odbc, connectionString: config.connectionString, queryTimeoutMs: config.queryTimeoutMs, log });
} else {
  demo = createDemo();
}
// The fast lane reads on a connection of its own, so its baseline is apart from the collection's.
const reader = live ? createLiveReader({ odbc: liveOdbc, connectionString: config.connectionString, queryTimeoutMs: config.queryTimeoutMs, log }) : demoReader(demo);
const lane = createFastLane({ read: reader.read, close: reader.close, intervalMs: config.liveIntervalMs, log });

// History survives a restart: from LOOKOUT_HISTORY_FILE when it is set, and from Prometheus for
// any time before that file's first reading. The demo makes up its own history instead.
const HISTORY_MS = 24 * HOUR;
const history = createHistoryStore({ file: config.live ? config.historyFile : null, keepMs: HISTORY_MS, log });
const engine = createEngine({ source: live ? live.source : demo.source, version, historyMs: HISTORY_MS, onRecord: history.add });
if (demo) engine.seed(demo.backfill());
else engine.restore(history.load());
// Reports read the alert history and what is firing now; the store is created just below.
const reports = createReports({ engine, live: config.live, prometheusUrl: config.prometheusUrl, version, log, environment: config.environment, alertHistory: () => ({ firing: firingNow() }) });
const incidents = createIncidentStore({ file: config.incidentsFile, log });
// Firing alerts as the dashboard shows them: Alertmanager's when it answers, else the built-in rules'.
function firingNow() {
  const am = alertmanager.state();
  return am.configured && am.ok ? am.alerts : engine.state().alerts.firing;
}
const audit = createAuditLog({ file: config.auditFile, log });
audit.record({ action: 'server.start', detail: `Version ${version}, build ${build}` });
const schedules = createScheduleStore({ file: config.schedulesFile, log });
const alertmanager = createAlertmanager({ url: config.alertmanagerUrl, log });
const notifier = createNotifier({ settings: readNotifyConfig(process.env), alertmanagerUrl: config.alertmanagerUrl, systemName: () => engine.state().latest?.system?.name || config.ibmiHost || 'IBM i', log });
const app = createHandler({ config, root: ROOT, version, build, access, engine, reports, incidents, audit, schedules, alertmanager, notifier, lane, log });

// Generate any due scheduled reports. Cheap to scan each cycle; isDue gates by cadence so a
// report is produced only when it comes due. Writing to disk needs LOOKOUT_REPORT_DIR; email or
// other delivery to the schedule's recipients is the deployment's integration to add.
let schedBusy = false;
async function runSchedules() {
  if (schedBusy) return;
  schedBusy = true;
  try {
    const ran = await runDue({ store: schedules, dir: config.reportDir, log, generate: app.renderSchedule });
    for (const r of ran) audit.record({ action: 'report.scheduled', detail: `${r.id}: ${r.detail}` });
  } catch (e) { log.warn('schedule run failed', { error: e.message }); }
  finally { schedBusy = false; }
}

// ---------- collection loop ----------
let timer = null, stopping = false;
async function cycle() {
  const t0 = performance.now();
  try {
    await engine.collect();
    log.debug('collection ok', { ms: Math.round(performance.now() - t0) });
  } catch (e) {
    log.error('collection failed', { error: e.message, ms: Math.round(performance.now() - t0) });
  }
  await alertmanager.poll();
  // Keep the alert history: what fired, and when it started and ended (server/incidents.js).
  // From Alertmanager when it is set up, unless it could not be read this time; else the built-in rules.
  const am = alertmanager.state();
  if (!am.configured) incidents.observe(engine.state().alerts.firing);
  else if (am.ok) incidents.observe(am.alerts);
  app.collected(); // open dashboards fetch the new reading now instead of polling for it
  await notifier.refresh();
  await runSchedules();
  if (!stopping) timer = setTimeout(cycle, config.intervalMs);
}

// An unexpected error in one request answers 500 instead of stopping the server.
const server = createServer((req, res) => {
  app.handle(req, res).catch((e) => {
    log.error('request failed', { path: req.url?.slice(0, 200), error: e.message });
    if (!res.headersSent) app.send(res, 500, 'Internal error', 'text/plain'); else res.destroy();
  });
});

// Fill the hours before the first kept reading from Prometheus, which scraped Lookout for i while it ran.
// It runs beside the first collections; restore() only adds readings older than the ones it has.
async function backfillFromPrometheus() {
  const to = engine.oldest() ?? Date.now(), from = Date.now() - HISTORY_MS;
  if (to - from < config.intervalMs * 2) return;
  try {
    const rows = await reports.recent(from, to, Math.max(15000, config.intervalMs));
    // Prometheus labels a window by its start; a reading belongs at its end. Its extra columns are dropped.
    // A figure Prometheus has no value for stays null ("no data"), not 0.
    const points = rows.map(({ cpuMax: _max, n: _n, ...p }) => ({ ...p, cpu: p.cpu ?? null, msgw: p.msgw ?? null, replies: p.replies ?? null, t: p.t + Math.max(15000, config.intervalMs) })).filter((p) => p.t < to && [p.asp, p.active].every(Number.isFinite));
    if (points.length) { engine.restore({ points }); log.info('history filled from Prometheus', { points: points.length, from: new Date(points[0].t).toISOString() }); }
  } catch (e) { log.warn('history backfill from Prometheus failed', { error: e.message }); }
}

server.listen(config.port, config.host, () => {
  log.info('lookout started', {
    version, url: `http://${config.host}:${config.port}`, signIn: access.auth ? 'on' : 'off', mode: config.live ? 'live' : 'demo',
    host: config.live ? config.ibmiHost || 'connection string' : null, intervalMs: config.intervalMs, liveIntervalMs: lane.enabled ? lane.state().intervalMs : 0, alertmanager: config.alertmanagerUrl, reports: reports.source(),
  });
  cycle();
  if (config.live && config.prometheusUrl) backfillFromPrometheus();
});

// Graceful shutdown for docker stop and Kubernetes.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down', { signal: sig });
    clearTimeout(timer);
    server.close();
    app.closeStreams();
    await Promise.all([live?.close(), lane.shutdown()]);
    setTimeout(() => process.exit(0), 200).unref();
  });
}
