// Lookout for i performance reports: an Excel workbook (Summary, CPU, Memory, Disk)
// or a CSV file, from interval rows made by series.js.
import { Workbook, rangeRef, sheetRef, cellRef, colName } from './xlsx.js';
import { METRICS, INTERVALS, byDay, wall, excelSerial, intervals } from './series.js';
import { ALERT_LIMITS } from '../thresholds.js';

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MOL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const dayName = (w) => `${WD[w.wd]} ${pad(w.d)} ${MO[w.mo - 1]}`;
const dayLong = (w) => `${WDL[w.wd]}, ${w.d} ${MOL[w.mo - 1]} ${w.y}`;
const dayShort = (w) => `${WD[w.wd]} ${w.d} ${MO[w.mo - 1]} ${w.y}`;
const hhmm = (w) => `${pad(w.h)}:${pad(w.mi)}`;
export const intervalLabel = (ms) => INTERVALS.find((i) => i.ms === ms)?.label || (ms % (3600e3) === 0 ? `${ms / 3600e3} hours` : `${Math.round(ms / 60e3)} minutes`);

// The dashboard's palette: near-black ink, cool grays, hairlines, and the brand blue for links and the main measure.
const COLORS = { ink: '16181D', ink2: '5B6170', ink3: '8A8F9A', line: 'E6E8EC', line2: 'CFD3DA', zebra: 'F7F8FA', blue: '3A55E0' };
const SOURCE_TEXT = {
  demo: 'Demo data, simulated by Lookout for i',
  prometheus: 'Prometheus (the history Lookout for i exports on /metrics)',
  memory: 'Lookout for i’s own in-memory history (last 24 hours)',
};

const avg = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const max = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(x)); return v.length ? Math.max(...v) : null; };
const sum = (xs) => xs.reduce((a, b) => a + (b || 0), 0);
const round = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const numFmt = (digits) => (digits === 0 ? '#,##0' : `0.${'0'.repeat(digits)}`);

function defineStyles(wb) {
  const s = wb.styles;
  const cell = { font: { sz: 10 }, align: { v: 'center' } };
  s.define('title', { font: { b: true, sz: 20, color: COLORS.ink } })
    .define('subtitle', { font: { sz: 11, color: COLORS.ink2 } })
    .define('section', { font: { b: true, sz: 12, color: COLORS.ink } })
    .define('key', { font: { sz: 10, color: COLORS.ink2 } })
    .define('value', { font: { sz: 10, color: COLORS.ink } })
    .define('note', { font: { sz: 9, i: true, color: COLORS.ink2 } })
    .define('th', { font: { b: true, sz: 9, color: COLORS.ink2 }, align: { h: 'right', v: 'bottom', wrap: true }, border: { b: COLORS.line2 } })
    .define('thL', { font: { b: true, sz: 9, color: COLORS.ink2 }, align: { h: 'left', v: 'bottom', wrap: true, indent: 1 }, border: { b: COLORS.line2 } })
    .define('link', { font: { sz: 10, color: COLORS.blue }, align: { v: 'center', indent: 1 } })
    .define('text', { ...cell, align: { v: 'center', indent: 1 } })
    .define('textZ', { ...cell, fill: COLORS.zebra, align: { v: 'center', indent: 1 } });
  for (const z of ['', 'Z']) {
    const fill = z ? COLORS.zebra : undefined;
    s.define(`time${z}`, { ...cell, fill, numFmt: 'hh:mm', align: { h: 'center', v: 'center' } })
      .define(`datetime${z}`, { ...cell, fill, numFmt: 'yyyy-mm-dd hh:mm', align: { h: 'left', v: 'center', indent: 1 } })
      .define(`linkZ${z}`, { font: { sz: 10, color: COLORS.blue }, fill, align: { v: 'center', indent: 1 } });
    for (const d of [0, 1, 2]) s.define(`n${d}${z}`, { ...cell, fill, numFmt: numFmt(d) });
  }
  s.define('timeL', { ...cell, numFmt: 'hh:mm', align: { h: 'left', v: 'center', indent: 1 }, border: { b: COLORS.line } });
  s.define('footL', { font: { b: true, sz: 10 }, border: { t: COLORS.ink3 }, align: { v: 'center', indent: 1 } })
    .define('footTime', { font: { b: true, sz: 10 }, border: { t: COLORS.ink3 }, numFmt: 'hh:mm', align: { h: 'center', v: 'center' } });
  for (const d of [0, 1, 2]) s.define(`foot${d}`, { font: { b: true, sz: 10 }, border: { t: COLORS.ink3 }, numFmt: numFmt(d) });
  s.define('pct1', { ...cell, numFmt: '0.0%' }).define('footPct', { font: { b: true, sz: 10 }, border: { t: COLORS.ink3 }, numFmt: '0.0%' })
    .define('n3', { ...cell, numFmt: '0.000' })
    .define('dateTop', { font: { b: true, sz: 10, color: COLORS.ink }, numFmt: 'ddd d mmm yyyy', align: { h: 'left', v: 'top', indent: 1 }, border: { t: COLORS.line2 } })
    .define('timeTop', { ...cell, numFmt: 'hh:mm', align: { h: 'left', v: 'center', indent: 1 }, border: { t: COLORS.line2 } });
  for (const d of [1, 2, 3]) s.define(`n${d}Top`, { ...cell, numFmt: numFmt(d), border: { t: COLORS.line2 } });
}

