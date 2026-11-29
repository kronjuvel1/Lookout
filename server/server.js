// Lookout server.
// - Collects from IBM i on a fixed interval, whether or not anyone is watching.
// - Serves the dashboard, a JSON API, Prometheus metrics and Kubernetes-style health probes.
// No framework. The only optional dependency is the `odbc` package (live mode).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine, RANGES } from '../public/js/engine.js';
import { createDemo } from '../public/js/demo.js';
import { QUERIES, OPTIONAL, SYSTEM_FALLBACK, mapSnapshot } from './queries.js';
import { renderMetrics } from './metrics.js';
import { log } from './log.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', 'public');
const { version } = JSON.parse(await readFile(join(here, '..', 'package.json'), 'utf8'));

const env = process.env;
const PORT = Number(env.PORT || 8080);
const HOST = env.BIND || '127.0.0.1';
const INTERVAL = Number(env.COLLECT_INTERVAL_MS || 15000);
const QUERY_TIMEOUT = Number(env.QUERY_TIMEOUT_MS || 10000);
const ALERTMANAGER_URL = env.ALERTMANAGER_URL?.replace(/\/$/, '');
const GRAFANA_URL = env.GRAFANA_URL || null;

const connectionString = env.IBMI_CONNECTION_STRING || (env.IBMI_HOST
  ? [
      'DRIVER=IBM i Access ODBC Driver', `SYSTEM=${env.IBMI_HOST}`,
      `UID=${env.IBMI_USER || ''}`, `PWD=${env.IBMI_PASSWORD || ''}`,
      'NAM=1', 'CCSID=1208', 'TRANSLATE=1',
    ].join(';')
  : null);
const LIVE = Boolean(connectionString) && env.DEMO !== '1';

// ---------- data source ----------
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms))]);

let source, conn = null, odbc = null, demo = null, lastFailed = '';
if (LIVE) {
  try { odbc = (await import('odbc')).default; } catch {
    log.error('odbc package missing', { hint: 'Run npm install odbc and install the IBM i Access ODBC driver.' });
    process.exit(1);
  }
  source = async () => {
    try {
      conn ??= await withTimeout(odbc.connect(connectionString), QUERY_TIMEOUT, 'Connecting');
      const rows = {}, timings = {}, queryErrors = {};
      const run = (name, sql) => withTimeout(conn.query(sql), QUERY_TIMEOUT, `Query ${name}`);
      for (const [name, sql] of Object.entries(QUERIES)) {
        const t0 = performance.now();
        try {
          rows[name] = await run(name, sql);
        } catch (e) {
          const msg = e.odbcErrors?.[0]?.message || e.message;
          if (name === 'system') {
            // Older releases, or profiles without authority to the table function.
            rows.system = await run('system', SYSTEM_FALLBACK);
            queryErrors.system = `Using QSYS2.SYSTEM_STATUS_INFO instead: ${msg}`;
          } else if (OPTIONAL.has(name)) {
            rows[name] = [];
            queryErrors[name] = msg;
          } else throw e;
        }
        timings[name] = +(performance.now() - t0).toFixed(1);
      }
      const failed = Object.keys(queryErrors).sort().join(',');
      if (failed !== lastFailed) {
        if (failed) log.warn('some queries failed; showing the rest', { queryErrors });
        else if (lastFailed) log.info('all queries succeeding again');
        lastFailed = failed;
      }
      return { snapshot: mapSnapshot(rows), timings, queryErrors };
    } catch (e) {
      const c = conn; conn = null; // reconnect next time
      try { await c?.close(); } catch {}
      throw new Error(e.odbcErrors?.[0]?.message || e.message);
    }
  };
} else {
  demo = createDemo();
  source = demo.source;
}

const engine = createEngine({ source, version });
if (demo) engine.seed(demo.backfill());

