// Alert emails on the Alerts page: whether anyone is emailed, and the "Send test email" button.
// The server side is server/notify.js; the setup steps are in docs/email-alerts.md.
import { $, ago, badge, esc, icon } from '../util.js';
import { patch } from './patch.js';
import { S } from './state.js';

const DOCS = 'https://github.com/kronjuvel1/lookout/blob/main/docs/email-alerts.md';
const canTest = () => !(S.me && S.me.role === 'viewer');
const local = { busy: false, result: null };

/** The newest test result: from the server's snapshot, or from this page's own click. */
function lastTest(n) {
  const a = n.lastTest, b = local.result;
  return !a ? b : !b ? a : (a.t >= b.t ? a : b);
}

/** @param {HTMLElement} el the card @param {any} n integrations.notify from the snapshot */
export function renderNotifyCard(el, n) {
  el.hidden = !n;
  if (!n) return;
  const e = n.email;
  const restart = 'docker compose -f compose.office.yml up -d alertmanager';
  /** [badge state, badge word, title, text] */
  const [st, word, title, text] = e.state === 'off'
    ? ['warning', 'Off', 'Nobody is emailed about alerts', 'Alerts only show here. Ask IT for a mail server and add it to .env on the Lookout for i server.']
    : e.state === 'incomplete'
      ? ['warning', 'Incomplete', 'Email is not fully set up', `${e.missing.join(', ')} ${e.missing.length > 1 ? 'are' : 'is'} still empty in .env on the Lookout for i server.`]
      : e.loaded === false
        ? ['warning', 'Not loaded', 'Alertmanager has not loaded the email settings', `They are in .env, but Alertmanager started without them. On the server, run: ${restart}`]
        : e.loaded === null
          ? ['pending', 'Unknown', `Alerts go to ${e.to.join(', ')}`, `Alertmanager is not answering, so Lookout for i cannot tell whether email works. Mail server ${e.server}.`]
          : ['ok', 'On', `Alerts are emailed to ${e.to.join(', ')}`, `Through ${e.server}, from ${e.from}. One email per problem, a reminder every 12 hours (4 hours when critical) while it lasts, and one when it clears.`];
  const t = lastTest(n);
  const testLine = local.busy
    ? `<p class="notify-result pending" role="status">${icon('mail', 14)}Sending a test email through Alertmanager. This takes up to 30 seconds.</p>`
    : t ? `<div class="notify-result ${t.ok ? 'ok' : 'critical'}" role="status"><p><b>${t.ok ? 'Test email accepted' : 'Test email failed'}</b> ${esc(ago(t.t))}${t.by ? ` (${esc(t.by)})` : ''}. ${esc(t.message)}</p>${t.steps?.length ? `<ul class="notify-steps">${t.steps.map((s) => `<li class="${s.ok ? 'ok' : 'critical'}"><span>${esc(s.step)}</span><span>${esc(s.detail)}</span></li>`).join('')}</ul>` : ''}</div>`
      : '';
  const hb = n.heartbeat;
  const hbText = hb.configured ? (hb.loaded === false ? `Outside check: set in .env but not loaded yet (${restart}).` : 'Outside check: on. A heartbeat goes out every minute, so you hear about it if this server stops.') : 'Outside check: off. If this server itself stops, nobody is told.';
  patch(el, `<div class="card-head"><h2>${icon('mail', 18)}Email notifications</h2>${badge(st, word)}</div>
    <div class="notify-body">
      <div class="grow"><p class="title">${esc(title)}</p><p class="sub">${esc(text)}</p><p class="sub">${esc(hbText)} <a href="${DOCS}" target="_blank" rel="noopener">How to set up email and the outside check${icon('external', 12)}</a></p></div>
      ${canTest() ? `<button type="button" class="btn sm" id="notify-test" ${local.busy || e.state !== 'on' ? 'disabled' : ''}>${icon('mail', 14)}Send test email</button>` : ''}
    </div>${testLine}`);
}

/** Wire the button once, on the Alerts page's element. @param {HTMLElement} root @param {() => void} rerender */
export function wireNotifyCard(root, rerender) {
  root.addEventListener('click', async (ev) => {
    if (!ev.target.closest('#notify-test') || local.busy) return;
    local.busy = true; rerender();
    let r;
    try {
      const res = await fetch('api/notify', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ action: 'test' }) });
      const body = await res.json().catch(() => ({}));
      r = res.ok ? body.result : { ok: false, message: body.error || `The server answered ${res.status}.` };
      if (res.ok && body.state && S.data?.integrations) S.data.integrations.notify = body.state;
    } catch { r = { ok: false, message: 'The Lookout for i server did not answer.' }; }
    local.result = { t: Date.now(), ...r };
    local.busy = false; rerender();
    $('#notify-test')?.focus();
  });
}
