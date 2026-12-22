// Render an executive summary digest (from summary.js) to a self-contained, print-ready HTML
// document and to CSV. The HTML is the "PDF" export: it carries its own styles and is laid out
// for A4/Letter, so the browser's Print → Save as PDF produces a clean one- or two-page report.
// No DOM, no dependencies — the server, the scheduler and the client all share this.
import { ALERT_LIMITS } from '../thresholds.js';
import { esc } from '../util.js';

// The dashboard's palette: grays for everything normal, amber and red only for what needs a person.
const COLOR = { ok: '#1f8a4c', warning: '#b25f00', critical: '#c62828' };
const WORD = { ok: 'Healthy', warning: 'Needs attention', critical: 'Action required' };
const LEVEL = { ok: 'All clear', warning: 'Warning', critical: 'Critical' };
const pct = (v, d = 1) => (v == null ? '—' : `${v.toFixed(d)}%`);
const fmtDate = (t, tz) => new Date(t).toLocaleString('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDay = (t, tz) => new Date(t).toLocaleDateString('en-GB', { timeZone: tz, day: 'numeric', month: 'short' });
const dur = (min) => (min == null ? '—' : min < 60 ? `${Math.round(min)} min` : `${(min / 60).toFixed(1)} h`);

// Small severity marks, the same shapes the dashboard uses: a circle for critical, a triangle for warning.
const MARK = {
  critical: '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="#c62828"/><path d="M8 4.6v4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/><circle cx="8" cy="11.3" r="1" fill="#fff"/></svg>',
  warning: '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6 15 14H1L8 1.6Z" fill="#d97706"/><path d="M8 6v3.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="11.6" r=".95" fill="#fff"/></svg>',
  ok: '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="#1f8a4c"/><path d="m5 8.2 2 2 4-4.2" stroke="#fff" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
// The Lookout for i mark, inline so the file stands alone.
const LOGO = '<svg class="logo" viewBox="0 0 512 512" aria-hidden="true"><defs><mask id="lb"><g fill="#fff"><rect y="117" width="512" height="22"/><rect y="149" width="512" height="22"/><rect y="181" width="512" height="22"/><rect y="213" width="512" height="22"/><rect y="245" width="512" height="22"/><rect y="277" width="512" height="22"/><rect y="309" width="512" height="22"/><rect y="341" width="512" height="22"/><rect y="373" width="512" height="22"/></g><circle cx="294" cy="218" r="26" fill="#000"/></mask></defs><g mask="url(#lb)" fill="currentColor"><path d="M32 256 Q256 8 480 256 Q256 504 32 256 Z" fill="none" stroke="currentColor" stroke-width="34" stroke-linejoin="round"/><circle cx="256" cy="256" r="94"/></g></svg>';

const cls = (cond, c = 'warn') => (cond ? ` class="${c}"` : '');

function tiles(d) {
  return `<div class="fleet">${d.systems.map((r) => `
    <div class="sys">
      <div class="sys-top"><strong>${esc(r.id)}</strong>${r.env ? `<span class="env">${esc(r.env)}</span>` : ''}</div>
      <div class="sys-state ${r.status}">${MARK[r.status]}${esc(WORD[r.status])}</div>
      <dl><div><dt>CPU avg</dt><dd>${pct(r.cpu.avg)}</dd></div><div><dt>System ASP</dt><dd${cls(r.asp.now >= 80)}>${pct(r.asp.now, 1)}</dd></div></dl>
    </div>`).join('')}</div>`;
}

function attention(d) {
  if (!d.attention.length) return `<p class="clear">${MARK.ok}Nothing needs attention this period.</p>`;
  return `<table class="t att"><tbody>${d.attention.map((a) => `
    <tr><td class="m">${MARK[a.sev === 'critical' ? 'critical' : 'warning']}</td><td class="sysid">${esc(a.system)}</td>
      <td>${esc(a.what)}<span class="detail">${esc(a.detail)}</span></td></tr>`).join('')}</tbody></table>`;
}

function capacity(d) {
  const near = d.systems.filter((r) => r.asp.daysToWarn != null && r.asp.daysToWarn <= 90);
  const rows = near.sort((a, b) => a.asp.daysToWarn - b.asp.daysToWarn).map((r) => `
    <tr><td>${esc(r.id)}</td><td class="num">${pct(r.asp.now, 1)}</td>
      <td class="num${r.asp.daysToWarn <= 14 ? ' warn' : ''}">${r.asp.daysToWarn <= 0 ? 'Over the line' : `in ~${r.asp.daysToWarn} days`}</td>
      <td class="num muted">${r.asp.slope >= 0 ? '+' : ''}${r.asp.slope}% a day</td></tr>`).join('');
  const healthy = d.systems.length - near.length;
  return `<table class="t"><thead><tr><th>System</th><th class="num">System ASP</th><th class="num">Reaches 80%</th><th class="num">Trend</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="4" class="muted">No partition is trending toward the warning line.</td></tr>`}</tbody></table>
    ${healthy ? `<p class="note">${healthy} partition${healthy === 1 ? ' has' : 's have'} more than 90 days of headroom.</p>` : ''}`;
}

function slo(d) {
  return `<p class="lead">Fleet availability <b>${pct(d.fleet.availability, 3)}</b> against a ${d.systems[0]?.avail.target ?? 99.9}% target.</p>
    <table class="t"><thead><tr><th>System</th><th class="num">Uptime</th><th class="num">Target</th><th class="num">Downtime</th><th class="bud-h">Error budget used</th></tr></thead>
    <tbody>${d.systems.map((r) => { const used = Math.min(100, Math.round(r.avail.budgetUsed * 100)); const lvl = used >= 100 ? 'crit' : used >= 50 ? 'warn' : ''; return `
      <tr><td>${esc(r.id)}</td><td class="num${r.avail.met ? '' : ' crit'}">${pct(r.avail.upPct, 3)}</td><td class="num muted">${r.avail.target}%</td>
        <td class="num">${r.avail.downMin ? `${r.avail.downMin} min` : '—'}</td>
        <td><div class="bud"><span class="bar"><i class="${lvl}" style="width:${used}%"></i></span><span class="num${lvl ? ` ${lvl}` : ' muted'}">${used}%</span></div></td></tr>`; }).join('')}</tbody></table>`;
}

function incidents(d) {
  const i = d.incidents;
  const stat = (n, label) => `<div><b>${n}</b><span>${label}</span></div>`;
  const line = i.source === 'store'
    ? `<div class="stats">${stat(i.opened, 'opened')}${stat(i.resolved, 'resolved')}${stat(i.open, 'still open')}${i.mttaMin != null ? stat(dur(i.mttaMin), 'to acknowledge') : ''}${i.mttrMin != null ? stat(dur(i.mttrMin), 'to resolve') : ''}</div>`
    : `<div class="stats">${stat(i.opened, 'alert episodes')}${stat(i.open, 'still firing')}</div><p class="note">Connect the incident store to see time to acknowledge and resolve.</p>`;
  const open = i.openList?.length ? `<table class="t att"><tbody>${i.openList.map((o) => `<tr><td class="m">${MARK[o.severity === 'critical' ? 'critical' : 'warning']}</td><td class="sysid">${esc(o.system || '')}</td><td>${esc(o.title || '')}</td></tr>`).join('')}</tbody></table>` : '';
  return `${line}${open}`;
}

function trends(d) {
  return `<table class="t"><thead><tr><th>System</th><th class="num">CPU average</th><th class="num">CPU peak</th><th class="num">Active jobs</th></tr></thead>
    <tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${pct(r.cpu.avg)}</td><td class="num${r.cpu.peak >= ALERT_LIMITS.cpuPct ? ' warn' : ''}">${pct(r.cpu.peak)}</td><td class="num">${r.jobs.active}</td></tr>`).join('')}</tbody></table>`;
}

function protection(d) {
  return `<table class="t"><thead><tr><th>System</th><th>Backup (BRMS)</th><th class="num">Coverage</th><th>HA (MIMIX)</th></tr></thead>
    <tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td>
      ${r.bkp ? `<td${cls(r.bkp.lastStatus === 'Failed', 'crit') || cls(r.bkp.missed)}>${r.bkp.lastStatus || '—'}${r.bkp.missed ? ' · missed a run' : ''}</td>
      <td class="num">${r.bkp.coverage} of ${r.bkp.coverageOf}</td>` : '<td class="muted">Not measured</td><td class="num muted">—</td>'}
      ${r.ha ? `<td${r.ha.enabled && r.ha.health === 'Attention' ? ' class="warn"' : ' class="muted"'}>${r.ha.enabled ? r.ha.health : 'Not replicated'}</td>` : '<td class="muted">Not measured</td>'}</tr>`).join('')}</tbody></table>
    ${d.live ? `<p class="note">Lookout for i does not read BRMS or MIMIX yet, so backups and HA are not measured.</p>` : ''}`;
}

function changes(d) {
  return `<table class="t"><thead><tr><th>System</th><th>Release</th><th class="num">PTF groups behind</th><th>Last change</th></tr></thead>
    <tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.maint.os)}</td><td class="num${r.maint.ptfBehind ? ' warn' : ''}${r.maint.ptfBehind == null ? ' muted' : ''}">${r.maint.ptfBehind ?? 'Not measured'}</td><td class="muted">${esc(r.maint.lastEvent || '—')}</td></tr>`).join('')}</tbody></table>`;
}

