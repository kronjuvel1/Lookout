// Lookout for i server.
// - Collects from IBM i on a fixed interval, whether or not anyone is watching.
// - Serves the dashboard, a JSON API, Prometheus metrics and Kubernetes-style health probes.
// No framework. The only optional dependency is the `odbc` package (live mode).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join, normalize, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine, RANGES } from '../public/js/engine.js';
import { createDemo } from '../public/js/demo.js';
import { QUERIES, OPTIONAL, FALLBACKS, mapSnapshot } from './queries.js';
import { renderMetrics } from './metrics.js';
import { log } from './log.js';
import { createAuth, parseUsers, readCookie } from './auth.js';
import { createReports } from './report.js';
import { createIncidentStore } from './incidents.js';
import { createAuditLog } from './audit.js';
import { createScheduleStore, runDue } from './schedules.js';
import { randomBytes } from 'node:crypto';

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
// Reports read weeks of history from Prometheus when it is set; otherwise the last 24 hours in memory.
const PROMETHEUS_URL = env.PROMETHEUS_URL?.replace(/\/$/, '') || null;
const TRUST_PROXY = env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true';
const COOKIE_SECURE = env.COOKIE_SECURE === '1' || env.COOKIE_SECURE === 'true';
const SESSION_COOKIE = 'lookout_session';
// Behind an ingress, refuse /metrics on requests that came through the proxy, so
// Prometheus can scrape inside the cluster while the internet cannot.
const METRICS_DENY_PROXIED = env.METRICS_DENY_PROXIED === '1' || env.METRICS_DENY_PROXIED === 'true';

