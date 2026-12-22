// History, high availability, backups, the audit log and users.
import { $, ago, badge, dayTime, esc, hm, icon, n0 } from '../../util.js';
import { backupStatus, demoAudit, demoUsers, haStatus, systemHistory } from '../../demo-ops.js';
import { empty, segmented } from '../shared.js';
import { S } from '../state.js';

export const views = {
  history: {
    title: () => 'System history',
    subtitle: () => 'IPLs, PTF levels and maintenance activity for this partition.',
    mount(el) {
      el.innerHTML = `<div id="hist"></div>`;
      el.addEventListener('click', (e) => { const seg = e.target.closest('#hist-seg [data-k]'); if (seg) { S.histFilter = seg.dataset.k; renderHistory(); } });
    },
    update() { renderHistory(); },
  },

  ha: {
    title: () => 'HA / MIMIX',
    subtitle: () => 'Replication status between this partition and its HA partner.',
    mount(el) { el.innerHTML = `<div id="ha"></div>`; },
    update() { renderHa(); },
  },

  backup: {
    title: () => 'Backups',
    subtitle: () => 'Save history and coverage for this partition.',
    mount(el) { el.innerHTML = `<div id="bk"></div>`; },
    update() { renderBackup(); },
  },

  audit: {
    title: () => 'Audit log',
    subtitle: () => 'Security-relevant actions — sign-ins, incident changes and exports.',
    mount(el) { el.innerHTML = `<div id="audit"></div>`; },
    update() { renderAudit(); },
  },

  users: {
    title: () => 'Users',
    subtitle: () => 'Accounts and their access level.',
    mount(el) { el.innerHTML = `<div id="users"></div>`; },
    update() { renderUsers(); },
  },
};


// ---------- IBM i infrastructure modules (history, HA/MIMIX, backup) ----------
function opsSys() {
  const id = S.provider?.activeSystem;
  const cfg = S.provider?.systems?.find?.((x) => x.id === id);
  if (cfg) return cfg;
  const s = S.data?.system || {};
  return { id: s.name || 'SYSTEM', env: s.environment || s.env || null, release: s.release || 'V7R5M0' };
}
// History, HA and backup pages run on simulated data whenever the rest of the app does
// (the browser demo, or a server with no IBM i configured), so the demo has no dead ends.
const simulatedOps = () => S.provider?.kind === 'demo' || (S.data && S.data.source !== 'live');

function opsNotice(title, body) {
  return `<section class="card ops-notice">${icon('info', 22)}<div><h2>${esc(title)}</h2><p>${esc(body)}</p></div><span class="ops-tag">Needs live integration</span></section>`;
}