// ---------- Alertmanager (optional) ----------
let am = { configured: Boolean(ALERTMANAGER_URL), ok: null, error: null, alerts: [] };
async function pollAlertmanager() {
  if (!ALERTMANAGER_URL) return;
  try {
    const res = await withTimeout(fetch(`${ALERTMANAGER_URL}/api/v2/alerts?active=true&silenced=false&inhibited=false`), 5000, 'Alertmanager');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = await res.json();
    am = {
      ...am, ok: true, error: null,
      alerts: list.map((a) => ({
        key: a.fingerprint, name: a.labels.alertname, severity: a.labels.severity || 'warning', state: 'firing',
        labels: Object.fromEntries(Object.entries(a.labels).filter(([k]) => !['alertname', 'severity'].includes(k))),
        summary: a.annotations?.summary || a.annotations?.description || '', since: Date.parse(a.startsAt), startsAt: Date.parse(a.startsAt),
      })),
    };
  } catch (e) {
    am = { ...am, ok: false, error: e.message };
    log.warn('alertmanager poll failed', { error: e.message });
  }
}

// ---------- collection loop ----------
let lastScrape = null, timer = null, stopping = false;
async function cycle() {
  const t0 = performance.now();
  try {
    await engine.collect();
    log.debug('collection ok', { ms: Math.round(performance.now() - t0) });
  } catch (e) {
    log.error('collection failed', { error: e.message, ms: Math.round(performance.now() - t0) });
  }
  await pollAlertmanager();
  if (!stopping) timer = setTimeout(cycle, INTERVAL);
}

function snapshotPayload() {
  const s = engine.snapshot();
  if (!s) return null;
  if (am.configured && am.ok) s.alerts = { ...s.alerts, source: 'alertmanager', firing: am.alerts };
  s.source = LIVE ? 'live' : 'demo';
  s.integrations = {
    prometheus: { lastScrape },
    alertmanager: { configured: am.configured, ok: am.ok, error: am.error },
    grafana: { url: GRAFANA_URL },
    intervalMs: INTERVAL,
  };
  return s;
}

// ---------- http ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const SECURITY = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' };
const send = (res, code, body, type, extra = {}) => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...SECURITY, ...extra });
  res.end(body);
};
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json');

const server = createServer(async (req, res) => {
  const t0 = performance.now();
  const url = new URL(req.url, 'http://localhost');
  res.on('finish', () => {
    const fields = { method: req.method, path: url.pathname, status: res.statusCode, ms: +(performance.now() - t0).toFixed(1) };
    if (url.pathname.startsWith('/api/') || url.pathname === '/metrics' || res.statusCode >= 400) log.info('request', fields);
    else log.debug('request', fields);
  });
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' });

  switch (url.pathname) {
    case '/metrics':
      lastScrape = Date.now();
      return send(res, 200, renderMetrics(engine), 'text/plain; version=0.0.4; charset=utf-8');
    case '/healthz':
      return json(res, 200, { status: 'ok', version });
    case '/readyz': {
      const h = engine.health();
      const fresh = h.lastSuccess && Date.now() - h.lastSuccess < INTERVAL * 3;
      return json(res, fresh ? 200 : 503, { status: fresh ? 'ready' : 'not ready', lastSuccess: h.lastSuccess ? new Date(h.lastSuccess).toISOString() : null, lastError: h.lastError?.message || null });
    }
    case '/api/snapshot': {
      const s = snapshotPayload();
      if (s) return json(res, 200, s);
      const h = engine.health();
      return json(res, h.lastError ? 502 : 503, { error: h.lastError ? `Could not read from IBM i: ${h.lastError.message}` : 'The first collection has not finished yet.' });
    }
    case '/api/history': {
      const range = RANGES[url.searchParams.get('range')] ? url.searchParams.get('range') : '1h';
      return json(res, 200, engine.series(RANGES[range]));
    }
  }

  const rel = normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)).replace(/^([/\\])+/, '');
  const file = join(ROOT, rel);
  if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    send(res, 200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream', { 'cache-control': 'no-cache' });
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
});

server.listen(PORT, HOST, () => {
  log.info('lookout started', { version, url: `http://${HOST}:${PORT}`, mode: LIVE ? 'live' : 'demo', host: LIVE ? env.IBMI_HOST || 'connection string' : null, intervalMs: INTERVAL, alertmanager: ALERTMANAGER_URL || null });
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
    try { await conn?.close(); } catch {}
    setTimeout(() => process.exit(0), 200).unref();
  });
}