// ---------- sign-in ----------
let auth = null;
let users = new Map();
try {
  users = parseUsers(env.LOOKOUT_USERS || '');
  if (users.size) {
    let secret = env.SESSION_SECRET;
    if (!secret || secret.length < 32) {
      secret = randomBytes(32).toString('hex');
      log.warn('SESSION_SECRET is not set (or shorter than 32 characters); everyone is signed out when Lookout for i restarts');
    }
    auth = createAuth({ users, secret, ttlMs: Number(env.SESSION_HOURS || 12) * 3600e3 });
  }
  if (!auth && (env.AUTH_REQUIRED === '1' || env.AUTH_REQUIRED === 'true')) {
    log.error('AUTH_REQUIRED is set but LOOKOUT_USERS is empty', { hint: 'Create a user with npm run add-user -- <name>' });
    process.exit(1);
  }
} catch (e) {
  log.error('could not read LOOKOUT_USERS', { error: e.message });
  process.exit(1);
}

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
// Which variant of each query works on this system (0 = the query itself), and why the first failed.
const preferred = {}, fallbackWhy = {};
// A query that ran past QUERY_TIMEOUT_MS and may still be running on the IBM i. Lookout stops
// waiting for it, but it cannot cancel it from here (the odbc package has no cancel call), so
// its connection is set aside and closed once the query ends, and no new connection is opened
// while it runs. That keeps a struggling IBM i from piling up one abandoned query per cycle.
let stuck = null;
class QueryTimeout extends Error {}
if (LIVE) {
  try { odbc = (await import('odbc')).default; } catch {
    log.error('odbc package missing', { hint: 'Run npm install odbc and install the IBM i Access ODBC driver.' });
    process.exit(1);
  }
  // Also asks the driver for a statement time limit (SQL_ATTR_QUERY_TIMEOUT, whole seconds), so the
  // IBM i can end the query itself where it honours it.
  const QUERY_TIMEOUT_S = Math.max(1, Math.ceil(QUERY_TIMEOUT / 1000));
  const abandon = (c, p, what) => {
    stuck = { what, since: Date.now() };
    conn = null;
    p.catch(() => {}).finally(() => { stuck = null; c?.close().catch(() => {}); log.info('abandoned query finished; its connection is closed', { query: what }); });
  };
  source = async () => {
    if (stuck) throw new Error(`${stuck.what} is still running on the IBM i after ${Math.round((Date.now() - stuck.since) / 1000)} s. Lookout for i waits for it to end before it connects again.`);
    try {
      if (!conn) {
        const p = odbc.connect(connectionString);
        try { conn = await withTimeout(p, QUERY_TIMEOUT, 'Connecting'); } catch (e) {
          p.then((c) => c.close()).catch(() => {}); // a late connection is closed, not leaked
          throw e;
        }
      }
      const rows = {}, timings = {}, queryErrors = {}, queryFallbacks = {};
      const run = async (name, sql) => {
        const c = conn, p = c.query(sql, { timeout: QUERY_TIMEOUT_S });
        // Wait a little past the driver's limit, so a query the IBM i ends itself comes back as an error.
        try { return await withTimeout(p, QUERY_TIMEOUT_S * 1000 + 2000, `Query ${name}`); } catch (e) {
          if (e.odbcErrors?.[0]?.state === 'HYT00') throw new QueryTimeout(`Query ${name} ran past ${QUERY_TIMEOUT_S} s and the IBM i ended it.`);
          if (!/timed out after/.test(e.message)) throw e;
          abandon(c, p, `Query ${name}`);
          throw new QueryTimeout(`Query ${name} did not finish within ${QUERY_TIMEOUT_S} s. Lookout for i stopped waiting and set its connection aside.`);
        }
      };
      for (const [name, sql] of Object.entries(QUERIES)) {
        const t0 = performance.now();
        // The query itself, then its older-release variants. Start with the one that worked last
        // time, so a system that needs a fallback doesn't run a failing query on every collection.
        const variants = [[null, sql], ...(FALLBACKS[name] || [])];
        const order = [preferred[name] || 0, ...variants.keys()].filter((i, k, a) => a.indexOf(i) === k);
        let done = false, firstErr = null, lastErr = null;
        for (const i of order) {
          const [label, q] = variants.at(i);
          try {
            rows[name] = await run(name, q);
            if (label) {
              queryFallbacks[name] = `Using ${label}${fallbackWhy[name] ? `: ${fallbackWhy[name]}` : ''}`;
              if (preferred[name] !== i) log.info('using an older-release query', { query: name, variant: label, reason: fallbackWhy[name] || null });
            }
            preferred[name] = i;
            done = true;
            break;
          } catch (e) {
            // A timeout is not a missing column: trying an older variant on a busy system only adds load.
            if (e instanceof QueryTimeout) throw e;
            const msg = e.odbcErrors?.[0]?.message || e.message;
            if (i === 0) fallbackWhy[name] = msg;
            firstErr ??= msg; lastErr = e;
          }
        }
        if (!done) {
          if (!OPTIONAL.has(name)) throw lastErr;
          rows[name] = [];
          queryErrors[name] = fallbackWhy[name] || firstErr;
        }
        timings[name] = +(performance.now() - t0).toFixed(1);
      }
      const failed = Object.keys(queryErrors).sort().join(',');
      if (failed !== lastFailed) {
        if (failed) log.warn('some queries failed; showing the rest', { queryErrors });
        else if (lastFailed) log.info('all queries succeeding again');
        lastFailed = failed;
      }
      return { snapshot: mapSnapshot(rows), timings, queryErrors, queryFallbacks };
    } catch (e) {
      // Reconnect next time. A connection with an abandoned query is closed when that query ends.
      if (!(e instanceof QueryTimeout)) {
        const c = conn; conn = null;
        try { await c?.close(); } catch {}
      }
      throw new Error(e.odbcErrors?.[0]?.message || e.message);
    }
  };
} else {
  demo = createDemo();
  source = demo.source;
}