async function renderAudit() {
  const host = $('#audit'); if (!host) return;
  let entries;
  if (S.provider?.kind === 'demo') { entries = demoAudit(); }
  else if (S.me && S.me.role === 'viewer') { host.innerHTML = `<section class="card">${empty('info', 'Administrators only', 'The audit log is visible to administrators.')}</section>`; return; }
  else {
    try { const r = await fetch('api/audit', { cache: 'no-store' }); if (!r.ok) throw new Error(); entries = (await r.json()).entries; }
    catch { host.innerHTML = opsNotice('Audit log', 'Records sign-ins, incident changes and exports on the server, in memory and in LOOKOUT_AUDIT_FILE when set. Shown here when signed in as an administrator.'); return; }
  }
  // What each recorded action means, in words. Unknown ones show as recorded.
  const ACTION = { 'auth.login': 'Signed in', 'auth.login_failed': 'Sign-in refused', 'auth.logout': 'Signed out', 'server.start': 'Lookout for i started',
    'incidents.update': 'Changed incidents', 'report.run': 'Ran a scheduled report', 'report.schedule': 'Saved a report schedule',
    'report.schedule_delete': 'Deleted a report schedule', 'report.scheduled': 'Scheduled report sent',
    'notify.test': 'Sent a test alert email' };
  const said = (e) => ACTION[e.action] || e.action;
  const catOf = (e) => e.cat || (e.action.includes('failed') ? 'warn' : e.action.includes('login') || e.action.includes('update') ? 'ok' : 'info');
  // Search and a kind filter: sign-ins (failed ones first to look at), incident changes, exports, the rest.
  const KIND = (e) => (e.action.startsWith('auth.') ? 'auth' : e.action.startsWith('incidents.') ? 'incidents' : e.action.startsWith('report.') ? 'reports' : 'other');
  const F = (S.auditF ??= { q: '', k: 'all' });
  const q = F.q.trim().toLowerCase();
  const all = entries;
  entries = all.filter((e) => (F.k === 'all' || (F.k === 'failed' ? /failed/.test(e.action) : KIND(e) === F.k)) && (!q || `${e.user || ''} ${e.action} ${said(e)} ${e.detail || ''} ${e.client || ''}`.toLowerCase().includes(q)));
  const n = (k) => all.filter((e) => (k === 'failed' ? /failed/.test(e.action) : KIND(e) === k)).length;
  const had = document.activeElement?.id === 'au-q';
  host.innerHTML = `<div class="bar-row"><label class="search">${icon('search', 16)}<span class="sr">Search the audit log</span><input id="au-q" type="search" placeholder="Search user, action, detail or address" autocomplete="off" value="${esc(F.q)}"><kbd class="key-hint" aria-hidden="true">/</kbd></label>${segmented('au-k', [['all', `All ${all.length}`], ['auth', `Sign-ins ${n('auth')}`], ['failed', `Failed ${n('failed')}`], ['incidents', `Incidents ${n('incidents')}`], ['reports', `Reports ${n('reports')}`]], F.k, 'Kind')}</div>
    <section class="card"><div class="card-head"><h2>Recent activity</h2><p>${entries.length === all.length ? `${all.length} entries` : `${entries.length} of ${all.length} entries`}</p></div>
    ${entries.length ? '' : empty('info', 'Nothing matches', 'Clear the search or choose another kind.')}
    <div class="scroll"><table class="stack"><thead><tr><th>When</th><th>User</th><th>Action</th><th>Detail</th><th>From</th></tr></thead><tbody>
    ${entries.map((e) => `<tr class="${/failed/.test(e.action) ? 'au-fail' : ''}"><td>${esc(dayTime(e.t))}</td><td class="mono">${esc(e.user || '—')}${e.role ? ` <span class="role-tag ${esc(e.role)}">${esc(e.role)}</span>` : ''}</td><td title="${esc(e.action)}"><span class="audit-dot ${catOf(e)}"></span>${esc(said(e))}</td><td>${esc(e.detail || '')}</td><td class="mono">${esc(e.client || '—')}</td></tr>`).join('')}
    </tbody></table></div></section>`;
  const inp = $('#au-q');
  inp.addEventListener('input', () => { F.q = inp.value; renderAudit(); });
  if (had) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  $('#au-k').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { F.k = b.dataset.k; renderAudit(); } });
}

