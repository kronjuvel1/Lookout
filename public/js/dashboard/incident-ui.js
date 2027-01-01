// Incident cards and the actions on them (acknowledge, assign, note, resolve, silence).
import { $, ago, badge, dayTime, esc, glyph, icon, n0, span } from '../util.js';
import { patch } from './patch.js';
import { createIncidentStore } from '../incidents.js';
import { render } from '../app.js';
import { empty, resourceOf } from './shared.js';
import { S } from './state.js';

const incActor = () => (S.me && S.me.user) || 'operator';
// Read-only viewers can't take incident actions; demo (no sign-in) acts as an admin.
const canAct = () => !(S.me && S.me.role === 'viewer');
export const SEV_GLYPH = { critical: 'critical', warning: 'warning', informational: 'info' };
const sevWord = (s) => ({ critical: 'Critical', warning: 'Warning', informational: 'Informational' }[s] || s);

export function makeIncidentStore() {
  if (S.provider?.kind === 'live') {
    const get = (path) => fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return createIncidentStore({ backend: 'api', get, post, actor: incActor });
  }
  return createIncidentStore({ backend: 'local', actor: incActor, storageKey: `lookout:incidents:${S.provider?.activeSystem || 'demo'}` });
}

const incStatusBadge = (i) => i.silenced ? badge('pending', 'Silenced')
  : i.status === 'resolved' ? badge('resolved', 'Resolved')
    : i.status === 'acknowledged' ? badge('info', 'Acknowledged')
      : badge(SEV_GLYPH[i.severity] || 'warning', 'Firing');

function incidentMeta(i) {
  const bits = [];
  if (i.ack) bits.push(['Acknowledged', `${i.ack.by}, ${ago(i.ack.at)}`]);
  if (i.assignee) bits.push(['Assigned to', i.assignee]);
  if (i.resolution) bits.push(['Resolved', `${i.resolution.by}, ${ago(i.resolution.at)}`]);
  if (i.silenced) bits.push(['Silenced until', new Date(i.silencedUntil).toLocaleString()]);
  return bits.map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join('');
}

function incidentNotes(i) {
  if (!i.notes || !i.notes.length) return '';
  return `<div class="inc-notes"><h3>Notes</h3><ul>${i.notes.slice().reverse().map((n) => `<li><p>${esc(n.text)}</p><span>${esc(n.by)} · ${esc(ago(n.at))}</span></li>`).join('')}</ul></div>`;
}

function incidentActions(i) {
  if (i.kind === 'message' || !canAct()) return '';
  const btn = (action, label, extra = '') => `<button type="button" class="inc-btn" data-inc="${esc(i.key)}" data-action="${action}" ${extra}>${esc(label)}</button>`;
  const live = i.status !== 'resolved';
  const out = [];
  if (live && !i.acknowledged) out.push(btn('ack', 'Acknowledge'));
  if (live && i.acknowledged) out.push(btn('unack', 'Un-acknowledge'));
  out.push(btn('assign', i.assignee ? 'Reassign' : 'Assign'));
  out.push(btn('note', 'Add note'));
  if (live) out.push(btn('resolve', 'Resolve')); else out.push(btn('reopen', 'Reopen'));
  if (live && !i.silenced) out.push(`<span class="inc-silence">Silence ${btn('silence', '1h', 'data-mins="60"')}${btn('silence', '4h', 'data-mins="240"')}${btn('silence', '24h', 'data-mins="1440"')}</span>`);
  if (i.silenced) out.push(btn('unsilence', 'Unsilence'));
  return `<div class="inc-actions">${out.join('')}</div>${incidentForm(i)}`;
}

