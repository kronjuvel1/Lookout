// Reports: the executive summary, scheduled reports and the history export.
import { $, $$, THRESHOLDS, ago, badge, esc, glyph, icon, n0, n1, pct, span } from '../../util.js';
import { ALERT_LIMITS } from '../../thresholds.js';
import { lineChart } from '../../charts.js';
import { dateRangePicker } from '../../daterange.js';
import { render } from '../../app.js';
import { labelStacks } from '../chrome.js';
import { empty, envTag, meter, segmented } from '../shared.js';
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
            <div class="field-row"><label for="sm-env" class="label">Systems</label>
              <select id="sm-env" class="popup">${envs.map((e) => `<option value="${e}" ${e === S.summary.env ? 'selected' : ''}>${e === 'all' ? 'All environments' : e}</option>`).join('')}</select></div>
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
        if (t) { S.summary.type = t.dataset.k; remember('summary.type', S.summary.type); $$('#sm-type button').forEach((b) => b.setAttribute('aria-pressed', String(b === t))); loadSummary(true); return; }
        if (e.target.closest('#sm-print')) return downloadSummary('pdf');
        if (e.target.closest('#sm-csv')) return downloadSummary('csv');
      });
      el.addEventListener('change', (e) => { if (e.target.id === 'sm-env') { S.summary.env = e.target.value; remember('summary.env', S.summary.env); loadSummary(true); } });
      loadSummary(true);
    },
    update() {},
  },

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

  reports: {
    title: () => 'Export data',
    subtitle: () => 'Download performance history as an Excel workbook or a CSV file. The workbook has a summary per day, then CPU, Memory and Disk sheets. The CSV has every measure for every interval in one table.',
    mount(el) {
      if (!REPORT.PERIODS.length) {
        el.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
        reportModules().then(() => { S.mounted = null; render(); });
        return;
      }
      const R = S.report;
      const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();
      if (!zones.includes(R.tz)) zones.unshift(R.tz);
      el.innerHTML = `<div class="grid">
        <section class="card s7">
          <div class="card-head"><h2>New report</h2></div>
          <form class="form" id="rp-form">
            <div class="form-row"><span class="label" id="rp-range-l">Dates</span><div class="range-wrap"><button id="rp-range" aria-describedby="rp-range-l"></button></div>
              <p class="hint">Choose a quick range, or pick a first and a last day on the calendar.</p></div>
            <div class="form-row"><label for="rp-interval">Interval</label><div class="field-row">
              <select id="rp-interval" class="popup">${REPORT.INTERVALS.map((i) => `<option value="${i.ms / 60e3}" ${i.ms / 60e3 === R.interval ? 'selected' : ''}>${i.label}</option>`).join('')}</select>
            </div><p class="hint">Each row is one interval: the average of every collection in it, and the highest CPU.</p></div>
            <div class="form-row"><span class="label">Format</span><div>${segmented('rp-format', [['xlsx', 'Excel workbook'], ['csv', 'CSV']], R.format, 'Format')}</div></div>
            <div class="form-row"><label for="rp-tz">Time zone</label><div class="field-row">
              <select id="rp-tz" class="popup" style="max-width:100%">${zones.map((z) => `<option ${z === R.tz ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select>
            </div><p class="hint">Days start at midnight here, and times in the file are local to it.</p></div>
          </form>
          <div class="export-bar"><p class="summary" id="rp-summary">Working out the period…</p>
            <button class="btn primary" id="rp-go" type="button">${icon('download', 16)}<span id="rp-go-label">Export</span></button></div>
          <p class="status-line" id="rp-status" role="status" aria-live="polite"></p>
        </section>
        <section class="card s5"><div class="card-head"><h2>What’s inside</h2></div><ul class="sheets" id="rp-sheets"></ul><div id="rp-source" style="margin-top:16px"></div></section>
        <section class="card s12"><div class="card-head"><h2>Preview</h2><p id="rp-prev-note"></p></div>
          <div class="chart short" id="rp-chart"></div>
          <div class="legend"><span><i style="background:var(--blue)"></i>CPU average</span><span><i style="background:var(--indigo)"></i>CPU peak</span></div>
          <div class="scroll" style="margin-top:16px"><table class="preview-table stack" id="rp-table"></table></div></section>
      </div>`;
      S.charts.report = lineChart($('#rp-chart'), { series: [], yMax: 100, yFmt: (v, tip) => (tip ? pct(v) : `${Math.round(v)}%`), thresholds: [{ v: ALERT_LIMITS.cpuPct, label: `${ALERT_LIMITS.cpuPct}%`, color: 'var(--orange)' }], xFmt: (t) => fmtIn(t, S.report.tz, { month: 'short', day: 'numeric' }), tipTime: (t) => fmtIn(t, S.report.tz, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) });

      // Dates are calendar days in the report's time zone.
      const dayIn = (t) => { const w = REPORT.series.wall(t, R.tz); return REPORT.series.dayKey(w); };
      const resolve = (key) => { const { from, to } = REPORT.series.periodRange(key, { tz: R.tz }); return { from: dayIn(from), to: dayIn(to - 1) }; };
      const start = R.period === 'custom' && R.fromDate && R.toDate ? { preset: 'custom', from: R.fromDate, to: R.toDate } : { preset: R.period === 'custom' ? '7d' : R.period, ...resolve(R.period === 'custom' ? '7d' : R.period) };
      Object.assign(R, { period: start.preset, fromDate: start.from, toDate: start.to });
      const picker = dateRangePicker($('#rp-range'), {
        value: start, today: dayIn(Date.now()), maxDays: REPORT.series.LIMITS.maxDays,
        presets: REPORT.PERIODS.filter((p) => p.key !== 'custom'), resolve,
        onChange: (v) => {
          Object.assign(R, { period: v.preset, fromDate: v.from, toDate: v.to });
          remember('report.period', R.period); remember('report.from', R.fromDate); remember('report.to', R.toDate);
          reportPreview();
        },
      });
      const changed = () => {
        const tzChanged = R.tz !== $('#rp-tz').value;
        R.interval = +$('#rp-interval').value; R.tz = $('#rp-tz').value;
        if (tzChanged) {
          picker.setToday(dayIn(Date.now()));
          if (R.period !== 'custom') { const v = resolve(R.period); Object.assign(R, { fromDate: v.from, toDate: v.to }); picker.set(v); }
        }
        remember('report.interval', R.interval); remember('report.tz', R.tz);
        reportPreview();
      };
      el.addEventListener('change', (e) => { if (e.target.closest('#rp-form')) changed(); });
      el.addEventListener('click', async (e) => {
        const f = e.target.closest('#rp-format [data-k]');
        if (f) { R.format = f.dataset.k; remember('report.format', R.format); $$('#rp-format button').forEach((b) => b.setAttribute('aria-pressed', String(b === f))); reportSummary(); return; }
        if (e.target.closest('#rp-go')) { await reportExport(); return; }
        const c = e.target.closest('[data-copy]');
        if (c) {
          try { await navigator.clipboard.writeText(new URL(c.dataset.copy, location.href).href); c.lastChild.textContent = 'Copied'; } catch { c.lastChild.textContent = 'Copy failed'; }
          setTimeout(() => { c.lastChild.textContent = 'Copy link'; }, 1500);
        }
      });
      reportPreview();
    },
    update() {},
  },
};


// ---------- summary (executive digest) ----------
export let summaryMods = null;
export const summaryModules = () => (summaryMods ??= Promise.all([import('../../report/summary.js'), import('../../report/summary-html.js')]).then(([s, h]) => ({ ...s, ...h })));
export const REP_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'UTC'; } })();
export const sumPct = (v, d = 1) => (v == null ? '—' : `${(+v).toFixed(d)}%`);
export const SEV_WORD = { ok: 'Healthy', warning: 'Needs attention', critical: 'Action required' };

// Build (demo) or fetch (live) the digest for the current report type and environment.
export async function fetchDigest() {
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

export async function loadSummary() {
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
export function renderSummary(d) {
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
  const protection = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>Backup</th><th class="num">Coverage</th><th>HA</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td class="${r.bkp.lastStatus === 'Failed' || r.bkp.missed ? 'bad' : ''}">${r.bkp.lastStatus || '—'}${r.bkp.missed ? ' · missed' : ''}</td><td class="num">${r.bkp.coverage}/${r.bkp.coverageOf}</td><td class="${r.ha.enabled && r.ha.health === 'Attention' ? 'bad' : 'muted'}">${r.ha.enabled ? r.ha.health : 'Not replicated'}</td></tr>`).join('')}</tbody></table></div>${d.live ? '<p class="hint">Backup and HA need BRMS and MIMIX integration on a live server.</p>' : ''}`;
  const changes = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>OS</th><th class="num">PTF behind</th><th>Last change</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.maint.os)}</td><td class="num ${r.maint.ptfBehind ? 'bad' : ''}">${r.maint.ptfBehind}</td><td class="muted">${esc(r.maint.lastEvent || '—')}</td></tr>`).join('')}</tbody></table></div>`;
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
export async function downloadSummary(format) {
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

// ---------- scheduled reports ----------
// Schedules live on the server. The static demo (no server) keeps them in the browser so the
// workflow still works, with a note; a deployed server persists them and generates on cadence.
export const SCHED_LS = 'lookout:schedules';
export const schedLocal = {
  list: () => { try { return JSON.parse(localStorage.getItem(SCHED_LS)) || []; } catch { return []; } },
  save(list) { try { localStorage.setItem(SCHED_LS, JSON.stringify(list)); } catch {} },
};
export let schedServer = null; // null = unknown, true/false after first probe

export async function schedApi(method, body, query) {
  const res = await fetch(`api/schedules${query ? `?${query}` : ''}`, { method, cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `The server answered ${res.status}.`);
  return j;
}

export async function loadSchedules() {
  try {
    const j = await schedApi('GET');
    schedServer = true; S.schedules = j.schedules || []; S.schedReportDir = j.reportDir;
  } catch {
    schedServer = false; S.schedules = schedLocal.list();
  }
  renderSchedules();
}

export const canSchedule = () => !(S.me && S.me.role === 'viewer');

export function renderSchedules() {
  const list = $('#sch-list'); if (!list) return;
  const note = $('#sch-note');
  if (note) note.textContent = schedServer
    ? (S.schedReportDir ? 'The server writes each report to its output directory as it comes due.' : 'The server stamps each run; set an output directory to write the files.')
    : 'Stored in this browser for the demo. A deployed server persists these and generates them on cadence.';
  const rows = (S.schedules || []);
  list.innerHTML = rows.length ? `<ul class="sch">${rows.map((s) => `
    <li class="${s.enabled ? '' : 'off'}">
      <div class="sch-main"><b>${esc(s.name)}</b><span class="sch-tags"><span class="tag">${esc(s.type)}</span><span class="tag">${esc(s.env === 'all' ? 'all systems' : s.env)}</span><span class="tag">${esc(s.format.toUpperCase())}</span>${s.enabled ? '' : '<span class="tag off">paused</span>'}</span>
        <span class="sch-last muted">${s.lastRunAt ? `last run ${ago(s.lastRunAt)} · ${esc(s.lastRunStatus || '')}` : 'not run yet'}${s.recipients?.length ? ` · to ${esc(s.recipients.join(', '))}` : ''}</span></div>
      <div class="sch-actions">${canSchedule() ? `<button class="btn sm" data-run="${esc(s.id)}">${icon('play', 14)}Run now</button><button class="btn sm" data-toggle="${esc(s.id)}">${s.enabled ? 'Pause' : 'Resume'}</button><button class="btn sm danger" data-del="${esc(s.id)}">${icon('critical', 14)}Delete</button>` : ''}</div>
    </li>`).join('')}</ul>` : empty('info', 'No scheduled reports yet', 'Fill in New schedule to send a report daily, weekly or monthly.');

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

export async function persistSchedules(next) {
  if (schedServer) { const j = await schedApi('POST', next); S.schedules = j.schedules; }
  else { const list = schedLocal.list(); const i = list.findIndex((x) => x.id === next.id); if (i >= 0) list[i] = { ...list[i], ...next }; else list.push(next); schedLocal.save(list); S.schedules = list; }
  renderSchedules();
}

export async function saveSchedule() {
  const name = $('#sf-name').value.trim();
  if (!name) return;
  const rec = $('#sf-to').value.split(',').map((x) => x.trim()).filter(Boolean);
  const sched = { id: `sch_${Math.random().toString(36).slice(2, 10)}`, name, type: $('#sf-type').value, env: $('#sf-env').value, format: $('#sf-format').value, recipients: rec, enabled: true, createdAt: Date.now() };
  try { await persistSchedules(sched); } catch (e) { alert(e.message); }
}

export async function onScheduleClick(e) {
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

// ---------- reports ----------
export const REPORT = { PERIODS: [], INTERVALS: [], series: null };
export let reportMods = null;
export async function reportModules() {
  reportMods ??= Promise.all([import('../../report/series.js'), import('../../report/build.js')]).then(([series, build]) => {
    REPORT.PERIODS = series.PERIODS; REPORT.INTERVALS = series.INTERVALS; REPORT.series = series;
    return { ...series, ...build };
  });
  return reportMods;
}
export const fmtIn = (t, tz, o) => { try { return new Date(t).toLocaleString([], { timeZone: tz, ...o }); } catch { return new Date(t).toLocaleString([], o); } };
export const reportQuery = () => { const R = S.report; return { period: R.period, interval: R.interval, tz: R.tz, ...(R.period === 'custom' ? { from: R.fromDate, to: R.toDate } : {}) }; };
export const SOURCE_LABEL = { demo: 'Demo data (simulated)', prometheus: 'Prometheus, which keeps weeks of history', memory: 'Lookout for i’s memory, which holds the last 24 hours' };

export const reportCache = { key: '', data: null, rows: null, days: null, error: null };
export let previewSeq = 0;

/** Load samples for the current settings, then summarize them for the preview. */
export async function reportPreview() {
  const seq = ++previewSeq;
  const m = await reportModules();
  const q = reportQuery(), key = JSON.stringify(q);
  const go = $('#rp-go');
  if (!go) return;
  go.disabled = true;
  $('#rp-status').className = 'status-line';
  $('#rp-status').innerHTML = '<span class="spinner"></span>Reading history…';
  try {
    if (reportCache.key !== key) {
      const data = await S.provider.reportData(q);
      if (seq !== previewSeq) return;
      const rows = m.intervals(data.samples, { from: data.from, to: data.to, stepMs: q.interval * 60e3, tz: q.tz });
      Object.assign(reportCache, { key, data, rows, days: m.byDay(rows, q.tz), error: null });
    }
    $('#rp-status').textContent = '';
  } catch (e) {
    if (seq !== previewSeq) return;
    Object.assign(reportCache, { key, data: null, rows: null, days: null, error: e.message });
    $('#rp-status').className = 'status-line err';
    $('#rp-status').textContent = e.message;
  }
  go.disabled = !reportCache.rows;
  reportSummary();
  renderReportPreview(m);
}

export function reportSummary() {
  const c = reportCache, R = S.report;
  if (!$('#rp-summary')) return;
  $('#rp-go-label').textContent = R.format === 'csv' ? 'Export CSV' : 'Export workbook';
  if (!c.rows) { $('#rp-summary').textContent = ''; $('#rp-sheets').innerHTML = ''; return; }
  const n = c.days.length, rows = c.rows.length;
  $('#rp-summary').innerHTML = `<b>${n} ${n === 1 ? 'day' : 'days'}</b>, ${n0(rows)} rows${R.format === 'xlsx' ? ', 4 sheets' : ''}`;
  const first = c.days[0], last = c.days.at(-1);
  const dname = (d) => fmtIn(d.rows[0].t, R.tz, { weekday: 'short', day: 'numeric', month: 'short' });
  const items = R.format === 'xlsx' ? [
    ['overview', 'var(--blue)', 'Summary', 'Per day: CPU average, Wavg and peak; machine pool share under 10 faults a second and user pool max; disk high utilization average, Wavg and peak'],
    ['calendar', 'var(--gray)', 'CPU, Memory and Disk', `One sheet each, every ${REPORT.INTERVALS.find((i) => i.ms === R.interval * 60e3)?.label || ''} interval by date: CPU total and interactive, machine and user pool faults, disk utilization, each with response time and one chart`],
  ] : [['table', 'var(--green)', 'One CSV table', 'Every interval, with local and UTC times, ready for any tool']];
  $('#rp-sheets').innerHTML = items.map(([ic, c2, t, sub]) => `<li><span class="sheet-ic" style="background:${c2}">${icon(ic, 18)}</span><p>${esc(t)}<small>${esc(sub)}</small></p></li>`).join('');
  const src = c.data.source;
  const short = src === 'memory' && c.data.oldest && c.data.from < c.data.oldest;
  const api = S.provider.kind === 'live' ? `api/report?${new URLSearchParams({ ...reportQuery(), format: R.format })}` : null;
  $('#rp-source').innerHTML = `<ul class="list kv"><li><span>Data source</span><span>${esc(SOURCE_LABEL[src] || src)}</span></li>
    <li><span>Covered</span><span>${n0(c.rows.filter((r) => r.n).length)} of ${n0(rows)} intervals</span></li></ul>
    ${short ? `<p class="note" style="margin-top:8px">${glyph('warning', 14)} Lookout for i only keeps the last 24 hours. Set PROMETHEUS_URL for longer periods; until then, older intervals stay empty.</p>` : ''}
    ${api ? `<p class="note" style="margin-top:10px">Automate it: the same file is at <span class="mono">GET /${esc(api.split('?')[0])}</span>. <button class="copy" type="button" data-copy="${esc(api)}">${icon('copy', 14)}<span>Copy link</span></button></p>` : ''}`;
}

export function renderReportPreview(m) {
  const c = reportCache, tz = S.report.tz;
  if (!$('#rp-table')) return;
  if (!c.rows) { $('#rp-table').innerHTML = ''; S.charts.report?.update({ series: [] }); $('#rp-prev-note').textContent = ''; return; }
  const have = c.rows.filter((r) => r.cpu != null);
  S.charts.report.update({ from: c.rows[0].t, to: c.rows.at(-1).t, series: [
    { name: 'CPU average', color: 'var(--blue)', values: have.map((r) => ({ t: r.t, v: r.cpu })), fill: true },
    { name: 'CPU peak', color: 'var(--indigo)', values: have.map((r) => ({ t: r.t, v: r.cpuPeak })), width: 1.25, faint: true },
  ] });
  $('#rp-prev-note').textContent = `${fmtIn(c.rows[0].t, tz, { dateStyle: 'medium' })} to ${fmtIn(c.rows.at(-1).t, tz, { dateStyle: 'medium' })}`;
  const cls = (v, w, k) => (v == null ? '' : v >= k ? 'crit' : v >= w ? 'warn' : '');
  const f = (v, d = 1) => (v == null ? '—' : d ? n1(v) : n0(v));
  $('#rp-table').innerHTML = `<thead><tr><th>Day</th><th class="num">CPU avg</th><th class="num">CPU peak</th><th class="num hide-sm">Peak at</th><th class="num">ASP avg</th><th class="num hide-sm">Active jobs</th><th class="num">MSGW</th><th class="num">Replies</th><th class="num hide-sm">Coverage</th></tr></thead><tbody>
    ${c.days.map((d) => { const x = m.summarize(d.rows); return `<tr><td>${esc(fmtIn(d.rows[0].t, tz, { weekday: 'short', day: 'numeric', month: 'short' }))}</td>
      <td class="num ${cls(x.cpu, ALERT_LIMITS.cpuPct, 101)}">${f(x.cpu)}%</td><td class="num ${cls(x.cpuPeak, ALERT_LIMITS.cpuPct, 101)}">${f(x.cpuPeak)}%</td>
      <td class="num hide-sm">${x.cpuPeakAt ? esc(fmtIn(x.cpuPeakAt, tz, { hour: 'numeric', minute: '2-digit' })) : '—'}</td>
      <td class="num ${cls(x.asp, THRESHOLDS.asp[0], THRESHOLDS.asp[1])}">${x.asp == null ? '—' : `${x.asp.toFixed(2)}%`}</td><td class="num hide-sm">${f(x.active, 0)}</td>
      <td class="num ${x.msgw ? 'warn' : ''}">${f(x.msgw, 0)}</td><td class="num ${x.replies ? 'crit' : ''}">${f(x.replies, 0)}</td>
      <td class="num hide-sm">${Math.round((x.covered / x.intervals) * 100)}%</td></tr>`; }).join('')}</tbody>`;
  labelStacks();
}

export async function reportExport() {
  const c = reportCache, R = S.report, go = $('#rp-go'), status = $('#rp-status');
  if (!c.rows) return;
  go.disabled = true;
  status.className = 'status-line';
  status.innerHTML = `<span class="spinner"></span>Building the ${R.format === 'csv' ? 'CSV file' : 'workbook'}…`;
  try {
    const m = await reportModules();
    const d = c.data;
    const out = await m.makeReport({ samples: d.samples, from: d.from, to: d.to, stepMs: R.interval * 60e3, tz: R.tz, format: R.format, system: d.system || S.data?.system, source: d.source, version: S.data?.health?.version });
    const url = URL.createObjectURL(new Blob([out.bytes], { type: out.type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: out.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10e3);
    status.className = 'status-line ok';
    status.innerHTML = `${glyph('ok', 16)}<span>Saved <span class="mono">${esc(out.name)}</span>, ${esc(out.bytes.length > 1048576 ? `${(out.bytes.length / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(out.bytes.length / 1024))} KB`)}.</span>`;
  } catch (e) {
    status.className = 'status-line err';
    status.textContent = `Could not build the file: ${e.message}`;
  } finally { go.disabled = false; }
}
