// Render an executive summary digest (from summary.js) to a self-contained, print-ready HTML
// document and to CSV. The HTML is the "PDF" export: it carries its own styles and is laid out
// for A4/Letter, so the browser's Print → Save as PDF produces a clean one- or two-page report.
// No DOM, no dependencies — the server, the scheduler and the client all share this.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLOR = { ok: '#30a46c', warning: '#e5a000', critical: '#e5484d' };
const WORD = { ok: 'Healthy', warning: 'Needs attention', critical: 'Action required' };
const pct = (v, d = 1) => (v == null ? '—' : `${v.toFixed(d)}%`);
const fmtDate = (t, tz) => new Date(t).toLocaleString('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDay = (t, tz) => new Date(t).toLocaleDateString('en-GB', { timeZone: tz, day: '2-digit', month: 'short' });
const dur = (min) => (min == null ? '—' : min < 60 ? `${Math.round(min)} min` : `${(min / 60).toFixed(1)} h`);

const has = (d, s) => d.sections.includes(s);

function tiles(d) {
  return `<div class="strip">${d.systems.map((r) => `
    <div class="tile" style="--c:${COLOR[r.status]}">
      <div class="tile-top"><span class="dot"></span><strong>${esc(r.id)}</strong><span class="env">${esc(r.env)}</span></div>
      <div class="tile-m"><span>CPU</span><b>${pct(r.cpu.avg)}</b></div>
      <div class="tile-m"><span>ASP</span><b>${pct(r.asp.now, 1)}</b></div>
    </div>`).join('')}</div>`;
}

function attention(d) {
  if (!d.attention.length) return `<p class="clear">✓ Nothing needs attention this period.</p>`;
  return `<ul class="att">${d.attention.map((a) => `
    <li class="${a.sev}"><span class="pill" style="--c:${COLOR[a.sev]}">${a.sev === 'critical' ? 'Critical' : 'Warning'}</span>
      <b>${esc(a.system)}</b> — ${esc(a.what)} <span class="muted">(${esc(a.detail)})</span></li>`).join('')}</ul>`;
}

function capacity(d) {
  const near = d.systems.filter((r) => r.asp.daysToWarn != null && r.asp.daysToWarn <= 90);
  const rows = near.sort((a, b) => a.asp.daysToWarn - b.asp.daysToWarn).map((r) => `
    <tr><td>${esc(r.id)}</td><td class="num">${pct(r.asp.now, 1)}</td>
      <td class="num ${r.asp.daysToWarn <= 14 ? 'hot' : ''}">${r.asp.daysToWarn <= 0 ? 'over now' : `~${r.asp.daysToWarn} days`}</td>
      <td class="num muted">${r.asp.slope >= 0 ? '+' : ''}${r.asp.slope}%/day</td></tr>`).join('');
  const healthy = d.systems.length - near.length;
  return `<table class="grid"><thead><tr><th>System</th><th class="num">ASP now</th><th class="num">To ${80}% warn</th><th class="num">Trend</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="4" class="muted">No partition is trending toward the warning line.</td></tr>`}</tbody></table>
    ${healthy ? `<p class="muted small">${healthy} partition${healthy === 1 ? '' : 's'} with more than 90 days of headroom.</p>` : ''}`;
}

function slo(d) {
  return `<p class="lead">Fleet availability <b>${pct(d.fleet.availability, 3)}</b> against a ${d.systems[0]?.avail.target ?? 99.9}% target.</p>
    <table class="grid"><thead><tr><th>System</th><th class="num">Uptime</th><th class="num">Target</th><th class="num">Downtime</th><th>Error budget</th></tr></thead>
    <tbody>${d.systems.map((r) => { const used = Math.min(100, Math.round(r.avail.budgetUsed * 100)); return `
      <tr><td>${esc(r.id)}</td><td class="num ${r.avail.met ? '' : 'hot'}">${pct(r.avail.upPct, 3)}</td><td class="num muted">${r.avail.target}%</td>
        <td class="num">${r.avail.downMin ? `${r.avail.downMin} min` : '—'}</td>
        <td><div class="bud"><i style="width:${used}%;background:${used >= 100 ? COLOR.critical : used >= 50 ? COLOR.warning : COLOR.ok}"></i></div></td></tr>`; }).join('')}</tbody></table>`;
}

function incidents(d) {
  const i = d.incidents;
  const line = i.source === 'store'
    ? `<b>${i.opened}</b> opened · <b>${i.resolved}</b> resolved · <b>${i.open}</b> still open${i.mttaMin != null ? ` · MTTA ${dur(i.mttaMin)}` : ''}${i.mttrMin != null ? ` · MTTR ${dur(i.mttrMin)}` : ''}`
    : `<b>${i.opened}</b> alert episodes · <b>${i.open}</b> still firing <span class="muted small">(connect the incident store for MTTA/MTTR)</span>`;
  const open = i.openList?.length ? `<ul class="att">${i.openList.map((o) => `<li class="${o.severity === 'critical' ? 'critical' : 'warning'}"><b>${esc(o.system || '')}</b> ${esc(o.title || '')}</li>`).join('')}</ul>` : '';
  return `<p class="lead">${line}</p>${open}`;
}

function trends(d) {
  return `<table class="grid"><thead><tr><th>System</th><th class="num">CPU avg</th><th class="num">CPU peak</th><th class="num">Active jobs</th></tr></thead>
    <tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${pct(r.cpu.avg)}</td><td class="num">${pct(r.cpu.peak)}</td><td class="num">${r.jobs.active}</td></tr>`).join('')}</tbody></table>`;
}