const engine = createEngine({ source, version });
if (demo) engine.seed(demo.backfill());
const reports = createReports({ engine, live: LIVE, prometheusUrl: PROMETHEUS_URL, version, log });
const incidents = createIncidentStore({ file: env.LOOKOUT_INCIDENTS_FILE || null, log });
const admins = new Set((env.LOOKOUT_ADMINS || '').split(',').map((x) => x.trim()).filter(Boolean));
// With no admin list every signed-in user is an admin (nothing changes for existing setups);
// once LOOKOUT_ADMINS is set, everyone else is a read-only viewer.
const roleOf = (u) => (!u ? null : (!admins.size || admins.has(u)) ? 'admin' : 'viewer');
const audit = createAuditLog({ file: env.LOOKOUT_AUDIT_FILE || null, log });
audit.record({ action: 'server.start', detail: `Lookout for i ${version} started` });
const schedules = createScheduleStore({ file: env.LOOKOUT_SCHEDULES_FILE || null, log });
const REPORT_DIR = env.LOOKOUT_REPORT_DIR || null;
// Generate any due scheduled reports. Cheap to scan each cycle; isDue gates by cadence so a
// report is produced only when it comes due. Writing to disk needs LOOKOUT_REPORT_DIR; email or
// other delivery to the schedule's recipients is the deployment's integration to add.
let schedBusy = false;
async function runSchedules() {
  if (schedBusy) return;
  schedBusy = true;
  try {
    const ran = await runDue({
      store: schedules, dir: REPORT_DIR, log,
      generate: async (s) => { const d = await reports.digest({ type: s.type, env: s.env }); return reports.render(d, s.format === 'pdf' ? 'html' : s.format); },
    });
    for (const r of ran) audit.record({ action: 'report.scheduled', detail: `${r.id}: ${r.detail}` });
  } catch (e) { log.warn('schedule run failed', { error: e.message }); }
  finally { schedBusy = false; }
}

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
  await runSchedules();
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
    reports: { source: reports.source() },
    intervalMs: INTERVAL,
  };
  return s;
}

// ---------- http ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.webp': 'image/webp', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
// Content-Security-Policy. The app is self-contained: no CDNs, fonts or third-party scripts, so
// everything is 'self'. script-src is hash-locked — the only inline scripts are the tiny theme/
// sidebar bootstraps in the HTML pages, pinned by sha256 so nothing else inline can run (no
// 'unsafe-inline', no 'unsafe-eval'). Inline style attributes are used throughout the rendered
// views, so style-src allows them; they can't execute script. The hashes are worked out at start-up
// from the inline <script> blocks in the pages themselves, so editing one never breaks the page.
const INLINE_HASHES = ['app.html', 'login.html', 'index.html'].flatMap((f) => {
  let html = '';
  try { html = readFileSync(fileURLToPath(new URL(`../public/${f}`, import.meta.url)), 'utf8'); } catch { return []; }
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
});
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "manifest-src 'self'",
  `script-src 'self' ${[...new Set(INLINE_HASHES)].join(' ')}`,
].join('; ');
// Deny powerful browser features the dashboard never uses.
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=(), browsing-topics=()';
const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': CSP,
  'permissions-policy': PERMISSIONS_POLICY,
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};
const send = (res, code, body, type, extra = {}) => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...SECURITY, ...extra });
  res.end(body);
};
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json');
const clientOf = (req) => (TRUST_PROXY && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
const secureReq = (req) => COOKIE_SECURE || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
const sessionCookie = (req, value, maxAgeS) => [
  `${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeS}`, secureReq(req) ? 'Secure' : '',
].filter(Boolean).join('; ');
function readJson(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}
// Pages and endpoints anyone may reach. /metrics, /healthz and /readyz stay open for Prometheus
// and probes; the office deployment keeps /metrics off the network at the proxy.
const OPEN = new Set(['/login', '/login.html', '/auth/login', '/auth/me', '/healthz', '/readyz', '/metrics', '/favicon.svg', '/manifest.webmanifest', '/css/base.css', '/css/tokens.css', '/css/lookout.css']);
// Images are public so the sign-in page can show the logo; none of them carry data.
const OPEN_PREFIX = ['/img/', '/fonts/'];
const isOpen = (p) => OPEN.has(p) || OPEN_PREFIX.some((x) => p.startsWith(x));
// Browsers send Origin on POST; refuse a sign-in posted from another site.
const sameOrigin = (req) => {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === (TRUST_PROXY && req.headers['x-forwarded-host'] || req.headers.host); } catch { return false; }
};

