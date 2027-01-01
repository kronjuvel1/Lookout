// Reports › Scheduled: report definitions kept by the server (or this browser on the static demo).
import { $, ago, esc, icon } from '../../util.js';
import { patch } from '../patch.js';
import { empty } from '../shared.js';
import { S } from '../state.js';

export const views = {
  scheduled: {
    title: () => 'Scheduled reports',
    subtitle: () => 'Reports that generate on a cadence — daily, weekly or monthly. Set them up here; a deployed server writes each one and can hand it to your delivery step.',
    mount(el) {
      el.innerHTML = `<div class="grid">
        <section class="card s7"><div class="card-head"><h2>Schedules</h2><p id="sch-note"></p></div><div id="sch-list"><div class="empty"><span class="spinner"></span></div></div></section>
        <section class="card s5" id="sch-new-card"><div class="card-head"><h2>New schedule</h2></div><div id="sch-new"></div></section>
      </div>`;
      el.addEventListener('click', (e) => onScheduleClick(e));
      el.addEventListener('submit', (e) => { e.preventDefault(); if (e.target.id === 'sch-form') saveSchedule(); });
      loadSchedules();
    },
    update() {},
  },
};

// ---------- scheduled reports ----------
// Schedules live on the server. The static demo (no server) keeps them in the browser so the
// workflow still works, with a note; a deployed server persists them and generates on cadence.
const SCHED_LS = 'lookout:schedules';
const schedLocal = {
  list: () => { try { return JSON.parse(localStorage.getItem(SCHED_LS)) || []; } catch { return []; } },
  save(list) { try { localStorage.setItem(SCHED_LS, JSON.stringify(list)); } catch {} },
};
let schedServer = null; // null = unknown, true/false after first probe

async function schedApi(method, body, query) {
  const res = await fetch(`api/schedules${query ? `?${query}` : ''}`, { method, cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `The server answered ${res.status}.`);
  return j;
}

async function loadSchedules() {
  try {
    const j = await schedApi('GET');
    schedServer = true; S.schedules = j.schedules || []; S.schedReportDir = j.reportDir;
  } catch {
    schedServer = false; S.schedules = schedLocal.list();
  }
  renderSchedules();
}

const canSchedule = () => !(S.me && S.me.role === 'viewer');

function renderSchedules() {
  const list = $('#sch-list'); if (!list) return;
  const note = $('#sch-note');
  if (note) note.textContent = schedServer
    ? (S.schedReportDir ? 'The server writes each report to its output directory as it comes due.' : 'The server stamps each run; set an output directory to write the files.')
    : 'Stored in this browser for the demo. A deployed server persists these and generates them on cadence.';
  const rows = (S.schedules || []);
  patch(list, rows.length ? `<ul class="sch">${rows.map((s) => `
    <li class="${s.enabled ? '' : 'off'}">
      <div class="sch-main"><b>${esc(s.name)}</b><span class="sch-tags"><span class="tag">${esc(s.type)}</span><span class="tag">${esc(s.env === 'all' ? 'all systems' : s.env)}</span><span class="tag">${esc(s.format.toUpperCase())}</span>${s.enabled ? '' : '<span class="tag off">paused</span>'}</span>
        <span class="sch-last muted">${s.lastRunAt ? `last run ${ago(s.lastRunAt)} · ${esc(s.lastRunStatus || '')}` : 'not run yet'}${s.recipients?.length ? ` · to ${esc(s.recipients.join(', '))}` : ''}</span></div>
      <div class="sch-actions">${canSchedule() ? `<button class="btn sm" data-run="${esc(s.id)}">${icon('play', 14)}Run now</button><button class="btn sm" data-toggle="${esc(s.id)}">${s.enabled ? 'Pause' : 'Resume'}</button><button class="btn sm danger" data-del="${esc(s.id)}">${icon('critical', 14)}Delete</button>` : ''}</div>
    </li>`).join('')}</ul>` : empty('info', 'No scheduled reports yet', 'Fill in New schedule to send a report daily, weekly or monthly.'));

  const form = $('#sch-new');
  if (form) {
    if (!canSchedule()) { form.innerHTML = '<p class="hint">Scheduled reports are managed by administrators.</p>'; return; }
    form.innerHTML = `<form class="form" id="sch-form">
      <div class="form-row"><label for="sf-name">Name</label><input id="sf-name" class="input" maxlength="80" placeholder="Weekly infrastructure report" required></div>
      <div class="form-row"><label for="sf-type">Report</label><select id="sf-type" class="popup"><option value="daily">Daily health</option><option value="weekly" selected>Weekly infrastructure</option><option value="monthly">Monthly availability</option></select></div>
      <div class="form-row"><label for="sf-env">Systems</label><select id="sf-env" class="popup"><option value="all">All environments</option><option>PROD</option><option>UAT</option><option>DEV</option><option>DR</option></select></div>
      <div class="form-row"><label for="sf-format">Format</label><select id="sf-format" class="popup"><option value="pdf">PDF (print-ready)</option><option value="csv">CSV</option><option value="json">JSON</option></select></div>
      <div class="form-row"><label for="sf-to">Recipients</label><input id="sf-to" class="input" maxlength="200" placeholder="ops@example.com (optional)"></div>
      <div class="export-bar"><p class="hint">Delivery (email, a shared drive) is wired up per deployment.</p><button class="btn primary" type="submit">${icon('calendar', 16)}Add schedule</button></div>
    </form>`;
  }
}

async function persistSchedules(next) {
  if (schedServer) { const j = await schedApi('POST', next); S.schedules = j.schedules; }
  else { const list = schedLocal.list(); const i = list.findIndex((x) => x.id === next.id); if (i >= 0) list[i] = { ...list[i], ...next }; else list.push(next); schedLocal.save(list); S.schedules = list; }
  renderSchedules();
}

async function saveSchedule() {
  const name = $('#sf-name').value.trim();
  if (!name) return;
  const rec = $('#sf-to').value.split(',').map((x) => x.trim()).filter(Boolean);
  const sched = { id: `sch_${Math.random().toString(36).slice(2, 10)}`, name, type: $('#sf-type').value, env: $('#sf-env').value, format: $('#sf-format').value, recipients: rec, enabled: true, createdAt: Date.now() };
  try { await persistSchedules(sched); } catch (e) { alert(e.message); }
}

async function onScheduleClick(e) {
  const run = e.target.closest('[data-run]');
  const del = e.target.closest('[data-del]');
  const tog = e.target.closest('[data-toggle]');
  try {
    if (run) {
      const b = run; b.disabled = true; b.textContent = 'Running…';
      if (schedServer) { const j = await schedApi('POST', { action: 'run', id: run.dataset.run }); S.schedules = S.schedules.map((s) => (s.id === j.schedule.id ? j.schedule : s)); }
      else { const list = schedLocal.list(); const s = list.find((x) => x.id === run.dataset.run); if (s) { s.lastRunAt = Date.now(); s.lastRunStatus = 'generated in browser'; schedLocal.save(list); S.schedules = list; } }
      renderSchedules(); return;
    }
    if (tog) { const s = (S.schedules || []).find((x) => x.id === tog.dataset.toggle); if (s) await persistSchedules({ ...s, enabled: !s.enabled }); return; }
    if (del) {
      if (schedServer) { const j = await schedApi('DELETE', null, `id=${encodeURIComponent(del.dataset.del)}`); S.schedules = j.schedules; }
      else { S.schedules = schedLocal.list().filter((x) => x.id !== del.dataset.del); schedLocal.save(S.schedules); }
      renderSchedules(); return;
    }
  } catch (err) { alert(err.message); renderSchedules(); }
}