function protection(d) {
  return `<table class="grid"><thead><tr><th>System</th><th>Backup (BRMS)</th><th>Coverage</th><th>HA (MIMIX)</th></tr></thead>
    <tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td>
      <td class="${r.bkp.lastStatus === 'Failed' || r.bkp.missed ? 'hot' : ''}">${r.bkp.lastStatus || '—'}${r.bkp.missed ? ' · missed run' : ''}</td>
      <td class="num">${r.bkp.coverage}/${r.bkp.coverageOf}</td>
      <td class="${r.ha.enabled && r.ha.health === 'Attention' ? 'hot' : 'muted'}">${r.ha.enabled ? r.ha.health : 'Not replicated'}</td></tr>`).join('')}</tbody></table>
    ${d.live ? `<p class="muted small">Backup and HA figures need BRMS and MIMIX integration on a live server.</p>` : ''}`;
}

function changes(d) {
  return `<table class="grid"><thead><tr><th>System</th><th>OS</th><th class="num">PTF groups behind</th><th>Last change</th></tr></thead>
    <tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.maint.os)}</td><td class="num ${r.maint.ptfBehind ? 'hot' : ''}">${r.maint.ptfBehind}</td><td class="muted">${esc(r.maint.lastEvent || '—')}</td></tr>`).join('')}</tbody></table>`;
}

function downtime(d) {
  const any = d.systems.some((r) => r.avail.downMin);
  return any
    ? `<table class="grid"><thead><tr><th>System</th><th class="num">Downtime</th><th class="num">Uptime</th></tr></thead>
       <tbody>${d.systems.filter((r) => r.avail.downMin).map((r) => `<tr><td>${esc(r.id)}</td><td class="num hot">${r.avail.downMin} min</td><td class="num">${pct(r.avail.upPct, 3)}</td></tr>`).join('')}</tbody></table>`
    : `<p class="clear">✓ No recorded downtime this period.</p>`;
}

const SECTION = {
  fleet: { title: 'Fleet status', body: tiles },
  attention: { title: 'Needs attention', body: attention },
  capacity: { title: 'Capacity outlook', body: capacity },
  slo: { title: 'Availability & SLO', body: slo },
  incidents: { title: 'Incidents', body: incidents },
  trends: { title: 'Trends', body: trends },
  protection: { title: 'Protection posture', body: protection },
  changes: { title: 'Changes', body: changes },
  downtime: { title: 'Downtime history', body: downtime },
};