async function handle(req, res) {
  const t0 = performance.now();
  const url = new URL(req.url, 'http://localhost');
  res.on('finish', () => {
    const fields = { method: req.method, path: url.pathname, status: res.statusCode, ms: +(performance.now() - t0).toFixed(1) };
    if (url.pathname.startsWith('/api/') || url.pathname === '/metrics' || res.statusCode >= 400) log.info('request', fields);
    else log.debug('request', fields);
  });
  const isPost = req.method === 'POST';
  const isDelete = req.method === 'DELETE';
  const postable = url.pathname.startsWith('/auth/') || url.pathname === '/api/incidents' || url.pathname === '/api/schedules';
  if (!['GET', 'HEAD'].includes(req.method) && !(isPost && postable) && !(isDelete && url.pathname === '/api/schedules')) return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' });
  // Changes come only from this site's own pages, as JSON (a cross-site form can't send JSON).
  if (url.pathname.startsWith('/api/') && (isPost || isDelete)
    && (!sameOrigin(req) || (isPost && !(req.headers['content-type'] || '').startsWith('application/json')))) return json(res, 403, { error: 'Refused.' });

  // ---------- sign-in endpoints ----------
  if (url.pathname === '/auth/login' && isPost) {
    if (!auth) return json(res, 404, { error: 'Sign-in is not turned on.' });
    if (!sameOrigin(req) || !(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 403, { error: 'Refused.' });
    let body;
    try { body = await readJson(req); } catch { return json(res, 400, { error: 'Send a user name and password.' }); }
    const client = clientOf(req);
    const r = await auth.login(body.username, body.password, client);
    if (!r.ok) {
      log.warn('sign-in failed', { user: String(body.username || '').slice(0, 32), client, status: r.status });
      audit.record({ user: String(body.username || '').slice(0, 32), client, action: 'auth.login_failed', detail: `status ${r.status}` });
      return json(res, r.status, { error: r.error });
    }
    log.info('signed in', { user: r.user, client });
    audit.record({ user: r.user, role: roleOf(r.user), client, action: 'auth.login', detail: 'Signed in' });
    return send(res, 200, JSON.stringify({ ok: true, user: r.user, role: roleOf(r.user) }), 'application/json', { 'set-cookie': sessionCookie(req, r.token, Math.floor(auth.ttlMs / 1000)) });
  }
  if (url.pathname === '/auth/logout' && isPost) {
    if (!sameOrigin(req)) return json(res, 403, { error: 'Refused.' });
    const who = auth ? auth.check(readCookie(req.headers.cookie, SESSION_COOKIE)) : null;
    if (who) audit.record({ user: who, role: roleOf(who), client: clientOf(req), action: 'auth.logout', detail: 'Signed out' });
    return send(res, 204, '', 'text/plain', { 'set-cookie': sessionCookie(req, '', 0) });
  }
  const user = auth ? auth.check(readCookie(req.headers.cookie, SESSION_COOKIE)) : null;
  if (url.pathname === '/auth/me') return json(res, 200, { auth: Boolean(auth), user, role: roleOf(user) });
  if (url.pathname === '/login' || url.pathname === '/login.html') {
    if (!auth || user) return send(res, 302, '', 'text/plain', { location: '/' });
    return send(res, 200, await readFile(join(ROOT, 'login.html')), TYPES['.html']);
  }
  if (auth && !user && !isOpen(url.pathname)) {
    if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'Sign in required.', signIn: '/login' });
    const next = url.pathname + url.search;
    return send(res, 302, '', 'text/plain', { location: `/login?next=${encodeURIComponent(next)}` });
  }

  switch (url.pathname) {
    case '/metrics':
      if (METRICS_DENY_PROXIED && (req.headers['x-forwarded-for'] || req.headers.forwarded)) return send(res, 404, 'Not found', 'text/plain');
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
    case '/api/report':
    case '/api/report/data':
      return reports.handle(req, url, res, send);
    case '/api/report/summary':
      return reports.summaryHandle(req, url, res, send, null);
    case '/api/schedules': {
      // Scheduled report definitions. Anyone signed in may view; administrators manage them.
      if (isPost) {
        if (auth && roleOf(user) !== 'admin') return json(res, 403, { error: 'Read-only access: scheduled reports need an administrator.' });
        let body;
        try { body = await readJson(req); } catch { return json(res, 400, { error: 'Bad schedule data.' }); }
        if (body.action === 'run' && body.id) {
          const s = schedules.get(body.id);
          if (!s) return json(res, 404, { error: 'No such schedule.' });
          try { const d = await reports.digest({ type: s.type, env: s.env }); const r = reports.render(d, s.format === 'pdf' ? 'html' : s.format); schedules.markRun(s.id, 'run on request'); audit.record({ user, role: roleOf(user), client: clientOf(req), action: 'report.run', detail: `${s.id} (${s.type})` }); return json(res, 200, { ok: true, schedule: schedules.get(s.id), preview: r.body.slice(0, 200000) }); }
          catch (e) { return json(res, 502, { error: e.message }); }
        }
        try {
          const saved = schedules.upsert({ ...body, createdBy: user || null }); // who is signed in, not what the browser says
          audit.record({ user, role: roleOf(user), client: clientOf(req), action: 'report.schedule', detail: `${saved.name} (${saved.type}, ${saved.format})` });
          return json(res, 200, { schedules: schedules.list() });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (isDelete) {
        if (auth && roleOf(user) !== 'admin') return json(res, 403, { error: 'Administrators only.' });
        const id = url.searchParams.get('id');
        const ok = id && schedules.remove(id);
        if (ok) audit.record({ user, role: roleOf(user), client: clientOf(req), action: 'report.schedule_delete', detail: id });
        return json(res, ok ? 200 : 404, ok ? { schedules: schedules.list() } : { error: 'No such schedule.' });
      }
      return json(res, 200, { schedules: schedules.list(), reportDir: Boolean(REPORT_DIR) });
    }
    case '/api/history': {
      const range = RANGES[url.searchParams.get('range')] ? url.searchParams.get('range') : '1h';
      return json(res, 200, engine.series(RANGES[range]));
    }
    case '/api/incidents': {
      // Lookout for i's own incident workflow state. This never touches the IBM i.
      if (isPost) {
        if (auth && roleOf(user) !== 'admin') return json(res, 403, { error: 'Read-only access: incident changes need an administrator.' });
        let body;
        // The whole incident state (notes and the archive of past incidents) is sent each time.
        try { body = await readJson(req, 2 * 1024 * 1024); } catch { return json(res, 400, { error: 'Bad incident data.' }); }
        const saved = incidents.set(body);
        audit.record({ user, role: roleOf(user), client: clientOf(req), action: 'incidents.update', detail: `${(body.overlay && Object.keys(body.overlay).length) || 0} incidents tracked` });
        return json(res, 200, saved);
      }
      return json(res, 200, incidents.get());
    }
    case '/api/audit': {
      if (auth && roleOf(user) !== 'admin') return json(res, 403, { error: 'Administrators only.' });
      return json(res, 200, { entries: audit.list(200) });
    }
    case '/api/users': {
      if (auth && roleOf(user) !== 'admin') return json(res, 403, { error: 'Administrators only.' });
      return json(res, 200, { users: [...users.keys()].map((name) => ({ name, role: roleOf(name) })) });
    }
  }

  // Clean URLs, as on Vercel: /app serves app.html.
  const path = url.pathname === '/' ? '/index.html' : extname(url.pathname) ? url.pathname : `${url.pathname.replace(/\/$/, '')}.html`;
  let rel;
  try { rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''); } catch { return send(res, 400, 'Bad request', 'text/plain'); }
  const file = join(ROOT, rel);
  if (!file.startsWith(ROOT + sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    send(res, 200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream', { 'cache-control': 'no-cache' });
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

// An unexpected error in one request answers 500 instead of stopping the server.
const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    log.error('request failed', { path: req.url?.slice(0, 200), error: e.message });
    if (!res.headersSent) send(res, 500, 'Internal error', 'text/plain'); else res.destroy();
  });
});

server.listen(PORT, HOST, () => {
  log.info('lookout started', { version, url: `http://${HOST}:${PORT}`, signIn: auth ? 'on' : 'off', mode: LIVE ? 'live' : 'demo', host: LIVE ? env.IBMI_HOST || 'connection string' : null, intervalMs: INTERVAL, alertmanager: ALERTMANAGER_URL || null, reports: reports.source() });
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
