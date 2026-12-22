// Alert notifications by email. Alertmanager sends the emails (ops/alertmanager/start.sh fills in its
// configuration from the same .env); this module tells the dashboard what is set up, and runs the
// "Send test email" button: it hands Alertmanager a test alert and watches Alertmanager's own counters
// to learn whether the mail server took the message. When it did not, checkSmtp says why.
import { randomBytes } from 'node:crypto';
import { checkSmtp, bareAddress } from './smtp-check.js';
import { withTimeout } from './collector.js';

const on = (v, dflt) => (v == null || v === '' ? dflt : ['1', 'true', 'yes', 'on'].includes(String(v).trim().toLowerCase()));
export const TEST_ALERT = 'LookoutTestEmail';

/**
 * Email settings from the environment: the same variables start.sh gives Alertmanager.
 * @param {Record<string, string | undefined>} env
 */
export function readNotifyConfig(env) {
  const t = (k) => (env[k] || '').trim();
  const to = t('ALERT_EMAIL_TO').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  const email = {
    host: t('SMTP_HOST'), port: Number(t('SMTP_PORT') || 587), from: t('SMTP_FROM'), to,
    user: t('SMTP_USER'), password: env.SMTP_PASSWORD || '',
    requireTls: on(env.SMTP_REQUIRE_TLS, true), skipVerify: on(env.SMTP_TLS_SKIP_VERIFY, false),
    hello: t('LOOKOUT_HOSTNAME') || 'lookout',
  };
  const missing = [!email.host && 'SMTP_HOST', !to.length && 'ALERT_EMAIL_TO', !email.from && 'SMTP_FROM'].filter(Boolean);
  // Nothing set at all is "off"; something set but not all of it is "incomplete".
  const anySet = Boolean(email.host || to.length || email.from);
  return { email, emailState: !anySet ? 'off' : missing.length ? 'incomplete' : 'on', missing, heartbeat: Boolean(t('HEARTBEAT_URL')) };
}

/**
 * @param {object} o
 * @param {ReturnType<typeof readNotifyConfig>} o.settings
 * @param {string | null} o.alertmanagerUrl
 * @param {() => string} o.systemName
 * @param {import('./log.js').Logger} o.log
 * @param {(url: string, init?: any) => Promise<any>} [o.fetchImpl]
 * @param {typeof checkSmtp} [o.check]
 * @param {number} [o.waitMs] how long to wait for Alertmanager to try the test email
 */