// The field for Assign, Add note and Resolve, under the buttons. One is open at a time (S.incForm).
const FORMS = {
  assign: { label: 'Assign to', hint: 'Leave it blank to clear.', save: 'Assign' },
  note: { label: 'Note', hint: '', save: 'Save note' },
  resolve: { label: 'Resolution note', hint: 'Optional.', save: 'Resolve' },
};
function incidentForm(i) {
  const f = S.incForm?.key === i.key && FORMS[S.incForm.action];
  if (!f) return '';
  const a = S.incForm.action, hint = f.hint ? ' aria-describedby="inc-form-h"' : '';
  // Names already used in the log, so a colleague is picked rather than retyped.
  const names = [...new Set(S.incidents.flatMap((x) => [x.assignee, x.ack?.by, ...(x.notes || []).map((n) => n.by)]).filter(Boolean))].sort();
  return `<form class="inc-form" id="inc-form-${a}">
    <label for="inc-field-${a}">${f.label}</label>
    ${a === 'assign' ? `<input class="input" id="inc-field-${a}" list="inc-names" autocomplete="off" value="${esc(i.assignee || '')}"${hint}><datalist id="inc-names">${names.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>`
      : `<textarea class="input" id="inc-field-${a}" rows="3"${a === 'note' ? ' required' : ''}${hint}></textarea>`}
    ${f.hint ? `<p class="hint" id="inc-form-h">${f.hint}</p>` : ''}
    <div class="inc-form-end"><button type="submit" class="btn primary sm">${f.save}</button><button type="button" class="btn sm" data-inc="${esc(i.key)}" data-action="cancel">Cancel</button></div>
  </form>`;
}

function incidentCard(i) {
  const open = S.openIncidents.has(i.key);
  const g = i.status === 'resolved' ? 'resolved' : SEV_GLYPH[i.severity] || 'warning';
  const when = i.status === 'resolved' ? `resolved ${ago(i.resolution?.at || i.endsAt || i.firstSeen)}` : `for ${span(Date.now() - (i.startedFiring || i.firstSeen))}`;
  return `<li class="inc-card ${esc(i.status)}${i.silenced ? ' silenced' : ''}" data-row="${esc(i.key)}">
    <div class="inc-top" data-inc="${esc(i.key)}" data-action="toggle" role="button" tabindex="0" aria-expanded="${open}">
      ${glyph(g, 18)}
      <div class="inc-head"><p class="inc-title">${esc(i.title)}${resourceOf(i.labels) ? `<span class="res mono">${esc(resourceOf(i.labels))}</span>` : ''}</p><p class="inc-sum">${esc(i.summary)}</p></div>
      <span class="inc-status">${incStatusBadge(i)}</span><span class="inc-when">${esc(when)}</span><span class="chev">${icon('chevron', 16)}</span>
    </div>
    ${open ? `<div class="inc-body">
      <ul class="list kv"><li><span>Severity</span><span>${esc(sevWord(i.severity))}</span></li><li><span>First seen</span><span>${esc(dayTime(i.firstSeen))}</span></li>${i.startedFiring ? `<li><span>Started firing</span><span>${esc(dayTime(i.startedFiring))}</span></li>` : ''}${incidentMeta(i)}<li><span>Rule</span><span class="mono">${esc(i.name)}</span></li></ul>
      ${incidentNotes(i)}${incidentActions(i)}
    </div>` : ''}
  </li>`;
}

export function renderIncidentList() {
  const el = $('#inc-list'); if (!el) return;
  const f = S.incFilter, q = f.q.trim().toLowerCase();
  const list = S.incidents.filter((i) => {
    if (f.status === 'open' && !(i.status === 'firing' && !i.silenced)) return false;
    if (f.status === 'acknowledged' && i.status !== 'acknowledged') return false;
    if (f.status === 'resolved' && i.status !== 'resolved') return false;
    if (f.sev !== 'all' && i.severity !== f.sev) return false;
    const t = i.startedFiring || i.firstSeen;
    if (f.when === '24h' && Date.now() - t > 24 * 3600e3) return false;
    if (f.when === '7d' && Date.now() - t > 7 * 24 * 3600e3) return false;
    if (q) { const hay = `${i.title} ${i.summary} ${i.name} ${i.assignee || ''} ${resourceOf(i.labels) || ''} ${(i.notes || []).map((n) => n.text).join(' ')}`.toLowerCase(); if (!hay.includes(q)) return false; }
    return true;
  });
  const start = (i) => i.startedFiring || i.firstSeen, end = (i) => (i.status === 'resolved' ? (i.resolution?.at || i.endsAt || start(i)) : Date.now());
  const SEV = { critical: 0, warning: 1, informational: 2 };
  if (f.sort === 'oldest') list.sort((a, b) => start(a) - start(b));
  else if (f.sort === 'severity') list.sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || start(b) - start(a));
  else if (f.sort === 'duration') list.sort((a, b) => (end(b) - start(b)) - (end(a) - start(a)));
  $('#inc-count') && ($('#inc-count').textContent = `${n0(list.length)} of ${n0(S.incidents.length)}`);
  patch(el, list.length ? list.map(incidentCard).join('') : `<li class="inc-empty">${empty('ok', 'No incidents', 'Nothing matches these filters.')}</li>`);
}

