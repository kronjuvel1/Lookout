// The request handler: sign-in, the JSON API, metrics, probes and static files.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RANGES } from '../public/js/engine.js';
import { LONG_RANGES } from '../public/js/trend.js';
import { renderMetrics } from './metrics.js';
import { readCookie } from './auth.js';
import { TYPES, contentSecurityPolicy, responders, readJson, requestInfo, isOpen, serveStatic } from './http.js';

const SESSION_COOKIE = 'lookout_session';
// Without a notifier (tests, older wiring) email shows as not set up.
const NO_NOTIFIER = {
  state: () => ({ email: { state: 'off', missing: [], server: null, from: null, to: [], loaded: null }, heartbeat: { configured: false, loaded: null }, lastTest: null }),
  sendTest: async () => ({ ok: false, status: 'not-set-up', message: 'Email is not set up.' }),
  refresh: async () => {},
};

/**
 * @param {object} ctx
 * @param {ReturnType<import('./config.js').readConfig>} ctx.config
 * @param {string} ctx.root the public/ folder
 * @param {string} ctx.version
 * @param {string} [ctx.build] fingerprint of the dashboard's files (build.js)
 * @param {ReturnType<import('./access.js').createAccess>} ctx.access
 * @param {any} ctx.engine
 * @param {any} ctx.reports
 * @param {any} ctx.incidents
 * @param {any} ctx.audit
 * @param {any} ctx.schedules
 * @param {{ state: () => any }} ctx.alertmanager
 * @param {{ state: () => any, sendTest: (user: string | null) => Promise<any> }} [ctx.notifier]
 * @param {ReturnType<import('./live.js').createFastLane>} ctx.lane
 * @param {any} ctx.log
 */