const WARN = { fill: 'FDF1E2', color: 'B25F00' };
const CRIT = { fill: 'FDE8E7', color: 'C62828' };

const tickSkip = (n, labels = 8) => Math.max(1, Math.round(n / labels));
const yRange = (values, pad = 0.5) => {
  const v = values.filter((x) => x != null);
  if (!v.length) return {};
  return { min: Math.max(0, Math.floor(Math.min(...v) - pad)), max: Math.min(100, Math.ceil(Math.max(...v) + pad)) };
};

/**
 * Build the workbook in the shape of the classic IBM i performance report:
 *   Summary  CPU utilization per day (average, weighted average, peak), memory per day (share of intervals
 *            with the machine pool under 10 faults a second, the user pools' highest fault rate), and disk
 *            high utilization per day (average, weighted average, peak). Every number is a formula.
 *   CPU      Date, Time, Total, Interactive, Response time, and one chart.
 *   Memory   Date, Time, Machine pool, User pools (faults a second), Response time, and one chart.
 *   Disk     Date, Time, Disk utilization (the busiest unit), Response time, and one chart.
 * The weighted average is SUMPRODUCT(x, x) / SUM(x): each interval weighted by its own value, so busy
 * intervals count for more, as in the classic report. The CSV export carries every measure.
 * opts: { rows (from series.intervals), stepMs, tz, from, to, system: { name, model, release, cpus },
 *         source: 'demo' | 'prometheus' | 'memory', version, generatedAt }
 */
export function buildWorkbook(opts) {
  const { rows, tz, system = {}, version = '', generatedAt = Date.now() } = opts;
  const days = byDay(rows, tz);
  const first = days[0].w, last = days.at(-1).w;
  const wb = new Workbook({
    title: `${system.name || 'IBM i'} performance report, ${dayShort(first)} to ${dayShort(last)}`,
    subject: 'IBM i performance', creator: `Lookout for i${version ? ` ${version}` : ''}`, created: new Date(generatedAt),
  });
  defineStyles(wb);
  const summary = wb.addSheet('Summary', { tab: '3F5EF5', gridLines: false });
  const o = { ...opts, days, first, last };
  const data = Object.fromEntries(SHEETS.map((sh) => [sh.name, dataSheet(wb, sh, o)]));
  fillSummary(summary, data, o);
  return wb;
}

