// Lookout for i server.
// - Collects from IBM i on a fixed interval, whether or not anyone is watching.
// - Serves the dashboard, a JSON API, Prometheus metrics and Kubernetes-style health probes.
// No framework. The only optional dependency is the `odbc` package (live mode).
//
// This file wires the parts together and runs the collection loop:
//   config.js        settings from the environment
//   access.js        sign-in and roles
//   collector.js     the live IBM i data source (ODBC)
//   alertmanager.js  the optional Alertmanager client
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
import { createAlertmanager } from './alertmanager.js';
import { createHandler } from './routes.js';
import { createReports } from './report.js';
import { createIncidentStore } from './incidents.js';
import { createAuditLog } from './audit.js';
import { createScheduleStore, runDue } from './schedules.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', 'public');
const { version } = JSON.parse(await readFile(join(here, '..', 'package.json'), 'utf8'));
const config = readConfig(process.env);

// ---------- sign-in ----------
let access;
try { access = createAccess(config, log); } catch (e) {
  if (!(e instanceof AccessError)) throw e;
  log.error(e.message, e.hint ? { hint: e.hint } : undefined);
  process.exit(1);
}

// ---------- data source ----------
let live = null, demo = null;
if (config.live) {
  let odbc;
  try { odbc = (await import('odbc')).default; } catch {
    log.error('odbc package missing', { hint: 'Run npm install odbc and install the IBM i Access ODBC driver.' });
    process.exit(1);
  }
  live = createLiveSource({ odbc, connectionString: config.connectionString, queryTimeoutMs: config.queryTimeoutMs, log });
} else {
  demo = createDemo();
}

const engine = createEngine({ source: live ? live.source : demo.source, version });
if (demo) engine.seed(demo.backfill());
const reports = createReports({ engine, live: config.live, prometheusUrl: config.prometheusUrl, version, log });
const incidents = createIncidentStore({ file: config.incidentsFile, log });
const audit = createAuditLog({ file: config.auditFile, log });
audit.record({ action: 'server.start', detail: `Lookout for i ${version} started` });
const schedules = createScheduleStore({ file: config.schedulesFile, log });
const alertmanager = createAlertmanager({ url: config.alertmanagerUrl, log });
const app = createHandler({ config, root: ROOT, version, access, engine, reports, incidents, audit, schedules, alertmanager, log });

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

server.listen(config.port, config.host, () => {
  log.info('lookout started', {
    version, url: `http://${config.host}:${config.port}`, signIn: access.auth ? 'on' : 'off', mode: config.live ? 'live' : 'demo',
    host: config.live ? config.ibmiHost || 'connection string' : null, intervalMs: config.intervalMs, alertmanager: config.alertmanagerUrl, reports: reports.source(),
  });
  cycle();
});

// Graceful shutdown for docker stop and Kubernetes.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down', { signal: sig });
    clearTimeout(timer);
    server.close();
    await live?.close();
    setTimeout(() => process.exit(0), 200).unref();
  });
}
