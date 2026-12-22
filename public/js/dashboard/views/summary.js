// Reports › Summary: the executive digest, shown in the app and downloaded as CSV or a print-ready page.
import { $, $$, esc, glyph, icon } from '../../util.js';
import { envTag, meter, segmented } from '../shared.js';
import { S, remember } from '../state.js';

export const views = {
  summary: {
    title: () => 'Summary',
    subtitle: () => 'An executive report you can read at a glance: a verdict, a traffic light per partition, and what needs attention — with capacity, availability and incidents below.',
    mount(el) {
      const types = [['daily', 'Daily health'], ['weekly', 'Weekly infrastructure'], ['monthly', 'Monthly availability']];
      const envs = ['all', 'PROD', 'UAT', 'DEV', 'DR'];
      el.innerHTML = `<div class="grid">
        <section class="card s12 rep-controls">
          <div class="rep-pick">
            <div class="form-row"><span class="label">Report</span>${segmented('sm-type', types, S.summary.type, 'Report type')}</div>
            ${S.provider?.kind === 'live' ? '' /* a server watches one IBM i */ : `<div class="field-row"><label for="sm-env" class="label">Systems</label>
              <select id="sm-env" class="popup">${envs.map((e) => `<option value="${e}" ${e === S.summary.env ? 'selected' : ''}>${e === 'all' ? 'All environments' : e}</option>`).join('')}</select></div>`}
          </div>
          <div class="rep-actions">
            <button class="btn" id="sm-print" type="button" aria-label="Open / print (PDF), opens in a new window" title="Opens in a new window">${icon('report', 16)}Open / print (PDF)${icon('external', 14)}</button>
            <button class="btn" id="sm-csv" type="button">${icon('download', 16)}CSV</button>
          </div>
        </section>
        <section class="card s12" id="sm-body"><div class="empty"><span class="spinner"></span></div></section>
      </div>`;
      el.addEventListener('click', async (e) => {
        const t = e.target.closest('#sm-type [data-k]');
        if (t) { S.summary.type = t.dataset.k; remember('summary.type', S.summary.type); $$('#sm-type button').forEach((b) => b.setAttribute('aria-pressed', String(b === t))); loadSummary(); return; }
        if (e.target.closest('#sm-print')) return downloadSummary('pdf');
        if (e.target.closest('#sm-csv')) return downloadSummary('csv');
      });
      el.addEventListener('change', (e) => { if (e.target.id === 'sm-env') { S.summary.env = e.target.value; remember('summary.env', S.summary.env); loadSummary(); } });
      loadSummary();
    },
    update() {},
  },
};

// ---------- summary (executive digest) ----------
let summaryMods = null;
const summaryModules = () => (summaryMods ??= Promise.all([import('../../report/summary.js'), import('../../report/summary-html.js')]).then(([s, h]) => ({ ...s, ...h })));
const REP_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'UTC'; } })();
const sumPct = (v, d = 1) => (v == null ? '—' : `${(+v).toFixed(d)}%`);
const SEV_WORD = { ok: 'Healthy', warning: 'Needs attention', critical: 'Action required' };