export function incidentInline(a) {
  const i = a.state === 'firing' && S.incById ? S.incById.get(a.key) : null;
  if (!i) return '';
  return `<div class="inc-inline">${incStatusBadge(i)}${incidentNotes(i)}${incidentActions(i)}</div>`;
}

/** Save a change and redraw. Returns false when the server did not save it, and says so in the banner. */
async function change(s, fn) {
  let saved = true;
  try {
    await fn();
    S.notice = null;
  } catch (err) {
    // Not saved: say so, and show the server's state again rather than a change that didn't happen.
    saved = false;
    S.notice = `That change was not saved. ${err.message}`;
    await s.load(true).catch(() => {});
  }
  if (S.data) { S.incidents = s.sync(S.data); S.incById = new Map(S.incidents.map((i) => [i.key, i])); }
  render();
  return saved;
}

// Close the open form and go back to the button it came from (Resolve is gone once it has worked).
function closeForm() {
  const { key, action } = S.incForm || {};
  S.incForm = null;
  render();
  const all = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#content [data-inc]'))].filter((b) => b.dataset.inc === key);
  (all.find((b) => b.dataset.action === action) || all.find((b) => b.dataset.action === 'toggle') || all[0])?.focus();
}

let saving = false;
/** Assign, Add note and Resolve. What was typed stays in the form when it could not be saved. */
export async function onIncidentSubmit(e) {
  if (!e.target.matches?.('.inc-form')) return;
  e.preventDefault();
  const s = S.incStore, { key, action } = S.incForm || {};
  if (!s || !key || !canAct() || saving) return;
  const text = e.target.querySelector('input, textarea').value.trim();
  if (action === 'note' && !text) return;
  saving = true; // one save per click of the button
  const saved = await change(s, () => (action === 'assign' ? s.assign(key, text) : action === 'note' ? s.addNote(key, text) : s.resolve(key, text)));
  saving = false;
  if (saved) closeForm();
}

export async function onIncidentAction(e) {
  if (e.key === 'Escape' && e.target.closest('.inc-form')) { closeForm(); return; }
  const t = e.target.closest('[data-inc]'); if (!t) return;
  if (e.type === 'keydown' && !(e.key === 'Enter' || e.key === ' ')) return;
  if (e.type === 'keydown') e.preventDefault();
  const key = t.dataset.inc, action = t.dataset.action, s = S.incStore; if (!s) return;
  if (action !== 'toggle' && !canAct()) return;
  if (action === 'cancel') { closeForm(); return; }
  if (FORMS[action]) {
    S.incForm = { key, action };
    render();
    document.getElementById(`inc-field-${action}`)?.focus();
    return;
  }
  await change(s, async () => {
    if (action === 'toggle') { if (S.openIncidents.has(key)) S.openIncidents.delete(key); else S.openIncidents.add(key); }
    else if (action === 'ack') await s.acknowledge(key);
    else if (action === 'unack') await s.unacknowledge(key);
    else if (action === 'reopen') await s.reopen(key);
    else if (action === 'unsilence') await s.unsilence(key);
    else if (action === 'silence') await s.silence(key, Date.now() + Number(t.dataset.mins) * 60000);
  });
}