export function createNotifier({ settings, alertmanagerUrl, systemName, log, fetchImpl = fetch, check = checkSmtp, waitMs = 30000 }) {
  const { email } = settings;
  let loaded = { email: null, heartbeat: null, checkedAt: 0 };
  let lastTest = null, testing = false;

  const am = async (path, init) => {
    const res = await withTimeout(fetchImpl(`${alertmanagerUrl}${path}`, init), 5000, 'Alertmanager');
    if (!res.ok) throw new Error(`Alertmanager answered HTTP ${res.status}`);
    return res;
  };

  /** Whether Alertmanager is running with the email and heartbeat settings (checked once a minute). */
  async function refresh(force = false) {
    if (!alertmanagerUrl || (!force && Date.now() - loaded.checkedAt < 60000)) return loaded;
    try {
      const status = await (await am('/api/v2/status')).json();
      const yaml = status?.config?.original || '';
      loaded = { email: /email_configs:/.test(yaml), heartbeat: /webhook_configs:/.test(yaml.split(/- name: heartbeat/)[1] || ''), checkedAt: Date.now() };
    } catch (e) {
      loaded = { email: null, heartbeat: null, checkedAt: Date.now() };
      log.debug('alertmanager status failed', { error: e.message });
    }
    return loaded;
  }

  /** Alertmanager's own counters for email: attempts and failed attempts. */
  async function counters() {
    const text = await (await am('/metrics')).text();
    const sum = (name) => text.split('\n').filter((l) => l.startsWith(`${name}{`) && l.includes('integration="email"')).reduce((a, l) => a + Number(l.split(' ').pop()), 0);
    return { tries: sum('alertmanager_notification_requests_total'), failed: sum('alertmanager_notification_requests_failed_total') };
  }

  const where = () => `${email.host}:${email.port}`;
  const recipients = () => email.to.map(bareAddress).join(', ');

  /**
   * Send a test email through Alertmanager, the way real alerts go, and report what happened.
   * @param {string | null} user who pressed the button
   */
  async function sendTest(user) {
    if (testing) return { ok: false, status: 'busy', message: 'A test email is already on its way. Wait for its result.' };
    if (settings.emailState !== 'on') {
      return { ok: false, status: 'not-set-up', message: settings.emailState === 'off' ? 'Email is not set up yet. Add the mail server and recipients to .env on the Lookout for i server (see the steps below).' : `Email is not fully set up: ${settings.missing.join(', ')} ${settings.missing.length > 1 ? 'are' : 'is'} empty in .env.` };
    }
    if (!alertmanagerUrl) return { ok: false, status: 'no-alertmanager', message: 'This server has no ALERTMANAGER_URL, and Alertmanager sends the emails. The office setup sets it.' };
    testing = true;
    const t = Date.now();
    try {
      const st = await refresh(true);
      if (st.email === null) return done({ ok: false, status: 'alertmanager-down', message: 'Alertmanager is not answering, so no email can be sent. On the server: docker compose -f compose.office.yml up -d alertmanager' });
      if (!st.email) return done({ ok: false, status: 'not-loaded', message: 'The email settings are in .env, but Alertmanager started without them. Restart it on the server: docker compose -f compose.office.yml up -d alertmanager, then read its first lines with: docker compose -f compose.office.yml logs alertmanager' });

      const before = await counters();
      const labels = { alertname: TEST_ALERT, severity: 'info', system: systemName(), test_id: randomBytes(6).toString('hex') };
      const summary = `${user ? `${user} pressed` : 'Someone pressed'} "Send test email" in Lookout for i. It went through Alertmanager and your mail server, the same way real alerts do.`;
      const post = (endsAt) => am('/api/v2/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ labels, annotations: { summary, title: 'Test email' }, startsAt: new Date(t).toISOString(), endsAt }]) });
      await post(new Date(t + 10 * 60000).toISOString());

      let result = null;
      for (const deadline = Date.now() + waitMs; Date.now() < deadline && !result;) {
        await new Promise((r) => setTimeout(r, 500));
        const now = await counters();
        const tries = now.tries - before.tries, failed = now.failed - before.failed;
        if (failed > 0) result = 'failed';
        else if (tries > 0) result = 'sent';
      }
      await post(new Date().toISOString()).catch(() => {}); // end the test alert; its receiver sends no "resolved" email

      if (result === 'sent') {
        return done({ ok: true, status: 'sent', message: `The mail server at ${where()} accepted the test email for ${recipients()}. If it does not arrive within a few minutes, look in the junk folder, then ask IT whether their mail filter held it.` });
      }
      // It failed or nothing happened: talk to the mail server directly to find out why.
      const diag = await check(email);
      if (result === 'failed') {
        return done({ ok: false, status: 'failed', message: diag.problem || `The mail server at ${where()} refused the test email, although a direct check of it passed. Alertmanager's log says why: docker compose -f compose.office.yml logs --tail 30 alertmanager`, steps: diag.steps });
      }
      return done({ ok: false, status: 'no-result', message: diag.problem || `Alertmanager did not report a result within ${Math.round(waitMs / 1000)} seconds. The email may still arrive; Alertmanager's log says more: docker compose -f compose.office.yml logs --tail 30 alertmanager`, steps: diag.steps });
    } catch (e) {
      return done({ ok: false, status: 'error', message: `The test could not be run: ${e.message}` });
    } finally { testing = false; }

    function done(r) {
      lastTest = { ...r, t, by: user || null };
      log[r.ok ? 'info' : 'warn']('test email', { status: r.status, by: user || null });
      return lastTest;
    }
  }

  /** For the dashboard. Never includes the password. */
  function state() {
    return {
      email: {
        state: settings.emailState, missing: settings.missing,
        server: email.host ? where() : null, from: email.from || null, to: email.to.map(bareAddress),
        loaded: loaded.email,
      },
      heartbeat: { configured: settings.heartbeat, loaded: loaded.heartbeat },
      lastTest,
    };
  }

  return { refresh, sendTest, state };
}