// The data sheets: each column is a measure from series.js. warn: the amber threshold.
const RSP = { key: 'rsp', head: 'Response time (sec)', digits: 2, axis: 2 };
const SHEETS = [
  { name: 'CPU', title: 'CPU utilization', cols: [
    { key: 'cpu', head: 'Total (%)', digits: 1, warn: ALERT_LIMITS.cpuPct },
    { key: 'cpuInt', head: 'Interactive (%)', digits: 1 }, RSP],
    chart: { type: 'area', title: 'CPU utilization and response time', colors: ['3F5EF5', '9AA9F7'], y: { min: 0, max: 100, majorUnit: 25, numFmt: '0"%"' } } },
  { name: 'Memory', title: 'Memory: page faults per second', cols: [
    { key: 'mchFaults', head: 'Machine pool (faults/sec)', digits: 1, warn: 10 },
    { key: 'userFaults', head: 'User pools (faults/sec)', digits: 1 }, RSP],
    chart: { type: 'line', title: 'Page faults per second and response time', colors: ['3F5EF5', '8A8F9A'], y: { min: 0, numFmt: '0' } } },
  { name: 'Disk', title: 'Disk utilization (busiest unit)', cols: [
    { key: 'diskHigh', head: 'Disk utilization (%)', digits: 1, warn: ALERT_LIMITS.diskBusyPct }, RSP],
    chart: { type: 'area', title: 'Disk utilization and response time', colors: ['3F5EF5'], y: { min: 0, max: 100, majorUnit: 25, numFmt: '0"%"' } } },
];
const HEAD_ROW = 4, FIRST = 5;
const tickSkipFor = (n) => Math.max(1, Math.round(n / 8));

function dataSheet(wb, sh, o) {
  const { days, stepMs, tz, system = {} } = o;
  const ws = wb.addSheet(sh.name, { tab: COLORS.ink3, gridLines: false, freeze: { row: FIRST, col: 3 } });
  ws.set(1, 1, sh.title, 'title').height(1, 28);
  ws.set(2, 1, `${system.name || 'IBM i'}  ·  ${dayShort(o.first)} to ${dayShort(o.last)}  ·  ${intervalLabel(stepMs)} intervals  ·  ${tz}`, 'subtitle');
  ws.height(HEAD_ROW, 30);
  ws.set(HEAD_ROW, 1, 'Date', 'thL').set(HEAD_ROW, 2, 'Time', 'thL');
  sh.cols.forEach((c, i) => ws.set(HEAD_ROW, i + 3, c.head, 'th'));
  ws.width(1, 17).width(2, 8);
  sh.cols.forEach((_, i) => ws.width(i + 3, 13));
  ws.width(sh.cols.length + 3, 3);

  // One block of rows per day; the date sits once, at the top of its block.
  let row = FIRST;
  const spans = days.map((d) => {
    const top = row;
    d.rows.forEach((r, i) => {
      const t = i === 0 ? 'Top' : '';
      if (i === 0) ws.set(row, 1, excelSerial({ ...r.w, h: 0, mi: 0, s: 0 }), 'dateTop');
      ws.set(row, 2, excelSerial(r.w), i === 0 ? 'timeTop' : 'timeL');
      sh.cols.forEach((c, k) => ws.set(row, k + 3, r[c.key], `n${c.digits}${t}`));
      row++;
    });
    if (row - 1 > top) ws.merge(top, 1, row - 1, 1);
    return { day: d, first: top, last: row - 1 };
  });
  const last = row - 1;
  sh.cols.forEach((c, k) => { if (c.warn) ws.highlight(FIRST, k + 3, last, k + 3, { op: 'greaterThanOrEqual', values: [String(c.warn)], style: WARN }); });

  // One chart beside the table for the whole period; response time on the right-hand axis.
  const all = days.flatMap((d) => d.rows);
  const multi = days.length > 1;
  const cat = { ref: rangeRef(sh.name, FIRST, 2, last, 2), values: all.map((r) => excelSerial(r.w)), numFmt: multi ? 'd mmm hh:mm' : 'hh:mm' };
  const series = sh.cols.map((c, k) => ({
    name: c.head, nameRef: `${sheetRef(sh.name)}!${cellRef(HEAD_ROW, k + 3, true)}`, ref: rangeRef(sh.name, FIRST, k + 3, last, k + 3),
    values: all.map((r) => r[c.key]), numFmt: numFmt(c.digits), axis: c.axis,
    color: c.axis === 2 ? '000000' : sh.chart.colors[k], width: c.axis === 2 ? 1.25 : 1.75, fillAlpha: k === 0 ? 0.35 : 0.5,
  }));
  const rspTop = Math.max(0.5, ...all.map((r) => r.rsp ?? 0));
  const y = { ...sh.chart.y };
  if (y.max == null) {
    const top = Math.max(1, ...all.flatMap((r) => sh.cols.filter((c) => !c.axis).map((c) => r[c.key] ?? 0)));
    const unit = top <= 20 ? 5 : top <= 100 ? 25 : top <= 500 ? 100 : 250;
    Object.assign(y, { max: Math.ceil(top / unit) * unit, majorUnit: unit });
  }
  ws.chart({ type: sh.chart.type, title: sh.chart.title, at: [sh.cols.length + 4, HEAD_ROW], size: [11, 22], categories: cat,
    x: { skip: tickSkipFor(all.length) }, series, y,
    y2: { min: 0, max: Math.ceil(rspTop * 4) / 4, numFmt: '0.00" s"' } });
  return { name: sh.name, cols: sh.cols, spans };
}