// Build (demo) or fetch (live) the digest for the current report type and environment.
async function fetchDigest() {
  const { type, env } = S.summary;
  if (S.provider?.kind === 'live') {
    const q = new URLSearchParams({ type, env, tz: REP_TZ, format: 'json' });
    const res = await fetch(`api/report/summary?${q}`, { cache: 'no-store', headers: { accept: 'application/json' } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`);
    return body;
  }
  const { buildSummary } = await summaryModules();
  const systems = (S.provider?.systems || []).filter((s) => env === 'all' || s.env === env);
  return buildSummary({ type, systems: systems.length ? systems : undefined, now: Date.now(), tz: REP_TZ, live: false });
}

async function loadSummary() {
  const body = $('#sm-body');
  if (!body) return;
  body.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
  try {
    const d = await fetchDigest();
    S.summary.data = d;
    body.innerHTML = renderSummary(d);
  } catch (e) {
    body.innerHTML = `<div class="empty"><p>${esc(e.message || 'Could not build the report.')}</p></div>`;
  }
}

// The in-app digest, using the dashboard's own styles (the download/print path uses the
// standalone summaryHtml instead).
function renderSummary(d) {
  const tiles = d.systems.map((r) => `<div class="rep-tile ${r.status}">
    <div class="rep-tile-top"><span class="dot ${r.status}"></span><strong>${esc(r.id)}</strong>${envTag(r.env)}</div>
    <div class="rep-kv"><span>CPU</span><b>${sumPct(r.cpu.avg)}</b></div><div class="rep-kv"><span>ASP</span><b>${sumPct(r.asp.now)}</b></div></div>`).join('');
  const att = d.attention.length
    ? `<ul class="rep-att">${d.attention.map((a) => `<li><span class="badge ${a.sev}">${glyph(a.sev, 14)}<span>${a.sev === 'critical' ? 'Critical' : 'Warning'}</span></span><div><b>${esc(a.system)}</b> — ${esc(a.what)} <span class="muted">${esc(a.detail)}</span></div></li>`).join('')}</ul>`
    : `<p class="rep-clear">${glyph('ok', 16)} Nothing needs attention this period.</p>`;
  const sec = (key, title, inner) => (d.sections.includes(key) ? `<section class="card s12 rep-sec"><div class="card-head"><h2>${title}</h2></div>${inner}</section>` : '');

  const near = d.systems.filter((r) => r.asp.daysToWarn != null && r.asp.daysToWarn <= 90).sort((a, b) => a.asp.daysToWarn - b.asp.daysToWarn);
  const headroom = d.systems.length - near.length;
  const capacity = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">ASP now</th><th class="num">To warning</th><th class="num">Trend</th></tr></thead><tbody>${
    near.length ? near.map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${sumPct(r.asp.now)}</td><td class="num ${r.asp.daysToWarn <= 14 ? 'bad' : ''}">${r.asp.daysToWarn <= 0 ? 'over now' : `~${r.asp.daysToWarn} days`}</td><td class="num muted">${r.asp.slope >= 0 ? '+' : ''}${r.asp.slope}%/day</td></tr>`).join('')
      : '<tr><td colspan="4" class="muted">No partition is trending toward the warning line.</td></tr>'}</tbody></table></div>${headroom ? `<p class="hint">${headroom} partition${headroom === 1 ? '' : 's'} with more than 90 days of headroom.</p>` : ''}`;

  const slo = `<p class="rep-lead">Fleet availability <b>${sumPct(d.fleet.availability, 3)}</b> against a ${d.systems[0]?.avail.target ?? 99.9}% target.</p><div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">Uptime</th><th class="num">Downtime</th><th>Error budget</th></tr></thead><tbody>${d.systems.map((r) => { const used = r.avail.upPct == null ? 0 : Math.min(100, Math.round(r.avail.budgetUsed * 100)); return `<tr><td>${esc(r.id)}</td><td class="num ${r.avail.met ? '' : 'bad'}">${sumPct(r.avail.upPct, 3)}</td><td class="num">${r.avail.downMin ? `${r.avail.downMin} min` : '—'}</td><td><div class="bar-cell">${meter(used, used >= 100 ? 'critical' : used >= 50 ? 'warning' : 'ok-green')}<span class="num">${r.avail.upPct == null ? '—' : `${used}%`}</span></div></td></tr>`; }).join('')}</tbody></table></div>`;

  const i = d.incidents;
  const incLine = i.source === 'store'
    ? `<b>${i.opened}</b> opened · <b>${i.resolved}</b> resolved · <b>${i.open}</b> still open${i.mttaMin != null ? ` · MTTA ${Math.round(i.mttaMin)} min` : ''}${i.mttrMin != null ? ` · MTTR ${Math.round(i.mttrMin)} min` : ''}`
    : `<b>${i.opened}</b> alert episodes · <b>${i.open}</b> still firing`;
  const incidents = `<p class="rep-lead">${incLine}</p>${i.openList?.length ? `<ul class="rep-att">${i.openList.map((o) => `<li><span class="badge ${o.severity === 'critical' ? 'critical' : 'warning'}">${glyph(o.severity === 'critical' ? 'critical' : 'warning', 14)}<span>${esc(o.system || '')}</span></span><div>${esc(o.title || '')}</div></li>`).join('')}</ul>` : ''}`;

  const trends = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">CPU avg</th><th class="num">CPU peak</th><th class="num">Active jobs</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${sumPct(r.cpu.avg)}</td><td class="num">${sumPct(r.cpu.peak)}</td><td class="num">${r.jobs.active}</td></tr>`).join('')}</tbody></table></div>`;
  const protection = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>Backup</th><th class="num">Coverage</th><th>HA</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td>${r.bkp ? `<td class="${r.bkp.lastStatus === 'Failed' || r.bkp.missed ? 'bad' : ''}">${r.bkp.lastStatus || '—'}${r.bkp.missed ? ' · missed' : ''}</td><td class="num">${r.bkp.coverage}/${r.bkp.coverageOf}</td>` : '<td class="muted">Not measured</td><td class="num muted">—</td>'}${r.ha ? `<td class="${r.ha.enabled && r.ha.health === 'Attention' ? 'bad' : 'muted'}">${r.ha.enabled ? r.ha.health : 'Not replicated'}</td>` : '<td class="muted">Not measured</td>'}</tr>`).join('')}</tbody></table></div>${d.live ? '<p class="hint">Lookout for i does not read BRMS or MIMIX yet, so backups and HA are not measured.</p>' : ''}`;
  const changes = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>OS</th><th class="num">PTF behind</th><th>Last change</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.maint.os)}</td><td class="num ${r.maint.ptfBehind ? 'bad' : r.maint.ptfBehind == null ? 'muted' : ''}">${r.maint.ptfBehind ?? 'Not measured'}</td><td class="muted">${esc(r.maint.lastEvent || '—')}</td></tr>`).join('')}</tbody></table></div>`;
  const anyDown = d.systems.some((r) => r.avail.downMin);
  const downtime = anyDown ? `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">Downtime</th><th class="num">Uptime</th></tr></thead><tbody>${d.systems.filter((r) => r.avail.downMin).map((r) => `<tr><td>${esc(r.id)}</td><td class="num bad">${r.avail.downMin} min</td><td class="num">${sumPct(r.avail.upPct, 3)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="rep-clear">${glyph('ok', 16)} No recorded downtime this period.</p>`;

  return `<div class="rep-verdict ${d.verdict.level}">${glyph(d.verdict.level, 20)}<div><b>${esc(SEV_WORD[d.verdict.level])}</b><span>${esc(d.verdict.headline)}</span></div>
      <span class="rep-meta">${esc(d.typeLabel)} · ${esc(d.audience)}${d.live ? '' : ' · demo data'}</span></div>
    <div class="rep-fleetline"><b>${d.fleet.total}</b> partitions · <b>${d.fleet.critical}</b> critical · <b>${d.fleet.warning}</b> warning · <b>${d.fleet.ok}</b> healthy · availability <b>${sumPct(d.fleet.availability, 3)}</b></div>
    <div class="grid" style="margin-top:4px">
      ${sec('fleet', 'Fleet status', `<div class="rep-strip">${tiles}</div>`)}
      ${sec('attention', 'Needs attention', att)}
      ${sec('capacity', 'Capacity outlook', capacity)}
      ${sec('slo', 'Availability &amp; SLO', slo)}
      ${sec('incidents', 'Incidents', incidents)}
      ${sec('trends', 'Trends', trends)}
      ${sec('protection', 'Protection posture', protection)}
      ${sec('changes', 'Changes', changes)}
      ${sec('downtime', 'Downtime history', downtime)}
    </div>`;
}

// Download or open the current report. PDF is a print-ready HTML document (Print → Save as PDF).
async function downloadSummary(format) {
  // Open the window first, while the click still counts as the user's, so pop-up blockers allow it.
  // Width and height make browsers open a separate window rather than a tab.
  const w = format === 'pdf' ? window.open('', 'lookout-for-i-report', `popup,width=${Math.min(980, screen.availWidth)},height=${Math.round(screen.availHeight * 0.9)}`) : null;
  if (w) { w.document.title = 'Lookout for i report'; w.document.body.textContent = 'Preparing the report…'; }
  const d = S.summary.data || (await fetchDigest());
  const { summaryHtml, summaryCsv } = await summaryModules();
  if (format === 'pdf') {
    if (!w) { alert('Allow pop-ups for this site to open the report in a new window.'); return; }
    w.document.open(); w.document.write(summaryHtml(d)); w.document.close(); w.focus();
    return;
  }
  const blob = new Blob([summaryCsv(d)], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `lookout-for-i-${d.type}-report.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
