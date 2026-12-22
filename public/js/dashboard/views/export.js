// Reports › Export data: the history export as an Excel workbook or CSV, with a preview.
import { $, $$, THRESHOLDS, esc, glyph, icon, n0, n1, pct } from '../../util.js';
import { ALERT_LIMITS } from '../../thresholds.js';
import { lineChart } from '../../charts.js';
import { dateRangePicker } from '../../daterange.js';
import { render } from '../../app.js';
import { labelStacks } from '../chrome.js';
import { segmented } from '../shared.js';
import { S, remember } from '../state.js';

export const views = {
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

// ---------- reports ----------
const REPORT = { PERIODS: [], INTERVALS: [], series: null };
let reportMods = null;
export async function reportModules() {
  reportMods ??= Promise.all([import('../../report/series.js'), import('../../report/build.js')]).then(([series, build]) => {
    REPORT.PERIODS = series.PERIODS; REPORT.INTERVALS = series.INTERVALS; REPORT.series = series;
    return { ...series, ...build };
  });
  return reportMods;
}
const fmtIn = (t, tz, o) => { try { return new Date(t).toLocaleString([], { timeZone: tz, ...o }); } catch { return new Date(t).toLocaleString([], o); } };
const reportQuery = () => { const R = S.report; return { period: R.period, interval: R.interval, tz: R.tz, ...(R.period === 'custom' ? { from: R.fromDate, to: R.toDate } : {}) }; };
const SOURCE_LABEL = { demo: 'Demo data (simulated)', prometheus: 'Prometheus, which keeps weeks of history', memory: 'Lookout for i’s memory, which holds the last 24 hours' };

const reportCache = { key: '', data: null, rows: null, days: null, error: null };
let previewSeq = 0;

/** Load samples for the current settings, then summarize them for the preview. */
async function reportPreview() {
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

function reportSummary() {
  const c = reportCache, R = S.report;
  if (!$('#rp-summary')) return;
  $('#rp-go-label').textContent = R.format === 'csv' ? 'Export CSV' : 'Export workbook';
  if (!c.rows) { $('#rp-summary').textContent = ''; $('#rp-sheets').innerHTML = ''; return; }
  const n = c.days.length, rows = c.rows.length;
  $('#rp-summary').innerHTML = `<b>${n} ${n === 1 ? 'day' : 'days'}</b>, ${n0(rows)} rows${R.format === 'xlsx' ? ', 4 sheets' : ''}`;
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

function renderReportPreview(m) {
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

async function reportExport() {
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
