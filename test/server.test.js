// The web server, end to end: probes, the JSON API, metrics, security headers, static files,
// sign-in and roles. Each block starts the real server in demo mode on a free port.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, eventually } from './helpers/server.js';
import { hashPassword } from '../server/auth.js';

describe('server, demo mode, no sign-in', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(() => srv.stop());

  test('health and readiness probes', async () => {
    const h = await srv.json('/healthz');
    assert.equal(h.status, 200);
    assert.equal(h.body.status, 'ok');
    assert.match(h.body.version, /^\d+\.\d+\.\d+/);
    const r = await eventually(async () => { const x = await srv.json('/readyz'); return x.status === 200 && x; });
    assert.equal(r.body.status, 'ready');
    assert.ok(r.body.lastSuccess);
  });

  test('snapshot carries demo data and the integrations block', async () => {
    const { status, body } = await srv.json('/api/snapshot');
    assert.equal(status, 200);
    assert.equal(body.source, 'demo');
    assert.ok(body.status && typeof body.status.cpuPct === 'number');
    assert.ok(Array.isArray(body.jobs));
    assert.equal(body.integrations.alertmanager.configured, false);
    assert.equal(body.integrations.reports.source, 'demo');
    // The dashboard's fingerprint, so an open page notices an upgrade (server/build.js).
    assert.match(body.build, /^[0-9a-f]{12}$/);
    assert.equal(body.integrations.intervalMs, 500);
  });

  test('history answers for a known range and falls back to 1h for an unknown one', async () => {
    const a = await srv.json('/api/history?range=6h');
    assert.equal(a.status, 200);
    const b = await srv.json('/api/history?range=nonsense');
    assert.equal(b.status, 200);
    assert.deepEqual(Object.keys(a.body).sort(), Object.keys(b.body).sort());
  });

  test('longer trend ranges say they need Prometheus when it is not set', async () => {
    const r = await srv.json('/api/history?range=14d');
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'none');
    assert.deepEqual(r.body.points, []);
    assert.match(r.body.unavailable, /PROMETHEUS_URL/);
  });

  test('/metrics is Prometheus text and the scrape is recorded', async () => {
    const r = await srv.request('/metrics');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/plain; version=0\.0\.4/);
    const text = await r.text();
    assert.match(text, /^# HELP /m);
    assert.match(text, /^ibmi_up\{system="[^"]+"\} 1$/m);
    const s = await srv.json('/api/snapshot');
    assert.ok(s.body.integrations.prometheus.lastScrape > 0);
  });

  test('every answer carries the security headers, with a hash-locked CSP', async () => {
    const r = await srv.request('/app');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.match(r.headers.get('permissions-policy'), /camera=\(\)/);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'( 'sha256-[A-Za-z0-9+/=]+')+/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    const api = await srv.request('/api/snapshot');
    assert.equal(api.headers.get('cache-control'), 'no-store');
    assert.equal(api.headers.get('content-security-policy'), csp);
  });

  test('static files: clean URLs, types, 404 and no way out of public/', async () => {
    const root = await srv.request('/');
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type'), /text\/html/);
    assert.equal(root.headers.get('cache-control'), 'no-cache');
    const js = await srv.request('/js/util.js');
    assert.match(js.headers.get('content-type'), /text\/javascript/);
    const css = await srv.request('/css/base.css');
    assert.match(css.headers.get('content-type'), /text\/css/);
    assert.equal((await srv.request('/no-such-page')).status, 404);
    for (const p of ['/..%2fpackage.json', '/%2e%2e/package.json', '/js/..%2f..%2fserver/server.js']) {
      const r = await srv.request(p);
      assert.ok([403, 404].includes(r.status), `${p} answered ${r.status}`);
      assert.doesNotMatch(await r.text(), /"name": "lookout"|createServer/);
    }
    assert.equal((await srv.request('/%E0%A4%A')).status, 400);
  });

  test('methods other than GET and HEAD are refused where not allowed', async () => {
    const r = await srv.request('/api/snapshot', { method: 'PUT' });
    assert.equal(r.status, 405);
    assert.equal(r.headers.get('allow'), 'GET, HEAD');
    assert.equal((await srv.request('/api/snapshot', { method: 'POST' })).status, 405);
    assert.equal((await srv.request('/api/incidents', { method: 'DELETE' })).status, 405);
  });

  test('changes must come from this site, as JSON', async () => {
    const body = JSON.stringify({ overlay: {}, archive: [] });
    const cross = await srv.request('/api/incidents', { method: 'POST', body, headers: { 'content-type': 'application/json', origin: 'https://evil.example' } });
    assert.equal(cross.status, 403);
    const form = await srv.request('/api/incidents', { method: 'POST', body: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(form.status, 403);
    const bad = await srv.request('/api/incidents', { method: 'POST', body: '{nope', headers: { 'content-type': 'application/json' } });
    assert.equal(bad.status, 400);
  });

  test('incident state round-trips and is sanitized', async () => {
    const body = JSON.stringify({ overlay: { 'IBMiHighCPU|1': { status: 'acknowledged' }, junk: 5 }, archive: [{ id: 1 }, 'x'] });
    const r = await srv.json('/api/incidents', { method: 'POST', body, headers: { 'content-type': 'application/json', origin: srv.base } });
    assert.equal(r.status, 200);
    const { episodes, ...state } = r.body;
    assert.deepEqual(state, { overlay: { 'IBMiHighCPU|1': { status: 'acknowledged' } }, archive: [{ id: 1 }] });
    assert.ok(Array.isArray(episodes), 'the alert history the server keeps comes along, read-only');
    assert.deepEqual((await srv.json('/api/incidents')).body, r.body);
  });

  test('scheduled reports: create, list, run and delete', async () => {
    const h = { 'content-type': 'application/json', origin: srv.base };
    const made = await srv.json('/api/schedules', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Weekly PROD', type: 'weekly', format: 'csv', env: 'PROD' }) });
    assert.equal(made.status, 200);
    const s = made.body.schedules.find((x) => x.name === 'Weekly PROD');
    assert.ok(s?.id);
    assert.equal(s.createdBy, null);
    const list = await srv.json('/api/schedules');
    assert.equal(list.body.reportDir, false);
    const ran = await srv.json('/api/schedules', { method: 'POST', headers: h, body: JSON.stringify({ action: 'run', id: s.id }) });
    assert.equal(ran.status, 200);
    assert.ok(ran.body.preview.length > 0);
    assert.ok(ran.body.schedule.lastRunAt > 0);
    const missing = await srv.json('/api/schedules', { method: 'POST', headers: h, body: JSON.stringify({ action: 'run', id: 'nope' }) });
    assert.equal(missing.status, 404);
    const del = await srv.json(`/api/schedules?id=${s.id}`, { method: 'DELETE', headers: { origin: srv.base } });
    assert.equal(del.status, 200);
    assert.ok(!del.body.schedules.some((x) => x.id === s.id));
    assert.equal((await srv.request(`/api/schedules?id=${s.id}`, { method: 'DELETE', headers: { origin: srv.base } })).status, 404);
  });

  test('reports: the JSON data and the executive summary', async () => {
    const d = await srv.json('/api/report/data?period=yesterday&interval=60&tz=UTC');
    assert.equal(d.status, 200);
    assert.equal(d.body.source, 'demo');
    assert.equal(d.body.samples.length > 0, true);
    assert.equal((await srv.json('/api/report/data?period=forever')).status, 400);
    const x = await srv.request('/api/report?period=yesterday&interval=60&tz=UTC');
    assert.equal(x.status, 200);
    assert.match(x.headers.get('content-disposition'), /^attachment; filename=".+\.xlsx"$/);
    const s = await srv.json('/api/report/summary?type=daily&format=json');
    assert.equal(s.status, 200);
    assert.equal(s.body.type, 'daily');
    assert.equal((await srv.request('/api/report/summary?format=doc')).status, 400);
  });

  test('without sign-in, the sign-in page sends you to the dashboard and /auth/me says so', async () => {
    const r = await srv.request('/login');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/');
    const me = await srv.json('/auth/me');
    assert.deepEqual(me.body, { auth: false, user: null, role: null });
    assert.equal((await srv.json('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
  });

  test('audit and users are open to everyone when sign-in is off', async () => {
    const a = await srv.json('/api/audit');
    assert.equal(a.status, 200);
    assert.ok(a.body.entries.some((e) => e.action === 'server.start'));
    assert.deepEqual((await srv.json('/api/users')).body, { users: [] });
  });
});

describe('server, with sign-in and roles', () => {
  let srv;
  const PASSWORD = 'correct horse battery';
  before(async () => {
    const [a, v] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
    srv = await startServer({ LOOKOUT_USERS: `ana=${a},vic=${v}`, LOOKOUT_ADMINS: 'ana', SESSION_SECRET: 'x'.repeat(40) });
  });
  after(() => srv.stop());

  const login = async (username, password = PASSWORD) => srv.request('/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: srv.base }, body: JSON.stringify({ username, password }),
  });
  const cookieOf = (r) => r.headers.get('set-cookie').split(';')[0];

  test('data needs a session; pages send you to sign in, keeping where you were going', async () => {
    const api = await srv.json('/api/snapshot');
    assert.equal(api.status, 401);
    assert.equal(api.body.signIn, '/login');
    const page = await srv.request('/app?x=1');
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), `/login?next=${encodeURIComponent('/app?x=1')}`);
    assert.equal((await srv.request('/login')).status, 200);
  });

  test('probes, metrics and the sign-in page assets stay open', async () => {
    for (const p of ['/healthz', '/metrics', '/css/base.css', '/favicon.svg']) {
      assert.equal((await srv.request(p)).status, 200, p);
    }
  });

  test('a wrong password is refused; a right one sets an HttpOnly session cookie', async () => {
    assert.equal((await login('ana', 'wrong password!')).status, 401);
    assert.equal((await login('nobody')).status, 401);
    const r = await login('ana');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, user: 'ana', role: 'admin' });
    const set = r.headers.get('set-cookie');
    assert.match(set, /^lookout_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/);
    const me = await srv.json('/auth/me', { headers: { cookie: cookieOf(r) } });
    assert.deepEqual(me.body, { auth: true, user: 'ana', role: 'admin' });
    assert.equal((await srv.request('/api/snapshot', { headers: { cookie: cookieOf(r) } })).status, 200);
  });

  test('sign-in posted from another site is refused', async () => {
    const r = await srv.request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ username: 'ana', password: PASSWORD }) });
    assert.equal(r.status, 403);
  });

  test('a viewer can read but not change; an admin can', async () => {
    const viewer = cookieOf(await login('vic'));
    const admin = cookieOf(await login('ana'));
    const post = (cookie) => srv.request('/api/incidents', { method: 'POST', headers: { cookie, origin: srv.base, 'content-type': 'application/json' }, body: '{"overlay":{},"archive":[]}' });
    assert.equal((await srv.request('/api/incidents', { headers: { cookie: viewer } })).status, 200);
    assert.equal((await post(viewer)).status, 403);
    assert.equal((await post(admin)).status, 200);
    assert.equal((await srv.request('/api/audit', { headers: { cookie: viewer } })).status, 403);
    const sched = await srv.request('/api/schedules', { method: 'POST', headers: { cookie: viewer, origin: srv.base, 'content-type': 'application/json' }, body: '{"name":"x"}' });
    assert.equal(sched.status, 403);
    const users = await srv.json('/api/users', { headers: { cookie: admin } });
    assert.deepEqual(users.body.users, [{ name: 'ana', role: 'admin' }, { name: 'vic', role: 'viewer' }]);
    const audit = await srv.json('/api/audit', { headers: { cookie: admin } });
    assert.ok(audit.body.entries.some((e) => e.action === 'auth.login' && e.user === 'vic'));
    assert.ok(audit.body.entries.some((e) => e.action === 'auth.login_failed'));
    assert.ok(audit.body.entries.some((e) => e.action === 'incidents.update' && e.user === 'ana'));
  });

  test('alert emails: anyone signed in sees whether they are set up; only an admin may send a test', async () => {
    const viewer = cookieOf(await login('vic'));
    const admin = cookieOf(await login('ana'));
    const state = await srv.json('/api/notify', { headers: { cookie: viewer } });
    assert.equal(state.body.email.state, 'off');
    const test = (cookie) => srv.json('/api/notify', { method: 'POST', headers: { cookie, origin: srv.base, 'content-type': 'application/json' }, body: '{"action":"test"}' });
    assert.equal((await test(viewer)).status, 403);
    const r = await test(admin);
    assert.equal(r.status, 200);
    assert.equal(r.body.result.status, 'not-set-up');
    const snap = await srv.json('/api/snapshot', { headers: { cookie: admin } });
    assert.equal(snap.body.integrations.notify.email.state, 'off');
  });

  test('signing out clears the cookie', async () => {
    const cookie = cookieOf(await login('ana'));
    const r = await srv.request('/auth/logout', { method: 'POST', headers: { cookie, origin: srv.base } });
    assert.equal(r.status, 204);
    assert.match(r.headers.get('set-cookie'), /^lookout_session=; .*Max-Age=0/);
  });
});