const CSS = `
:root{--ink:#1d1d1f;--ink2:#6e6e73;--line:#e5e5ea;--bg:#fff}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;color:var(--ink);background:#f5f5f7;padding:28px}
.page{max-width:820px;margin:0 auto;background:var(--bg);border:1px solid var(--line);border-radius:14px;overflow:hidden}
header{padding:22px 26px;border-bottom:1px solid var(--line)}
h1{font-size:19px;margin:0 0 3px}.sub{color:var(--ink2);font-size:12.5px}
.badge{display:inline-block;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:#eef;color:#3a3a8a;vertical-align:middle;margin-left:8px}
.verdict{display:flex;align-items:center;gap:12px;padding:16px 26px;font-size:16px;font-weight:600;color:#fff}
.fleetline{padding:12px 26px;border-bottom:1px solid var(--line);color:var(--ink2);font-size:13px}
.fleetline b{color:var(--ink)}
section{padding:16px 26px;border-bottom:1px solid var(--line)}
section:last-child{border-bottom:0}
h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--ink2);margin:0 0 10px}
.strip{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px}
.tile{border:1px solid var(--line);border-left:4px solid var(--c);border-radius:10px;padding:10px 12px}
.tile-top{display:flex;align-items:center;gap:6px;margin-bottom:6px}
.tile-top .env{margin-left:auto;font-size:10px;color:var(--ink2);background:#f2f2f7;padding:1px 6px;border-radius:5px}
.dot{width:9px;height:9px;border-radius:50%;background:var(--c)}
.tile-m{display:flex;justify-content:space-between;font-size:12px;color:var(--ink2)}.tile-m b{color:var(--ink)}
ul.att{list-style:none;margin:0;padding:0}ul.att li{padding:6px 0;border-bottom:1px solid var(--line);font-size:13px}ul.att li:last-child{border:0}
.pill{display:inline-block;font-size:10px;font-weight:700;color:#fff;background:var(--c);padding:1px 7px;border-radius:5px;margin-right:8px}
.clear{color:#30a46c;font-weight:600;margin:4px 0}
.muted{color:var(--ink2)}.small{font-size:12px}.hot{color:#e5484d;font-weight:600}
.lead{margin:0 0 10px}
table.grid{width:100%;border-collapse:collapse;font-size:12.5px}
table.grid th,table.grid td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}
table.grid th{font-size:11px;color:var(--ink2);font-weight:600}
.num{text-align:right;font-variant-numeric:tabular-nums}
.bud{height:7px;background:#f2f2f7;border-radius:4px;overflow:hidden;min-width:80px}.bud i{display:block;height:100%}
footer{padding:14px 26px;color:var(--ink2);font-size:11.5px}
@media print{body{background:#fff;padding:0}.page{border:0;border-radius:0;max-width:none}section,.verdict{break-inside:avoid}@page{margin:14mm}}
@media(prefers-color-scheme:dark){:root{--ink:#f5f5f7;--ink2:#a1a1a6;--line:#38383c;--bg:#1c1c1e}body{background:#000}.tile-top .env,.bud{background:#2c2c2e}.badge{background:#26264a;color:#c7c7ff}}
`;

/** A standalone print-ready HTML report for a digest. */
export function summaryHtml(d) {
  const title = `Eye for i — ${d.typeLabel} report`;
  const body = d.sections.map((key) => {
    const s = SECTION[key];
    if (!s) return '';
    return `<section><h2>${esc(s.title)}</h2>${s.body(d)}</section>`;
  }).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body><div class="page">
<header><h1>${esc(title)}${d.live ? '' : '<span class="badge">Demo data</span>'}</h1>
<div class="sub">${esc(d.audience)} · ${fmtDay(d.period.from, d.tz)} – ${fmtDay(d.period.to, d.tz)} · generated ${esc(fmtDate(d.generatedAt, d.tz))}</div></header>
<div class="verdict" style="background:${COLOR[d.verdict.level]}">${esc(WORD[d.verdict.level])} — ${esc(d.verdict.headline)}</div>
<div class="fleetline"><b>${d.fleet.total}</b> partitions · <b>${d.fleet.critical}</b> critical · <b>${d.fleet.warning}</b> warning · <b>${d.fleet.ok}</b> healthy · availability <b>${pct(d.fleet.availability, 3)}</b></div>
${body}
<footer>Generated by Eye for i${d.live ? '' : ' from simulated demo data'}. An estimate from recent history, not a guarantee. Open in a browser and choose Print → Save as PDF.</footer>
</div></body></html>`;
}

/** The per-system summary as CSV, with a small header block. */
export function summaryCsv(d) {
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [];
  lines.push(['Eye for i report', d.typeLabel].map(q).join(','));
  lines.push(['Generated', new Date(d.generatedAt).toISOString()].map(q).join(','));
  lines.push(['Period', new Date(d.period.from).toISOString(), new Date(d.period.to).toISOString()].map(q).join(','));
  lines.push(['Verdict', d.verdict.level, d.verdict.headline].map(q).join(','));
  lines.push('');
  const head = ['System', 'Env', 'Status', 'CPU avg %', 'CPU peak %', 'ASP now %', 'Days to warn', 'Uptime %', 'Downtime min', 'Backup', 'HA', 'PTF behind'];
  lines.push(head.map(q).join(','));
  for (const r of d.systems) {
    lines.push([r.id, r.env, r.status, r.cpu.avg, r.cpu.peak, r.asp.now, r.asp.daysToWarn ?? '', r.avail.upPct, r.avail.downMin,
      r.bkp.lastStatus + (r.bkp.missed ? ' (missed)' : ''), r.ha.enabled ? r.ha.health : 'n/a', r.maint.ptfBehind].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}
