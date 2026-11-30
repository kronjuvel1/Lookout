// Landing page: appearance menu, scroll reveals, a live mini dashboard on demo data,
// and a smooth hand-off to the dashboard.
import { themeMenu } from './theme.js';
import { rings, setRings, sparkline } from './charts.js';
import { icon, pct, n0 } from './util.js';
import { createDemo } from './demo.js';
import { createEngine } from './engine.js';

themeMenu(document.getElementById('theme'));

// On a Lookout server watching a real IBM i, say so instead of promising demo data.
fetch('api/snapshot', { headers: { accept: 'application/json' } }).then(async (r) => {
  if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return;
  const d = await r.json();
  if (d.source === 'live') document.getElementById('mode-note').textContent = `This Lookout server is reading ${d.system?.name || 'your IBM i'} live.`;
}).catch(() => {});

const top = document.getElementById('top');
addEventListener('scroll', () => top.classList.toggle('scrolled', scrollY > 8), { passive: true });

// Sections fade in as they scroll into view.
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add('shown'); io.unobserve(e.target); }
}, { rootMargin: '0px 0px -10% 0px' });
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

// Entering the dashboard: browsers with cross-document view transitions morph the logo
// into the sidebar; the dashboard plays its own short entrance either way.
for (const a of document.querySelectorAll('[data-enter]')) {
  a.addEventListener('click', () => { try { sessionStorage.setItem('lookout:entered', '1'); } catch { /* private mode */ } });
}

// A live mini dashboard, on the same demo engine the dashboard uses.
document.getElementById('mini-side').innerHTML = `<b>PROD01</b>${[['overview', 'Overview', true], ['alerts', 'Alerts'], ['trends', 'Trends'], ['jobs', 'Active jobs'], ['messages', 'Operator messages'], ['storage', 'Storage'], ['report', 'Export data']]
  .map(([ic, l, on]) => `<span class="${on ? 'on' : ''}">${icon(ic, 14)}${l}</span>`).join('')}`;
const ringsEl = document.getElementById('mini-rings');
ringsEl.innerHTML = rings([{ color: 'var(--blue)' }, { color: 'var(--purple)' }, { color: 'var(--green)' }], 108, 11, 3);

const demo = createDemo();
const engine = createEngine({ source: demo.source, version: 'demo' });
engine.seed(demo.backfill());
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

async function tick() {
  await engine.collect();
  const d = engine.snapshot();
  const firing = d.alerts.firing, crit = firing.filter((a) => a.severity === 'critical').length;
  document.getElementById('mini-title').textContent = firing.length ? `${crit ? `${crit} critical, ` : ''}${firing.length - crit} ${firing.length - crit === 1 ? 'warning' : 'warnings'} on ${d.system.name}` : `${d.system.name} is healthy`;
  document.getElementById('mini-text').textContent = firing[0]?.summary || 'No alerts are firing.';
  setRings(ringsEl.querySelector('svg'), [
    { value: d.status.cpuPct / 100 }, { value: d.status.aspUsedPct / 100, color: d.status.aspUsedPct >= 80 ? 'var(--orange)' : 'var(--purple)' }, { value: d.health.availabilityBudget },
  ]);
  const msgw = d.jobs.filter((j) => j.status === 'MSGW').length, replies = d.messages.filter((m) => m.needsReply).length;
  const h = engine.series(3600e3, 60).points;
  document.getElementById('mini-tiles').innerHTML = [
    ['CPU', pct(d.status.cpuPct), sparkline(h.map((p) => ({ t: p.t, v: p.cpu })), 'var(--blue)', { min: 0, max: 100 })],
    ['Active jobs', n0(d.status.activeJobs), sparkline(h.map((p) => ({ t: p.t, v: p.active })), 'var(--teal)')],
    ['Waiting on the operator', n0(msgw + replies), sparkline(h.map((p) => ({ t: p.t, v: p.msgw + p.replies })), 'var(--orange)', { min: 0, max: 5 })],
  ].map(([l, v, s]) => `<div class="mini-card"><p>${l}</p><b>${v}</b><div class="spark">${s}</div></div>`).join('');
  document.getElementById('mini-cpu').innerHTML = sparkline(d.cpuHistory, 'var(--blue)', { min: 0, max: 100 });
  if (!reduce) setTimeout(tick, 2000);
}
tick();