function downtime(d) {
  const any = d.systems.some((r) => r.avail.downMin);
  return any
    ? `<table class="t"><thead><tr><th>System</th><th class="num">Downtime</th><th class="num">Uptime</th></tr></thead>
       <tbody>${d.systems.filter((r) => r.avail.downMin).map((r) => `<tr><td>${esc(r.id)}</td><td class="num warn">${r.avail.downMin} min</td><td class="num">${pct(r.avail.upPct, 3)}</td></tr>`).join('')}</tbody></table>`
    : `<p class="clear">${MARK.ok}No recorded downtime this period.</p>`;
}

const SECTION = {
  fleet: { title: 'Partitions', body: tiles },
  attention: { title: 'Needs attention', body: attention },
  capacity: { title: 'Capacity outlook', body: capacity },
  slo: { title: 'Availability', body: slo },
  incidents: { title: 'Incidents', body: incidents },
  trends: { title: 'Load', body: trends },
  protection: { title: 'Backup and replication', body: protection },
  changes: { title: 'Maintenance', body: changes },
  downtime: { title: 'Downtime', body: downtime },
};

// Laid out like the dashboard: one typeface, grays for structure, hairlines instead of boxes, colour only on
// what needs a person. A4 or Letter, one or two pages.
const CSS = `
:root{--ink:#16181d;--ink2:#5b6170;--ink3:#8a8f9a;--line:#e6e8ec;--line2:#cfd3da;--bg:#fff;--fill:#f4f5f7;--accent:#3a55e0;--warn:#b25f00;--crit:#c62828;--ok:#1f8a4c}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:13px/1.55 Archivo,'Segoe UI',system-ui,-apple-system,Roboto,'Helvetica Neue',Arial,sans-serif;font-feature-settings:'tnum' 1;-webkit-font-smoothing:antialiased}
.page{max-width:820px;margin:0 auto;padding:44px 48px 36px}
.brand{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:var(--ink)}
.logo{width:22px;height:22px;color:var(--ink)}
.brand .tag{margin-left:auto;font-weight:500;font-size:11.5px;color:var(--ink2);padding:2px 8px;border-radius:4px;box-shadow:inset 0 0 0 1px var(--line2)}
h1{margin:28px 0 4px;font-size:26px;line-height:1.2;font-weight:650;letter-spacing:-.02em}
.meta{color:var(--ink2);font-size:13px}
.verdict{display:flex;gap:12px;align-items:flex-start;margin:28px 0 0;padding:18px 0;border-top:2px solid var(--ink)}
.verdict .mk{width:22px;height:22px;margin-top:2px}
.verdict .word{display:block;font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--c)}
.verdict .head{display:block;font-size:19px;line-height:1.3;font-weight:600;letter-spacing:-.01em}
.kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.kpis div{padding:14px 0 14px 16px;border-left:1px solid var(--line)}
.kpis div:first-child{border-left:0;padding-left:0}
.kpis b{display:block;font-size:24px;line-height:1.1;font-weight:600;letter-spacing:-.02em}
.kpis span{display:block;margin-top:4px;font-size:12px;color:var(--ink2)}
.kpis .warn b{color:var(--warn)}.kpis .crit b{color:var(--crit)}
section{margin-top:34px}
h2{margin:0 0 10px;font-size:15px;line-height:1.3;font-weight:600;letter-spacing:-.005em}
.fleet{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));border-top:1px solid var(--line)}
.sys{padding:12px 14px 12px 0;border-bottom:1px solid var(--line)}
.sys + .sys{padding-left:14px;border-left:1px solid var(--line)}
.sys-top{display:flex;align-items:baseline;gap:6px}
.sys-top strong{font-size:13.5px;font-weight:600}
.env{margin-left:auto;font-size:11px;color:var(--ink2)}
.sys-state{display:flex;align-items:center;gap:5px;margin:3px 0 8px;font-size:12px;color:var(--ink2)}
.sys-state .mk{width:12px;height:12px}
.sys-state.warning{color:var(--warn)}.sys-state.critical{color:var(--crit)}
dl{margin:0;display:grid;gap:2px}dl div{display:flex;justify-content:space-between;font-size:12px}dt{color:var(--ink2)}dd{margin:0;font-weight:500}
table.t{width:100%;border-collapse:collapse;font-size:12.5px}
table.t th{padding:0 10px 7px 0;text-align:left;font-size:11.5px;font-weight:500;color:var(--ink2);border-bottom:1px solid var(--line2)}
table.t td{padding:8px 10px 8px 0;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
table.t th.num,table.t td.num{text-align:right}
table.t th:last-child,table.t td:last-child{padding-right:0}
table.att td{padding-top:7px;padding-bottom:7px}
table.att td.m{width:22px;padding-right:6px}
table.att .mk{width:14px;height:14px;margin-top:2px}
td.sysid{width:76px;font-weight:600;white-space:nowrap}
.detail{margin-left:8px;color:var(--ink2);font-size:12px}
.warn{color:var(--warn);font-weight:500}.crit{color:var(--crit);font-weight:600}.muted{color:var(--ink2)}
.bud-h{width:180px}
.bud{display:flex;align-items:center;gap:8px}.bud .bar{flex:1;height:4px;border-radius:2px;background:var(--fill);overflow:hidden}
.bud i{display:block;height:100%;background:var(--ink3)}.bud i.warn{background:#d97706}.bud i.crit{background:var(--crit)}
.bud .num{min-width:36px;text-align:right;font-size:12px}
.lead{margin:0 0 10px}
.stats{display:flex;gap:28px;margin:0 0 6px}.stats b{display:block;font-size:20px;font-weight:600;letter-spacing:-.01em}.stats span{font-size:12px;color:var(--ink2)}
.note{margin:8px 0 0;font-size:12px;color:var(--ink2)}
.clear{display:flex;align-items:center;gap:8px;margin:2px 0}.clear .mk{width:15px;height:15px}
footer{margin-top:40px;padding-top:12px;border-top:1px solid var(--line);color:var(--ink2);font-size:11.5px;display:flex;justify-content:space-between;gap:16px}
@media print{.page{max-width:none;padding:0}section,.verdict,.kpis,tr{break-inside:avoid}h2{break-after:avoid}@page{margin:16mm 15mm}}
@media screen and (prefers-color-scheme:dark){:root{--ink:#f1f2f4;--ink2:#a3a8b3;--ink3:#6b7180;--line:#2a2d34;--line2:#3a3e47;--bg:#111216;--fill:#22252b;--warn:#f0a43a;--crit:#ff6b62}.verdict{border-top-color:var(--ink)}}
@media (max-width:640px){.page{padding:28px 20px}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.kpis div:nth-child(odd){border-left:0;padding-left:0}.kpis div:nth-child(n+3){border-top:1px solid var(--line)}}
`;