// ---------- summary ----------
function fillSummary(ws, data, o) {
  const { system = {}, stepMs, tz, source, days } = o;
  ws.set(1, 1, 'Performance report', 'title').height(1, 28);
  ws.set(2, 1, `${system.name || 'IBM i'}  ·  ${dayShort(o.first)} to ${dayShort(o.last)}  ·  ${intervalLabel(stepMs)} intervals  ·  ${tz}${source === 'demo' ? '  ·  demo data' : ''}`, 'subtitle');
  ws.width(1, 16).width(2, 12).width(3, 12).width(4, 12).width(5, 3);
  const nd = days.length;
  const colOf = (sheet, key) => colName(data[sheet].cols.findIndex((c) => c.key === key) + 3);
  const rangeOf = (sheet, key, i) => { const sp = data[sheet].spans[i], c = colOf(sheet, key); return `${sheetRef(sheet)}!$${c}$${sp.first}:$${c}$${sp.last}`; };
  const vals = (i, key) => days[i].rows.map((r) => r[key]).filter((v) => v != null);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const wavg = (xs) => { const s = xs.reduce((a, b) => a + b, 0); return s ? xs.reduce((a, b) => a + b * b, 0) / s : null; };
  const peak = (xs) => (xs.length ? Math.max(...xs) : null);
  let top = 4;

  // CPU and disk: Average, Wavg, Peak, then a Daily average row (as in the classic report).
  const threeCol = (title, sheet, key, chartTitle) => {
    const head = top + 1, r1 = top + 2, r2 = r1 + nd - 1, tot = r2 + 1;
    ws.set(top, 1, title, 'section').height(top, 22);
    ws.set(head, 1, 'Date', 'thL').set(head, 2, 'Average', 'th').set(head, 3, 'Wavg', 'th').set(head, 4, 'Peak', 'th');
    const a = [], w = [], p = [];
    days.forEach((d, i) => {
      const ref = rangeOf(sheet, key, i), xs = vals(i, key), row = r1 + i;
      a.push(round(mean(xs), 1)); w.push(round(wavg(xs), 1)); p.push(peak(xs));
      ws.set(row, 1, dayShort(d.w), 'link').link(row, 1, sheet, `A${data[sheet].spans[i].first}`);
      ws.set(row, 2, { f: `IFERROR(AVERAGE(${ref}),"")`, v: a[i] ?? '' }, 'n1');
      ws.set(row, 3, { f: `IFERROR(SUMPRODUCT(${ref},${ref})/SUM(${ref}),"")`, v: w[i] ?? '' }, 'n1');
      ws.set(row, 4, { f: `IF(COUNT(${ref}),MAX(${ref}),"")`, v: p[i] ?? '' }, 'n1');
    });
    const has = (xs) => xs.filter((v) => v != null);
    ws.set(tot, 1, 'Daily average', 'footL');
    ws.set(tot, 2, { f: `IFERROR(AVERAGE(B${r1}:B${r2}),"")`, v: round(mean(has(a)), 1) ?? '' }, 'foot1');
    ws.set(tot, 3, { f: `IFERROR(SUMPRODUCT(C${r1}:C${r2},C${r1}:C${r2})/SUM(C${r1}:C${r2}),"")`, v: round(wavg(has(w)), 1) ?? '' }, 'foot1');
    ws.set(tot, 4, { f: `IFERROR(AVERAGE(D${r1}:D${r2}),"")`, v: round(mean(has(p)), 1) ?? '' }, 'foot1');
    const warn = data[sheet].cols.find((c) => c.key === key).warn;
    if (warn) ws.highlight(r1, 2, r2, 4, { op: 'greaterThanOrEqual', values: [String(warn)], style: WARN });
    const ser = (c, name, values, color) => ({ name, nameRef: `${sheetRef('Summary')}!${cellRef(head, c, true)}`, ref: rangeRef('Summary', r1, c, r2, c), values, color, numFmt: '0.0' });
    const h = Math.max(14, nd + 3);
    ws.chart({ type: 'column', title: chartTitle, at: [6, top], size: [8, h], gap: 60, categories: { ref: rangeRef('Summary', r1, 1, r2, 1), values: days.map((d) => dayName(d.w)) },
      series: [ser(2, 'Average', a, '3F5EF5'), ser(3, 'Wavg', w, '7B8FF7'), ser(4, 'Peak', p, 'B8C3FA')], y: { min: 0, max: 100, majorUnit: 25, numFmt: '0"%"' } });
    top += Math.max(nd + 4, h) + 2;
  };

  threeCol('CPU utilization (%)', 'CPU', 'cpu', 'CPU utilization');

  // Memory: the share of intervals with the machine pool under 10 faults a second, and the user pools' highest rate.
  {
    const head = top + 1, r1 = top + 2, r2 = r1 + nd - 1, tot = r2 + 1;
    ws.set(top, 1, 'Memory (page faults per second)', 'section').height(top, 22);
    ws.set(head, 1, 'Date', 'thL').set(head, 2, 'Machine pool: % below 10 fps', 'th').set(head, 3, 'User pools: max faults/sec', 'th').height(head, 30);
    const below = [], umax = [];
    days.forEach((d, i) => {
      const m = rangeOf('Memory', 'mchFaults', i), u = rangeOf('Memory', 'userFaults', i), row = r1 + i;
      const mx = vals(i, 'mchFaults'), ux = vals(i, 'userFaults');
      below.push(mx.length ? mx.filter((v) => v < 10).length / mx.length : null); umax.push(peak(ux));
      ws.set(row, 1, dayShort(d.w), 'link').link(row, 1, 'Memory', `A${data.Memory.spans[i].first}`);
      ws.set(row, 2, { f: `IFERROR(COUNTIF(${m},"<10")/COUNT(${m}),"")`, v: below[i] ?? '' }, 'pct1');
      ws.set(row, 3, { f: `IF(COUNT(${u}),MAX(${u}),"")`, v: umax[i] ?? '' }, 'n1');
    });
    const has = (xs) => xs.filter((v) => v != null);
    ws.set(tot, 1, 'Average / max', 'footL');
    ws.set(tot, 2, { f: `IFERROR(AVERAGE(B${r1}:B${r2}),"")`, v: mean(has(below)) ?? '' }, 'footPct');
    ws.set(tot, 3, { f: `IF(COUNT(C${r1}:C${r2}),MAX(C${r1}:C${r2}),"")`, v: peak(has(umax)) ?? '' }, 'foot1');
    ws.highlight(r1, 2, r2, 2, { op: 'lessThan', values: ['0.95'], style: WARN });
    const h = Math.max(14, nd + 3);
    ws.chart({ type: 'column', title: 'Machine pool: share of intervals under 10 faults a second', at: [6, top], size: [8, h], gap: 60, legend: null,
      categories: { ref: rangeRef('Summary', r1, 1, r2, 1), values: days.map((d) => dayName(d.w)) },
      series: [{ name: 'Machine pool: % below 10 fps', nameRef: `${sheetRef('Summary')}!${cellRef(head, 2, true)}`, ref: rangeRef('Summary', r1, 2, r2, 2), values: below, color: '3F5EF5', numFmt: '0%' }],
      y: { min: 0, max: 1, majorUnit: 0.25, numFmt: '0%' } });
    top += Math.max(nd + 4, h) + 2;
  }

  threeCol('Disk high utilization (%)', 'Disk', 'diskHigh', 'Disk high utilization');

  ws.set(top, 1, 'Select a date to open its rows on the CPU, Memory or Disk sheet. Wavg weights each interval by its own value, so busy intervals count for more.', 'note');
  ws.set(top + 1, 1, `Amber: CPU or a disk unit over its threshold (${ALERT_LIMITS.cpuPct}%, ${ALERT_LIMITS.diskBusyPct}%), or the machine pool under 10 faults a second for less than 95% of the day.`, 'note');
  ws.set(top + 2, 1, 'Response time is the average interactive response time per transaction. The CSV export has every measure for every interval.', 'note');
}