describe('server settings', () => {
  test('AUTH_REQUIRED without users refuses to start', async () => {
    const r = await startServer({ AUTH_REQUIRED: '1' });
    assert.equal(r.exitCode, 1);
    assert.match(r.output(), /AUTH_REQUIRED is set but LOOKOUT_USERS is empty/);
  });

  test('a malformed LOOKOUT_USERS refuses to start', async () => {
    const r = await startServer({ LOOKOUT_USERS: 'ana=plaintext' });
    assert.equal(r.exitCode, 1);
    assert.match(r.output(), /could not read LOOKOUT_USERS/);
  });

  test('METRICS_DENY_PROXIED hides /metrics from requests that came through a proxy', async () => {
    const srv = await startServer({ METRICS_DENY_PROXIED: '1' });
    try {
      assert.equal((await srv.request('/metrics')).status, 200);
      assert.equal((await srv.request('/metrics', { headers: { 'x-forwarded-for': '203.0.113.9' } })).status, 404);
    } finally { await srv.stop(); }
  });

  test('COOKIE_SECURE marks the session cookie Secure', async () => {
    const hash = await hashPassword('correct horse battery');
    const srv = await startServer({ LOOKOUT_USERS: `ana=${hash}`, COOKIE_SECURE: '1', SESSION_SECRET: 'y'.repeat(40) });
    try {
      const r = await srv.request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: srv.base }, body: JSON.stringify({ username: 'ana', password: 'correct horse battery' }) });
      assert.match(r.headers.get('set-cookie'), /; Secure$/);
    } finally { await srv.stop(); }
  });
});