export function createHandler({ config, root, version, build = '', access, engine, reports, incidents, audit, schedules, alertmanager, notifier = NO_NOTIFIER, lane, log }) {
  const { auth, users, roleOf, canChange } = access;
  const { send, json, headers } = responders(contentSecurityPolicy(root));
  const { clientOf, sessionCookie, sameOrigin } = requestInfo({ trustProxy: config.trustProxy, cookieSecure: config.cookieSecure, cookieName: SESSION_COOKIE });
  let lastScrape = null;

  function snapshotPayload() {
    const s = engine.snapshot();
    if (!s) return null;
    const am = alertmanager.state();
    // Resolved alerts are the last day of the alert history the server keeps (server/incidents.js),
    // whichever source fired them. With Alertmanager, firing alerts are its own.
    const day = Date.now() - 24 * 3600e3;
    const resolved = incidents.episodes().filter((e) => e.endsAt > day).map((e) => ({ ...e, since: e.startsAt, state: 'resolved' }));
    s.alerts = am.configured && am.ok ? { ...s.alerts, source: 'alertmanager', firing: am.alerts, resolved } : { ...s.alerts, resolved };
    if (config.environment) s.system = { ...s.system, environment: config.environment };
    s.source = config.live ? 'live' : 'demo';
    s.build = build;
    s.integrations = {
      prometheus: { lastScrape },
      alertmanager: { configured: am.configured, ok: am.ok, error: am.error },
      notify: notifier.state(),
      grafana: { url: config.grafanaUrl },
      reports: { source: reports.source() },
      intervalMs: config.intervalMs,
      live: lane.state(),
    };
    return s;
  }

  // ---------- live stream ----------
  // GET /api/live is a server-sent event stream. It tells an open dashboard when a collection has
  // finished (so the page fetches it then, instead of polling) and carries the fast lane's readings.
  // The fast lane runs only while at least one stream is open.
  const streams = new Set();
  const HEARTBEAT_MS = 20000;
  function liveStream(req, res) {
    res.writeHead(200, headers('text/event-stream; charset=utf-8', { 'x-accel-buffering': 'no', connection: 'keep-alive' }));
    res.flushHeaders?.();
    const write = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    res.write('retry: 5000\n\n');
    const stop = lane.watch(write);
    write('hello', { intervalMs: config.intervalMs, lane: lane.state(), full: lane.enabled && !stop });
    const s = { write };
    streams.add(s);
    const beat = setInterval(() => { if (!res.writableEnded) res.write(': still here\n\n'); }, HEARTBEAT_MS);
    const end = () => { clearInterval(beat); streams.delete(s); stop?.(); };
    req.on('close', end);
    res.on('error', end);
    s.end = () => { end(); res.end(); };
  }
  /** A collection finished: open dashboards fetch the new snapshot. */
  const collected = () => { const t = Date.now(); for (const s of streams) s.write('collected', { t }); };
  const closeStreams = () => { for (const s of [...streams]) s.end(); };

  // Generate a schedule's report now, for "Run now" and for the timer.
  const renderSchedule = async (s) => { const d = await reports.digest({ type: s.type, env: s.env, incidents: incidents.records() }); return reports.render(d, s.format === 'pdf' ? 'html' : s.format); };

  // ---------- sign-in endpoints ----------
  async function login(req, res) {
    if (!auth) return json(res, 404, { error: 'Sign-in is not turned on.' });
    if (!sameOrigin(req) || !(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 403, { error: 'Refused.' });
    let body;
    try { body = await readJson(req); } catch { return json(res, 400, { error: 'Send a user name and password.' }); }
    const client = clientOf(req);
    const r = await auth.login(body.username, body.password, client);
    if (!r.ok) {
      log.warn('sign-in failed', { user: String(body.username || '').slice(0, 32), client, status: r.status });
      audit.record({ user: String(body.username || '').slice(0, 32), client, action: 'auth.login_failed', detail: r.status === 429 ? 'Too many attempts: refused for 15 minutes' : r.status === 401 ? 'Wrong user name or password' : `Refused (HTTP ${r.status})` });
      return json(res, r.status, { error: r.error });
    }
    log.info('signed in', { user: r.user, client });
    audit.record({ user: r.user, role: roleOf(r.user), client, action: 'auth.login', detail: 'Signed in' });
    return send(res, 200, JSON.stringify({ ok: true, user: r.user, role: roleOf(r.user) }), 'application/json', { 'set-cookie': sessionCookie(req, r.token, Math.floor(auth.ttlMs / 1000)) });
  }

  function logout(req, res) {
    if (!sameOrigin(req)) return json(res, 403, { error: 'Refused.' });
    const who = auth ? auth.check(readCookie(req.headers.cookie, SESSION_COOKIE)) : null;
    if (who) audit.record({ user: who, role: roleOf(who), client: clientOf(req), action: 'auth.logout', detail: 'Signed out' });
    return send(res, 204, '', 'text/plain', { 'set-cookie': sessionCookie(req, '', 0) });
  }

  // ---------- API ----------
  // Scheduled report definitions. Anyone signed in may view; administrators manage them.
  async function schedulesRoute(req, res, url, user) {
    const who = { user, role: roleOf(user), client: clientOf(req) };
    if (req.method === 'POST') {
      if (!canChange(user)) return json(res, 403, { error: 'Read-only access: scheduled reports need an administrator.' });
      let body;
      try { body = await readJson(req); } catch { return json(res, 400, { error: 'Bad schedule data.' }); }
      if (body.action === 'run' && body.id) {
        const s = schedules.get(body.id);
        if (!s) return json(res, 404, { error: 'No such schedule.' });
        try {
          const r = await renderSchedule(s);
          schedules.markRun(s.id, 'run on request');
          audit.record({ ...who, action: 'report.run', detail: `${s.id} (${s.type})` });
          return json(res, 200, { ok: true, schedule: schedules.get(s.id), preview: r.body.slice(0, 200000) });
        } catch (e) { return json(res, 502, { error: e.message }); }
      }
      try {
        const saved = schedules.upsert({ ...body, createdBy: user || null }); // who is signed in, not what the browser says
        audit.record({ ...who, action: 'report.schedule', detail: `${saved.name} (${saved.type}, ${saved.format})` });
        return json(res, 200, { schedules: schedules.list() });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (req.method === 'DELETE') {
      if (!canChange(user)) return json(res, 403, { error: 'Administrators only.' });
      const id = url.searchParams.get('id');
      const ok = id && schedules.remove(id);
      if (ok) audit.record({ ...who, action: 'report.schedule_delete', detail: id });
      return json(res, ok ? 200 : 404, ok ? { schedules: schedules.list() } : { error: 'No such schedule.' });
    }
    return json(res, 200, { schedules: schedules.list(), reportDir: Boolean(config.reportDir) });
  }

  // Lookout for i's own incident workflow state. This never touches the IBM i.
  async function incidentsRoute(req, res, user) {
    if (req.method === 'POST') {
      if (!canChange(user)) return json(res, 403, { error: 'Read-only access: incident changes need an administrator.' });
      let body;
      // The whole incident state (notes and the archive of past incidents) is sent each time.
      try { body = await readJson(req, 2 * 1024 * 1024); } catch { return json(res, 400, { error: 'Bad incident data.' }); }
      const saved = incidents.set(body);
      audit.record({ user, role: roleOf(user), client: clientOf(req), action: 'incidents.update', detail: `${(body.overlay && Object.keys(body.overlay).length) || 0} incidents tracked` });
      return json(res, 200, saved);
    }
    return json(res, 200, incidents.get());
  }

  // Alert emails: what is set up (anyone signed in), and the test button (administrators).
  async function notifyRoute(req, res, user) {
    if (req.method !== 'POST') return json(res, 200, notifier.state());
    if (!canChange(user)) return json(res, 403, { error: 'Read-only access: sending a test email needs an administrator.' });
    let body;
    try { body = await readJson(req); } catch { return json(res, 400, { error: 'Bad request.' }); }
    if (body.action !== 'test') return json(res, 400, { error: 'Unknown action.' });
    const r = await notifier.sendTest(user);
    if (r.status !== 'busy') audit.record({ user, role: roleOf(user), client: clientOf(req), action: 'notify.test', detail: r.ok ? 'Test email accepted by the mail server' : `Test email failed: ${r.message}` });
    return json(res, 200, { result: r, state: notifier.state() });
  }

  const API = {
    '/metrics': (req, res) => {
      if (config.metricsDenyProxied && (req.headers['x-forwarded-for'] || req.headers.forwarded)) return send(res, 404, 'Not found', 'text/plain');
      lastScrape = Date.now();
      return send(res, 200, renderMetrics(engine, { environment: config.environment, live: lane.state() }), 'text/plain; version=0.0.4; charset=utf-8');
    },
    '/healthz': (req, res) => json(res, 200, { status: 'ok', version, build }),
    '/readyz': (req, res) => {
      const h = engine.health();
      const fresh = h.lastSuccess && Date.now() - h.lastSuccess < config.intervalMs * 3;
      return json(res, fresh ? 200 : 503, { status: fresh ? 'ready' : 'not ready', lastSuccess: h.lastSuccess ? new Date(h.lastSuccess).toISOString() : null, lastError: h.lastError?.message || null });
    },
    '/api/snapshot': (req, res) => {
      const s = snapshotPayload();
      if (s) return json(res, 200, s);
      const h = engine.health();
      return json(res, h.lastError ? 502 : 503, { error: h.lastError ? `Could not read from IBM i: ${h.lastError.message}` : 'The first collection has not finished yet.' });
    },
    '/api/report': (req, res, url) => reports.handle(req, url, res, send),
    '/api/report/data': (req, res, url) => reports.handle(req, url, res, send),
    '/api/report/summary': (req, res, url) => reports.summaryHandle(req, url, res, send, incidents.records()),
    '/api/schedules': (req, res, url, user) => schedulesRoute(req, res, url, user),
    '/api/live': (req, res) => liveStream(req, res),
    '/api/history': async (req, res, url) => {
      const asked = url.searchParams.get('range');
      // 7, 14 and 30 days come from Prometheus; Lookout for i itself keeps 24 hours.
      if (Object.hasOwn(LONG_RANGES, asked)) {
        const rangeMs = LONG_RANGES[asked];
        if (!config.live || !config.prometheusUrl) {
          return json(res, 200, { range: rangeMs, source: 'none', points: [], gaps: [], collector: [], unavailable: 'Lookout for i keeps the last 24 hours itself. Longer ranges are read from Prometheus, and this server has no PROMETHEUS_URL set (the office setup sets it).' });
        }
        try { return json(res, 200, await reports.trend(rangeMs)); } catch (e) {
          log.warn('trend from Prometheus failed', { range: asked, error: e.message });
          return json(res, 502, { error: `Could not read ${asked} of history from Prometheus: ${e.message}` });
        }
      }
      const range = RANGES[asked] ? asked : '1h';
      return json(res, 200, engine.series(RANGES[range]));
    },
    '/api/incidents': (req, res, url, user) => incidentsRoute(req, res, user),
    '/api/notify': (req, res, url, user) => notifyRoute(req, res, user),
    '/api/audit': (req, res, url, user) => {
      if (!canChange(user)) return json(res, 403, { error: 'Administrators only.' });
      return json(res, 200, { entries: audit.list(200) });
    },
    '/api/users': (req, res, url, user) => {
      if (!canChange(user)) return json(res, 403, { error: 'Administrators only.' });
      return json(res, 200, { users: [...users.keys()].map((name) => ({ name, role: roleOf(name) })) });
    },
  };

  // Which paths take which methods besides GET and HEAD.
  const WRITABLE = { POST: (p) => p.startsWith('/auth/') || p === '/api/incidents' || p === '/api/schedules' || p === '/api/notify', DELETE: (p) => p === '/api/schedules' };

  async function handle(req, res) {
    const t0 = performance.now();
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    res.on('finish', () => {
      const fields = { method: req.method, path, status: res.statusCode, ms: +(performance.now() - t0).toFixed(1) };
      if (path.startsWith('/api/') || path === '/metrics' || res.statusCode >= 400) log.info('request', fields);
      else log.debug('request', fields);
    });
    const isPost = req.method === 'POST', isDelete = req.method === 'DELETE';
    if (!['GET', 'HEAD'].includes(req.method) && !WRITABLE[req.method]?.(path)) return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' });
    // Changes come only from this site's own pages, as JSON (a cross-site form can't send JSON).
    if (path.startsWith('/api/') && (isPost || isDelete)
      && (!sameOrigin(req) || (isPost && !(req.headers['content-type'] || '').startsWith('application/json')))) return json(res, 403, { error: 'Refused.' });

    if (path === '/auth/login' && isPost) return login(req, res);
    if (path === '/auth/logout' && isPost) return logout(req, res);
    const user = auth ? auth.check(readCookie(req.headers.cookie, SESSION_COOKIE)) : null;
    if (path === '/auth/me') return json(res, 200, { auth: Boolean(auth), user, role: roleOf(user) });
    if (path === '/login' || path === '/login.html') {
      if (!auth || user) return send(res, 302, '', 'text/plain', { location: '/' });
      return send(res, 200, await readFile(join(root, 'login.html')), TYPES['.html']);
    }
    if (auth && !user && !isOpen(path)) {
      if (path.startsWith('/api/')) return json(res, 401, { error: 'Sign in required.', signIn: '/login' });
      return send(res, 302, '', 'text/plain', { location: `/login?next=${encodeURIComponent(path + url.search)}` });
    }
    if (Object.hasOwn(API, path)) return API[path](req, res, url, user);
    return serveStatic(root, path, res, send);
  }

  return { handle, send, renderSchedule, collected, closeStreams };
}