// ---------- CSV ----------
const csvCell = (v) => (v == null ? '' : /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

/** One flat table: every interval, in local time and in UTC. Starts with a BOM so Excel reads UTF-8. */
export function buildCsv({ rows, tz }) {
  const head = ['Interval start', 'Day', 'Interval start (UTC)', ...METRICS.map((m) => `${m.label}${m.unit ? ` (${m.unit})` : ''}`), 'Samples'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    const w = wall(r.t, tz);
    lines.push([`${w.y}-${pad(w.mo)}-${pad(w.d)} ${hhmm(w)}`, WD[w.wd], new Date(r.t).toISOString().replace(/\.\d+Z$/, 'Z'), ...METRICS.map((m) => r[m.key]), r.n].map(csvCell).join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** A file name like lookout-for-i-PROD01-2026-11-24-to-2026-11-30-1h.xlsx */
export function fileName({ system, rows, tz, stepMs, ext }) {
  const a = wall(rows[0].t, tz), b = wall(rows.at(-1).t, tz);
  const d = (w) => `${w.y}-${pad(w.mo)}-${pad(w.d)}`;
  const step = stepMs % 3600e3 === 0 ? `${stepMs / 3600e3}h` : `${stepMs / 60e3}min`;
  const sys = String(system?.name || 'ibmi').replace(/[^A-Za-z0-9_-]+/g, '');
  return `lookout-for-i-${sys}-${d(a)}${d(a) === d(b) ? '' : `-to-${d(b)}`}-${step}.${ext}`;
}

/** Everything in one call: samples in, { bytes, name, type } out. */
export async function makeReport({ samples, from, to, stepMs, tz, format = 'xlsx', system, source, version, generatedAt = Date.now(), zipOptions }) {
  const rows = intervals(samples, { from, to, stepMs, tz });
  if (!rows.length) throw new RangeError('The period is empty.');
  const name = fileName({ system, rows, tz, stepMs, ext: format });
  if (format === 'csv') return { bytes: new TextEncoder().encode(buildCsv({ rows, tz })), name, type: 'text/csv; charset=utf-8', rows };
  const wb = buildWorkbook({ rows, stepMs, tz, from, to, system, source, version, generatedAt });
  return { bytes: await wb.toBytes(zipOptions), name, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', rows };
}
