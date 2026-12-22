// Incident cards and the actions on them (acknowledge, assign, note, resolve, silence).
import { $, ago, badge, dayTime, esc, glyph, icon, n0, span } from '../util.js';
import { createIncidentStore } from '../incidents.js';
import { render } from '../app.js';
import { empty, resourceOf } from './shared.js';
import { S } from './state.js';

export const incActor = () => (S.me && S.me.user) || 'operator';
// Read-only viewers can't take incident actions; demo (no sign-in) acts as an admin.
export const canAct = () => !(S.me && S.me.role === 'viewer');
export const SEV_GLYPH = { critical: 'critical', warning: 'warning', informational: 'info' };
export const sevWord = (s) => ({ critical: 'Critical', warning: 'Warning', informational: 'Informational' }[s] || s);

export function makeIncidentStore() {
  if (S.provider?.kind === 'live') {
    const get = (path) => fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return createIncidentStore({ backend: 'api', get, post, actor: incActor });
  }
  return createIncidentStore({ backend: 'local', actor: incActor, storageKey: `lookout:incidents:${S.provider?.activeSystem || 'demo'}` });
}

export const incStatusBadge = (i) => i.silenced ? badge('pending', 'Silenced')
  : i.status === 'resolved' ? badge('resolved', 'Resolved')
    : i.status === 'acknowledged' ? badge('info', 'Acknowledged')
      : badge(SEV_GLYPH[i.severity] || 'warning', 'Firing');

export function incidentMeta(i) {
  const bits = [];
  if (i.ack) bits.push(['Acknowledged', `${i.ack.by}, ${ago(i.ack.at)}`]);
  if (i.assignee) bits.push(['Assigned to', i.assignee]);
  if (i.resolution) bits.push(['Resolved', `${i.resolution.by}, ${ago(i.resolution.at)}`]);
  if (i.silenced) bits.push(['Silenced until', new Date(i.silencedUntil).toLocaleString()]);
  return bits.map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join('');
}

export function incidentNotes(i) {
  if (!i.notes || !i.notes.length) return '';
  return `<div class="inc-notes"><h3>Notes</h3><ul>${i.notes.slice().reverse().map((n) => `<li><p>${esc(n.text)}</p><span>${esc(n.by)} · ${esc(ago(n.at))}</span></li>`).join('')}</ul></div>`;
}

export function incidentActions(i) {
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
  return `<div class="inc-actions">${out.join('')}</div>`;
}

export function incidentCard(i) {
  const open = S.openIncidents.has(i.key);
  const g = i.status === 'resolved' ? 'resolved' : SEV_GLYPH[i.severity] || 'warning';
  const when = i.status === 'resolved' ? `resolved ${ago(i.resolution?.at || i.endsAt || i.firstSeen)}` : `for ${span(Date.now() - (i.startedFiring || i.firstSeen))}`;
  return `<li class="inc-card ${esc(i.status)}${i.silenced ? ' silenced' : ''}">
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
  el.innerHTML = list.length ? list.map(incidentCard).join('') : `<li class="inc-empty">${empty('ok', 'No incidents', 'Nothing matches these filters.')}</li>`;
}

export function incidentInline(a) {
  const i = a.state === 'firing' && S.incById ? S.incById.get(a.key) : null;
  if (!i) return '';
  return `<div class="inc-inline">${incStatusBadge(i)}${incidentNotes(i)}${incidentActions(i)}</div>`;
}

export async function onIncidentAction(e) {
  const t = e.target.closest('[data-inc]'); if (!t) return;
  if (e.type === 'keydown' && !(e.key === 'Enter' || e.key === ' ')) return;
  if (e.type === 'keydown') e.preventDefault();
  const key = t.dataset.inc, action = t.dataset.action, s = S.incStore; if (!s) return;
  if (action !== 'toggle' && !canAct()) return;
  try {
  if (action === 'toggle') { if (S.openIncidents.has(key)) S.openIncidents.delete(key); else S.openIncidents.add(key); }
  else if (action === 'ack') await s.acknowledge(key);
  else if (action === 'unack') await s.unacknowledge(key);
  else if (action === 'reopen') await s.reopen(key);
  else if (action === 'unsilence') await s.unsilence(key);
  else if (action === 'silence') await s.silence(key, Date.now() + Number(t.dataset.mins) * 60000);
  else if (action === 'assign') { const who = prompt('Assign to (a name), or leave blank to clear:', S.incById.get(key)?.assignee || ''); if (who === null) return; await s.assign(key, who.trim()); }
  else if (action === 'note') { const text = prompt('Add a note:'); if (!text || !text.trim()) return; await s.addNote(key, text.trim()); }
  else if (action === 'resolve') { const text = prompt('Resolution note (optional):', ''); if (text === null) return; await s.resolve(key, text.trim()); }
  else return;
  S.notice = null;
  } catch (err) {
    // Not saved: say so, and show the server's state again rather than a change that didn't happen.
    S.notice = `That change was not saved. ${err.message}`;
    await s.load(true).catch(() => {});
  }
  if (S.data) { S.incidents = s.sync(S.data); S.incById = new Map(S.incidents.map((i) => [i.key, i])); }
  render();
}
