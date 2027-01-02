// Systems: every partition, grouped by environment.
import { $, ago, badge, esc, glyph, icon, n0, pct } from '../../util.js';
import { patch } from '../patch.js';
import { render, switchSystem } from '../../app.js';
import { empty, envTag, groupBlocked, segmented, systemHealth } from '../shared.js';
import { S } from '../state.js';

export const views = {
  systems: {
    title: () => 'Systems',
    subtitle: () => 'Every IBM i partition Lookout for i is watching, grouped by environment. Select one to drill in.',
    mount(el) {
      el.innerHTML = `<div class="fleet-summary" id="fl-summary"></div>
        <div class="bar-row" id="fl-filter"></div>
        <div id="fl-groups"></div>
        <section class="card"><div class="card-head"><h2>Compare partitions</h2><p>CPU, system ASP and work side by side</p></div><div id="fl-compare"></div></section>`;
      el.addEventListener('click', (e) => {
        const seg = e.target.closest('#fl-env [data-k]');
        if (seg) { S.envFilter = seg.dataset.k; render(); return; }
        const card = e.target.closest('[data-system]');
        if (card) { switchSystem(card.dataset.system); location.hash = '#overview'; }
      });
    },
    update() { renderFleet(); },
  },
};


function fleetTile(ic, c, label, big, sub) {
  return `<div class="fl-tile" style="--c:${c}"><span class="fl-h">${icon(ic, 15)}${esc(label)}</span><b>${esc(String(big))}</b><span class="fl-sub">${esc(sub)}</span></div>`;
}

function systemCard(sys) {
  const s = sys.snapshot; if (!s) return '';
  const hs = systemHealth(sys), st = s.status;
  const msgw = s.jobs.filter((j) => j.status === 'MSGW').length;
  const activeNow = sys.id === S.provider?.activeSystem;
  return `<button type="button" class="fleet-card ${hs.state}${activeNow ? ' active' : ''}" data-system="${esc(sys.id)}">
    <div class="fc-top">${glyph(hs.state, 18)}<div class="fc-name"><b>${esc(sys.name)}</b><span>${esc(sys.model || '')}</span></div>${badge(hs.connected ? 'ok' : 'critical', hs.connected ? 'Connected' : 'Lost')}</div>
    <div class="fc-metrics">
      <div><span>CPU</span><b>${esc(pct(st.cpuPct))}</b></div>
      <div><span>System ASP</span><b>${esc(pct(st.aspUsedPct))}</b></div>
      <div><span>Active jobs</span><b>${esc(n0(st.activeJobs))}</b></div>
      <div><span>In MSGW</span><b>${esc(n0(msgw))}</b></div>
    </div>
    <div class="fc-foot"><span class="mono">${esc(sys.release)}</span><span>${s.health?.lastSuccess ? `updated ${esc(ago(s.health.lastSuccess))}` : '\u2014'}</span></div>
  </button>`;
}

function compareTable(fleet) {
  return `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>Env</th><th class="num">CPU</th><th class="num">System ASP</th><th class="num">Active jobs</th><th class="num">MSGW</th><th class="num">Firing</th></tr></thead><tbody>${fleet.map((sys) => {
    const s = sys.snapshot; if (!s) return '';
    const st = s.status, msgw = s.jobs.filter((j) => j.status === 'MSGW').length, f = groupBlocked(s.alerts.firing).length, hs = systemHealth(sys);
    return `<tr class="${sys.id === S.provider?.activeSystem ? 'active' : ''}"><td><button type="button" class="linklike" data-system="${esc(sys.id)}">${glyph(hs.state, 14)} ${esc(sys.name)}</button></td><td>${envTag(sys.env)}</td><td class="num">${esc(pct(st.cpuPct))}</td><td class="num">${esc(pct(st.aspUsedPct))}</td><td class="num">${esc(n0(st.activeJobs))}</td><td class="num">${esc(n0(msgw))}</td><td class="num">${n0(f)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function renderFleet() {
  const fleet = S.fleet || [];
  if (!fleet.length) { patch($('#fl-groups'), empty('info', 'No systems', 'No partitions are configured.')); return; }
  // With one partition, fleet totals and a one-row comparison only repeat the card, so show the card alone.
  const one = fleet.length === 1;
  $('#fl-summary').hidden = one; $('#fl-filter').hidden = one;
  $('#fl-compare').closest('.card').hidden = one;
  if (one) {
    patch($('#fl-groups'), `<div class="fleet-cards">${systemCard(fleet[0])}</div><p class="note fleet-one">This server watches one partition. The fleet summary and side-by-side comparison appear when Lookout for i watches several.</p>`);
    return;
  }
  const h = fleet.map(systemHealth);
  const healthy = h.filter((x) => x.state === 'ok').length;
  const warn = h.filter((x) => x.state === 'warning').length;
  const crit = h.filter((x) => x.state === 'critical').length;
  const firing = fleet.reduce((a, s) => a + groupBlocked(s.snapshot?.alerts.firing || []).length, 0);
  patch($('#fl-summary'), [
    fleetTile('systems', 'var(--blue)', 'Systems', fleet.length, 'partitions watched'),
    fleetTile('health', 'var(--green)', 'Healthy', healthy, healthy === fleet.length ? 'all clear' : 'within thresholds'),
    fleetTile('alerts', 'var(--orange)', 'With warnings', warn, warn ? 'need a look' : 'none'),
    fleetTile('alerts', 'var(--red)', 'Critical', crit, crit ? 'act now' : 'none'),
    fleetTile('incidents', 'var(--purple)', 'Firing alerts', firing, 'across the fleet'),
  ].join(''));
  const envs = [...new Set(fleet.map((s) => s.env).filter(Boolean))];
  patch($('#fl-filter'), segmented('fl-env', [['all', `All ${fleet.length}`], ...envs.map((e) => [e, `${e} ${fleet.filter((s) => s.env === e).length}`])], S.envFilter, 'Environment'));
  const shown = fleet.filter((s) => S.envFilter === 'all' || s.env === S.envFilter);
  const byEnv = {};
  for (const s of shown) (byEnv[s.env || ''] ||= []).push(s);
  patch($('#fl-groups'), Object.entries(byEnv).map(([env, list]) => `<div class="fleet-group"><h2 class="fleet-env">${envTag(env)} <span>${list.length} ${list.length === 1 ? 'partition' : 'partitions'}</span></h2><div class="fleet-cards">${list.map(systemCard).join('')}</div></div>`).join(''));
  patch($('#fl-compare'), compareTable(fleet));
}
