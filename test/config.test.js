import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../server/config.js';
import { createAccess, AccessError } from '../server/access.js';
import { hashPassword } from '../server/auth.js';
import { createAlertmanager } from '../server/alertmanager.js';

const quiet = { info() {}, warn() {}, error() {} };

test('defaults: demo mode on localhost, port 8080, 15 s collections', () => {
  const c = readConfig({});
  assert.equal(c.port, 8080);
  assert.equal(c.host, '127.0.0.1');
  assert.equal(c.intervalMs, 15000);
  assert.equal(c.queryTimeoutMs, 10000);
  assert.equal(c.live, false);
  assert.equal(c.connectionString, null);
  assert.deepEqual(c.admins, []);
});

test('IBMI_HOST builds a connection string; DEMO=1 still forces demo mode', () => {
  const c = readConfig({ IBMI_HOST: 'pub400', IBMI_USER: 'MON', IBMI_PASSWORD: 'pw' });
  assert.equal(c.live, true);
  assert.equal(c.connectionString, 'DRIVER=IBM i Access ODBC Driver;SYSTEM=pub400;UID=MON;PWD=pw;NAM=1;CCSID=1208;TRANSLATE=1');
  assert.equal(readConfig({ IBMI_HOST: 'pub400', DEMO: '1' }).live, false);
  assert.equal(readConfig({ IBMI_CONNECTION_STRING: 'DSN=X' }).connectionString, 'DSN=X');
});

test('switches accept 1 or true; URLs lose a trailing slash', () => {
  const c = readConfig({ TRUST_PROXY: 'true', COOKIE_SECURE: '1', METRICS_DENY_PROXIED: 'yes', ALERTMANAGER_URL: 'http://am:9093/', PROMETHEUS_URL: 'http://p:9090/', LOOKOUT_ADMINS: ' ana , bo ,' });
  assert.equal(c.trustProxy, true);
  assert.equal(c.cookieSecure, true);
  assert.equal(c.metricsDenyProxied, false);
  assert.equal(c.alertmanagerUrl, 'http://am:9093');
  assert.equal(c.prometheusUrl, 'http://p:9090');
  assert.deepEqual(c.admins, ['ana', 'bo']);
});

test('access: no users means sign-in off and everyone may change things', () => {
  const a = createAccess(readConfig({}), quiet);
  assert.equal(a.auth, null);
  assert.equal(a.canChange(null), true);
  assert.equal(a.roleOf(null), null);
});

test('access: admins and viewers', async () => {
  const h = await hashPassword('correct horse battery');
  const a = createAccess(readConfig({ LOOKOUT_USERS: `ana=${h},vic=${h}`, LOOKOUT_ADMINS: 'ana', SESSION_SECRET: 'z'.repeat(32) }), quiet);
  assert.ok(a.auth);
  assert.equal(a.roleOf('ana'), 'admin');
  assert.equal(a.roleOf('vic'), 'viewer');
  assert.equal(a.canChange('vic'), false);
  assert.equal(a.canChange(null), false);
  // No admin list: every signed-in user is an admin.
  assert.equal(createAccess(readConfig({ LOOKOUT_USERS: `vic=${h}` }), quiet).roleOf('vic'), 'admin');
});

test('access: settings that cannot work are refused', () => {
  assert.throws(() => createAccess(readConfig({ AUTH_REQUIRED: '1' }), quiet), AccessError);
  assert.throws(() => createAccess(readConfig({ LOOKOUT_USERS: 'ana=plain' }), quiet), /could not read LOOKOUT_USERS/);
});

test('alertmanager: firing alerts are mapped; a failure is kept, not thrown', async () => {
  const body = [{ fingerprint: 'f1', labels: { alertname: 'IBMiHighCPU', severity: 'warning', system: 'PROD01' }, annotations: { summary: 'hot' }, startsAt: '2026-12-22T00:00:00Z' }];
  let ok = true;
  const am = createAlertmanager({ url: 'http://am', log: quiet, fetchImpl: async () => (ok ? { ok: true, json: async () => body } : { ok: false, status: 500 }) });
  assert.equal(am.state().configured, true);
  await am.poll();
  assert.deepEqual(am.state().alerts, [{ key: 'f1', name: 'IBMiHighCPU', severity: 'warning', state: 'firing', labels: { system: 'PROD01' }, summary: 'hot', since: Date.parse(body[0].startsAt), startsAt: Date.parse(body[0].startsAt) }]);
  ok = false;
  await am.poll();
  assert.equal(am.state().ok, false);
  assert.equal(am.state().error, 'HTTP 500');
  const off = createAlertmanager({ url: null, log: quiet });
  await off.poll();
  assert.equal(off.state().configured, false);
});
