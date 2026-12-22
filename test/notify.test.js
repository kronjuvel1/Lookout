// Alert emails: the settings, the direct mail server check, and the "Send test email" button.
// The real Alertmanager is replaced by a fake that keeps the same counters; the mail server is the
// catcher in helpers/smtp-catcher.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readNotifyConfig, createNotifier } from '../server/notify.js';
import { checkSmtp } from '../server/smtp-check.js';
import { createAlertmanager } from '../server/alertmanager.js';
import { createSmtpCatcher } from './helpers/smtp-catcher.js';
import { syncAlertText, RULE_FILES } from '../scripts/sync-alert-text.js';

const quiet = { info() {}, warn() {}, debug() {}, error() {} };
const SET = { SMTP_HOST: 'mail.example.test', SMTP_FROM: 'Lookout <lookout@example.test>', ALERT_EMAIL_TO: 'ops@example.test; boss@example.test', SMTP_USER: 'u', SMTP_PASSWORD: 'secret' };

test('email settings: off when empty, incomplete when partly set, on when complete', () => {
  assert.equal(readNotifyConfig({}).emailState, 'off');
  const part = readNotifyConfig({ SMTP_HOST: 'mail' });
  assert.equal(part.emailState, 'incomplete');
  assert.deepEqual(part.missing, ['ALERT_EMAIL_TO', 'SMTP_FROM']);
  const c = readNotifyConfig(SET);
  assert.equal(c.emailState, 'on');
  assert.deepEqual(c.email.to, ['ops@example.test', 'boss@example.test']);
  assert.equal(c.email.port, 587);
  assert.equal(c.email.requireTls, true);
  assert.equal(readNotifyConfig({ ...SET, SMTP_REQUIRE_TLS: 'false' }).email.requireTls, false);
});

test('the dashboard state never carries the password', () => {
  const n = createNotifier({ settings: readNotifyConfig(SET), alertmanagerUrl: null, systemName: () => 'S1', log: quiet });
  const s = JSON.stringify(n.state());
  assert.ok(!s.includes('secret'));
  assert.deepEqual(n.state().email.to, ['ops@example.test', 'boss@example.test']);
});

/** An Alertmanager stand-in: /api/v2/status, /metrics and /api/v2/alerts, with email counters. */
function fakeAlertmanager({ loaded = true, outcome = 'sent' } = {}) {
  const c = { tries: 3, failed: 1 }, posted = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => body });
    if (path === '/api/v2/status') return ok({ config: { original: `receivers:\n- name: operations\n${loaded ? '  email_configs:\n  - to: x\n' : ''}- name: heartbeat\n` } });
    if (path === '/metrics') {
      return ok(`alertmanager_notification_requests_total{integration="email"} ${c.tries}\nalertmanager_notification_requests_failed_total{integration="email"} ${c.failed}\nalertmanager_notification_requests_total{integration="webhook"} 99\n`);
    }
    if (path === '/api/v2/alerts') {
      const [a] = JSON.parse(init.body);
      posted.push(a);
      if (posted.length === 1 && outcome !== 'nothing') setTimeout(() => { c.tries++; if (outcome === 'failed') c.failed++; }, 50);
      return ok({});
    }
    throw new Error(`unexpected ${path}`);
  };
  return { fetchImpl, posted };
}

test('test email: accepted when Alertmanager counts a try and no failure, and the test alert is ended', async () => {
  const am = fakeAlertmanager();
  const n = createNotifier({ settings: readNotifyConfig(SET), alertmanagerUrl: 'http://am', systemName: () => 'S784C92X', log: quiet, fetchImpl: am.fetchImpl, waitMs: 3000, check: async () => assert.fail('no direct check needed') });
  const r = await n.sendTest('robert');
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /accepted the test email for ops@example.test, boss@example.test/);
  assert.equal(am.posted.length, 2);
  assert.equal(am.posted[0].labels.alertname, 'LookoutTestEmail');
  assert.equal(am.posted[0].labels.system, 'S784C92X');
  assert.ok(Date.parse(am.posted[1].endsAt) <= Date.now(), 'the second post ends the test alert');
  assert.equal(n.state().lastTest.by, 'robert');
});

test('test email: a failure is explained by the direct mail server check', async () => {
  const am = fakeAlertmanager({ outcome: 'failed' });
  const n = createNotifier({ settings: readNotifyConfig(SET), alertmanagerUrl: 'http://am', systemName: () => 'S1', log: quiet, fetchImpl: am.fetchImpl, waitMs: 3000, check: async () => ({ ok: false, steps: [{ step: 'Sign-in', ok: false, detail: '535' }], problem: 'The mail server refused the user name or password.' }) });
  const r = await n.sendTest('robert');
  assert.equal(r.ok, false);
  assert.equal(r.status, 'failed');
  assert.match(r.message, /refused the user name or password/);
  assert.equal(r.steps[0].step, 'Sign-in');
});