/** A standalone print-ready HTML report for a digest. */
export function summaryHtml(d) {
  const title = `${d.typeLabel} report`;
  const body = d.sections.map((key) => {
    const s = SECTION[key];
    if (!s) return '';
    return `<section><h2>${esc(s.title)}</h2>${s.body(d)}</section>`;
  }).join('');
  const f = d.fleet;
  const kpi = (n, label, c = '') => `<div${c ? ` class="${c}"` : ''}><b>${n}</b><span>${label}</span></div>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Lookout for i · ${esc(title)}</title><style>${CSS}</style></head><body><main class="page">
<div class="brand">${LOGO}Lookout for i${d.live ? '' : '<span class="tag">Demo data</span>'}</div>
<h1>${esc(title)}</h1>
<div class="meta">${fmtDay(d.period.from, d.tz)} – ${fmtDay(d.period.to, d.tz)} · ${esc(d.audience)} · generated ${esc(fmtDate(d.generatedAt, d.tz))}</div>
<div class="verdict" style="--c:${COLOR[d.verdict.level]}">${MARK[d.verdict.level]}<div><span class="word">${esc(LEVEL[d.verdict.level])}</span><span class="head">${esc(d.verdict.headline)}</span></div></div>
<div class="kpis">${kpi(f.total, f.total === 1 ? 'partition' : 'partitions')}${kpi(f.critical, 'critical', f.critical ? 'crit' : '')}${kpi(f.warning, 'warning', f.warning ? 'warn' : '')}${kpi(f.ok, 'healthy')}${kpi(pct(f.availability, 3), 'availability')}</div>
${body}
<footer><span>Generated by Lookout for i${d.live ? '' : ' from simulated demo data'}. Forecasts are estimates from recent history, not guarantees.</span><span>Print → Save as PDF</span></footer>
</main></body></html>`;
}

/** The per-system summary as CSV, with a small header block. */
export function summaryCsv(d) {
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [];
  lines.push(['Lookout for i report', d.typeLabel].map(q).join(','));
  lines.push(['Generated', new Date(d.generatedAt).toISOString()].map(q).join(','));
  lines.push(['Period', new Date(d.period.from).toISOString(), new Date(d.period.to).toISOString()].map(q).join(','));
  lines.push(['Verdict', d.verdict.level, d.verdict.headline].map(q).join(','));
  lines.push('');
  const head = ['System', 'Env', 'Status', 'CPU avg %', 'CPU peak %', 'ASP now %', 'Days to warn', 'Uptime %', 'Downtime min', 'Backup', 'HA', 'PTF behind'];
  lines.push(head.map(q).join(','));
  for (const r of d.systems) {
    lines.push([r.id, r.env, r.status, r.cpu.avg, r.cpu.peak, r.asp.now, r.asp.daysToWarn ?? '', r.avail.upPct, r.avail.downMin,
      r.bkp ? r.bkp.lastStatus + (r.bkp.missed ? ' (missed)' : '') : 'not measured', r.ha ? (r.ha.enabled ? r.ha.health : 'n/a') : 'not measured', r.maint.ptfBehind ?? 'not measured'].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}