async function renderUsers() {
  const host = $('#users'); if (!host) return;
  let list;
  if (S.provider?.kind === 'demo') { list = demoUsers(); }
  else if (S.me && S.me.role === 'viewer') { host.innerHTML = `<section class="card">${empty('info', 'Administrators only', 'User management is visible to administrators.')}</section>`; return; }
  else {
    try { const r = await fetch('api/users', { cache: 'no-store' }); if (!r.ok) throw new Error(); list = (await r.json()).users; }
    catch { host.innerHTML = opsNotice('Users', 'Accounts come from LOOKOUT_USERS and administrators from LOOKOUT_ADMINS. Shown here when signed in as an administrator.'); return; }
  }
  host.innerHTML = `<section class="card"><div class="card-head"><h2>Accounts</h2><p>${list.filter((u) => u.role === 'admin').length} admin · ${list.filter((u) => u.role === 'viewer').length} read-only</p></div>
    <div class="scroll"><table class="stack"><thead><tr><th>User</th><th>Access</th><th>Note</th></tr></thead><tbody>
    ${list.map((u) => `<tr><td class="mono">${esc(u.name)}</td><td>${u.role === 'admin' ? badge('ok', 'Administrator') : badge('pending', 'Read-only')}</td><td>${esc(u.note || '')}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="note" style="margin-top:14px">Accounts live in <span class="mono">LOOKOUT_USERS</span> and administrators in <span class="mono">LOOKOUT_ADMINS</span>; add one with <span class="mono">npm run add-user</span>. Passwords are scrypt-hashed and never sent to the browser.</p>
  </section>`;
}

function renderHistory() {
  const host = $('#hist'); if (!host) return;
  if (!simulatedOps()) { host.innerHTML = opsNotice('System history', 'Reads QHST (QSYS2.HISTORY_LOG_INFO) for IPL and subsystem events, and QSYS2.PTF_INFO / GROUP_PTF_INFO for fix levels. Not yet collected on this server.'); return; }
  const h = systemHistory(opsSys());
  const f = S.histFilter || 'all';
  const cat = { IPL: 'IPL', PTF_APPLY: 'PTF', PTF_LOAD: 'PTF', SBS_START: 'Subsystem', SBS_END: 'Subsystem', SAVE: 'Save', SYSVAL: 'Config', RESTART: 'Restart' };
  const events = h.events.filter((e) => f === 'all' || cat[e.type] === f);
  host.innerHTML = `<div class="grid">
    <section class="card s4"><div class="card-head"><h2>Operating system</h2></div>
      <ul class="list kv">
        <li><span>Release</span><span>${esc(h.os.version)}</span></li>
        <li><span>Cumulative</span><span class="mono">${esc(h.os.cumLevel)}</span></li>
        <li><span>Last IPL</span><span>${esc(dayTime(h.os.lastIpl))}</span></li>
        <li><span>IPL type</span><span>${h.os.iplType === 'Abnormal' ? badge('warning', 'Abnormal') : badge('ok', 'Normal')}</span></li>
        <li><span>Uptime</span><span>${h.os.uptimeDays} days</span></li>
      </ul></section>
    <section class="card s8"><div class="card-head"><h2>PTF groups</h2><p>${h.ptfGroups.filter((g) => g.status === 'Installed').length} current of ${h.ptfGroups.length}</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Group</th><th>Title</th><th class="num">Level</th><th>Status</th></tr></thead><tbody>
      ${h.ptfGroups.map((g) => `<tr><td class="mono">${esc(g.id)}</td><td>${esc(g.title)}</td><td class="num mono">${g.level}</td><td>${g.status === 'Installed' ? badge('ok', 'Installed') : badge('pending', `Superseded · ${g.behind} behind`)}</td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="card s12"><div class="card-head"><h2>Maintenance timeline</h2><div id="hist-seg"></div></div>
      <ol class="timeline">${(() => { let day = ''; return events.map((e) => { const d = new Date(e.t).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }); const head = d !== day ? `<li class="tl-day">${esc(d)}</li>` : ''; day = d; return `${head}<li class="tl ${esc(e.cat)}"><span class="tl-dot"></span><div class="tl-body"><div class="tl-top"><b>${esc(e.title)}</b><span class="tl-when">${esc(hm(e.t))}</span></div><p>${esc(e.detail)}</p></div></li>`; }).join(''); })() || `<li class="tl-empty">No events of this kind in range.</li>`}</ol>
    </section>
  </div>`;
  $('#hist-seg').innerHTML = segmented('hist-seg', [['all', `All ${h.events.length}`], ['IPL', 'IPL'], ['PTF', 'PTF'], ['Subsystem', 'Subsystem'], ['Save', 'Save']], f, 'Filter events');
}

function renderHa() {
  const host = $('#ha'); if (!host) return;
  if (!simulatedOps()) { host.innerHTML = opsNotice('HA / MIMIX', 'Reads replication status from MIMIX — data group status, lag and backlog. Requires MIMIX on the partition and the integration enabled.'); return; }
  const ha = haStatus(opsSys());
  if (!ha.enabled) { host.innerHTML = `<section class="card">${empty('info', 'Not replicated', ha.reason)}</section>`; return; }
  const hs = ha.health === 'Healthy' ? 'ok' : ha.health === 'Behind' ? 'warning' : 'critical';
  host.innerHTML = `<div class="grid">
    <section class="card s5"><div class="card-head"><h2>Replication</h2>${badge(hs, ha.health)}</div>
      <ul class="list kv">
        <li><span>Product</span><span>${esc(ha.product)}</span></li>
        <li><span>Role</span><span>${esc(ha.role)}</span></li>
        <li><span>Partner</span><span class="mono">${esc(ha.partner)}</span></li>
        <li><span>Switchable</span><span>${ha.switchable ? badge('ok', 'Ready') : badge('warning', 'Not ready')}</span></li>
        <li><span>Last switch test</span><span>${esc(ago(ha.lastSwitchTest))}</span></li>
      </ul></section>
    <section class="card s7"><div class="card-head"><h2>Data groups</h2><p>${ha.groups.filter((g) => g.status === 'Active').length} active of ${ha.groups.length}</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Group</th><th>Type</th><th>Path</th><th>Status</th><th class="num">Lag</th><th class="num">Backlog</th></tr></thead><tbody>
      ${ha.groups.map((g) => `<tr><td class="mono">${esc(g.name)}</td><td>${esc(g.type)}</td><td class="mono">${esc(g.source)} → ${esc(g.target)}</td><td>${g.status === 'Active' ? badge('ok', 'Active') : badge('warning', 'Held')}</td><td class="num ${g.lagSec > 30 ? 'warn-text' : ''}">${g.lagSec < 60 ? g.lagSec + 's' : Math.round(g.lagSec / 60) + 'm'}</td><td class="num">${esc(n0(g.backlog))}</td></tr>`).join('')}
      </tbody></table></div></section>
  </div>`;
}

function renderBackup() {
  const host = $('#bk'); if (!host) return;
  if (!simulatedOps()) { host.innerHTML = opsNotice('Backups', 'Reads save history and coverage from BRMS — control groups and the save history log. Requires BRMS or a backup integration on the partition.'); return; }
  const b = backupStatus(opsSys());
  const ok = b.last.status === 'Completed';
  host.innerHTML = `<div class="grid">
    <section class="card s5"><div class="card-head"><h2>Last save</h2>${ok ? badge('ok', 'Completed') : badge('critical', 'Failed')}</div>
      <div class="bk-last"><b>${esc(b.last.type)}</b><span>${esc(dayTime(b.last.t))} · ${b.last.durationMin} min · ${b.last.sizeGB} GB · ${esc(b.last.control)}</span></div>
      ${b.missed ? `<p class="note warn-text" style="margin-top:12px">A scheduled save did not run in its expected window.</p>` : ''}
      <div class="card-head" style="margin-top:18px"><h2>Schedule</h2></div>
      <ul class="list kv">${b.schedule.map((s) => `<li><span>${esc(s.name)} <span class="mono" style="color:var(--label-2)">${esc(s.type)}</span></span><span>${esc(s.when)}</span></li>`).join('')}</ul>
    </section>
    <section class="card s7"><div class="card-head"><h2>Save history</h2><p>last 14 days · ${esc(b.product)}</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Type</th><th>Status</th><th class="num">Duration</th><th class="num">Size</th></tr></thead><tbody>
      ${b.history.map((x) => `<tr><td>${esc(dayTime(x.t))}</td><td>${esc(x.type)}</td><td>${x.status === 'Completed' ? badge('ok', 'OK') : badge('critical', 'Failed')}</td><td class="num">${x.durationMin}m</td><td class="num">${x.sizeGB} GB</td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="card s12"><div class="card-head"><h2>Coverage</h2></div>
      <div class="scroll"><table class="stack"><thead><tr><th>What</th><th>Last saved</th><th>Status</th></tr></thead><tbody>
      ${b.coverage.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(ago(c.lastSaved))}</td><td>${c.status === 'Covered' ? badge('ok', 'Covered') : badge('warning', c.status)}</td></tr>`).join('')}
      </tbody></table></div></section>
  </div>`;
}