test('test email: refused before anything is sent when email is off or Alertmanager has not loaded it', async () => {
  const off = createNotifier({ settings: readNotifyConfig({}), alertmanagerUrl: 'http://am', systemName: () => 'S1', log: quiet, fetchImpl: fakeAlertmanager().fetchImpl });
  assert.equal((await off.sendTest('r')).status, 'not-set-up');
  const am = fakeAlertmanager({ loaded: false });
  const notLoaded = createNotifier({ settings: readNotifyConfig(SET), alertmanagerUrl: 'http://am', systemName: () => 'S1', log: quiet, fetchImpl: am.fetchImpl });
  const r = await notLoaded.sendTest('r');
  assert.equal(r.status, 'not-loaded');
  assert.match(r.message, /restart|Restart/);
  assert.equal(am.posted.length, 0);
});

test('mail server check: passes against a server that takes the mail, and sends nothing', async () => {
  const mail = createSmtpCatcher({ user: 'alerts', password: 'p"a\\ss' });
  const port = await mail.listen();
  try {
    const r = await checkSmtp({ host: '127.0.0.1', port, from: 'Lookout <lookout@example.test>', to: ['ops@example.test'], user: 'alerts', password: 'p"a\\ss', requireTls: false, skipVerify: false });
    assert.equal(r.ok, true, r.problem);
    assert.deepEqual(r.steps.map((s) => s.step), ['Connect', 'Encryption', 'Sign-in', 'Sender', 'Recipient']);
    assert.equal(mail.messages.length, 0);
  } finally { await mail.close(); }
});

test('mail server check: says which step failed, in plain words', async () => {
  const settings = { host: '127.0.0.1', from: 'lookout@example.test', to: ['ops@example.test'], user: 'alerts', password: 'wrong', requireTls: false, skipVerify: false };
  const mail = createSmtpCatcher({ user: 'alerts', password: 'right' });
  const port = await mail.listen();
  try {
    let r = await checkSmtp({ ...settings, port });
    assert.equal(r.ok, false);
    assert.match(r.problem, /refused the user name or password for alerts/);
    r = await checkSmtp({ ...settings, port, requireTls: true, password: 'right' });
    assert.match(r.problem, /does not offer encryption/);
    r = await checkSmtp({ ...settings, port, user: '', password: '' });
    assert.match(r.problem, /wants a sign-in/);
  } finally { await mail.close(); }
  const relay = createSmtpCatcher({ refuse: 'rcpt' });
  const p2 = await relay.listen();
  try {
    const r = await checkSmtp({ ...settings, port: p2, user: '' });
    assert.match(r.problem, /will not deliver to ops@example.test/);
  } finally { await relay.close(); }
  const closed = await checkSmtp({ ...settings, port: 1 });
  assert.match(closed.problem, /refused the connection/);
});

test('alertmanager: the heartbeat and test alerts are hidden; the IBM i job label is given back', async () => {
  const list = [
    { fingerprint: 'a', labels: { alertname: 'Watchdog', severity: 'none' }, annotations: {}, startsAt: new Date().toISOString() },
    { fingerprint: 'b', labels: { alertname: 'LookoutTestEmail', severity: 'info' }, annotations: {}, startsAt: new Date().toISOString() },
    { fingerprint: 'c', labels: { alertname: 'IBMiJobInMSGW', severity: 'warning', job: 'lookout', exported_job: '123456/QPGMR/NIGHTLY', system: 'S1' }, annotations: { summary: 's' }, startsAt: new Date().toISOString() },
  ];
  const am = createAlertmanager({ url: 'http://am', log: quiet, fetchImpl: async () => ({ ok: true, json: async () => list }) });
  await am.poll();
  const alerts = am.state().alerts;
  assert.deepEqual(alerts.map((a) => a.name), ['IBMiJobInMSGW']);
  assert.equal(alerts[0].labels.job, '123456/QPGMR/NIGHTLY');
  assert.equal(alerts[0].labels.exported_job, undefined);
});

for (const file of RULE_FILES) {
  test(`every alert's title and "what to do" steps in ${file} match rules.js (fix: node scripts/sync-alert-text.js)`, () => {
    const yaml = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.equal(yaml, syncAlertText(yaml));
  });
}
