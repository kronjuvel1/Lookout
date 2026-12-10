// Eye for i performance reports: an Excel workbook (Summary, then one sheet per day)
// or a CSV file, from interval rows made by series.js.
import { Workbook, rangeRef, sheetRef, cellRef, colName } from './xlsx.js';
import { METRICS, INTERVALS, byDay, wall, excelSerial, intervals } from './series.js';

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
  demo: 'Demo data, simulated by Eye for i',
  prometheus: 'Prometheus (the history Eye for i exports on /metrics)',
  memory: 'Eye for i’s own in-memory history (last 24 hours)',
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
 * Build the workbook: a Summary sheet, then one sheet per day. Kept deliberately small, in the shape of a
 * classic IBM i performance report: a few measures, a table per measure with each day's average and peak,
 * and one chart per table (CPU, memory and disk). Every number on the Summary is a formula over the day sheets. The CSV export
 * still carries every measure and every interval.
 * opts: { rows (from series.intervals), stepMs, tz, from, to, system: { name, model, release, cpus },
 *         source: 'demo' | 'prometheus' | 'memory', version, generatedAt }
 */
export function buildWorkbook(opts) {
  const { rows, stepMs, tz, system = {}, source = 'demo', version = '', generatedAt = Date.now() } = opts;
  const days = byDay(rows, tz);
  const first = days[0].w, last = days.at(-1).w;
  const wb = new Workbook({
    title: `${system.name || 'IBM i'} performance report, ${dayShort(first)} to ${dayShort(last)}`,
    subject: 'IBM i performance', creator: `Eye for i${version ? ` ${version}` : ''}`, created: new Date(generatedAt),
  });
  defineStyles(wb);
  const summary = wb.addSheet('Summary', { tab: '3F5EF5', gridLines: false });
  const daySheets = days.map((d) => daySheet(wb, d, dayName(d.w), { stepMs, tz, system }));
  fillSummary(summary, daySheets, { ...opts, first, last });
  return wb;
}

// The measures in the workbook, in column order on every day sheet: CPU, memory and disk,
// as in the classic IBM i performance report. Thresholds: CPU as Eye for i's alert; the machine pool
// is the usual "under 10 faults a second" guideline; a disk unit busier than 60% as Eye for i's alert.
const SIMPLE = [
  { key: 'cpu', label: 'CPU', unit: '%', head: 'CPU %', digits: 1, warn: 85 },
  { key: 'mchFaults', label: 'Machine pool', unit: 'faults/sec', head: 'Machine pool faults/sec', digits: 1, warn: 10 },
  { key: 'userFaults', label: 'User pools', unit: 'faults/sec', head: 'User pool faults/sec', digits: 1 },
  { key: 'diskHigh', label: 'Busiest disk', unit: '%', head: 'Busiest disk %', digits: 1, warn: 60 },
];
const HEAD_ROW = 4, FIRST = 5;
const colOfKey = (key) => SIMPLE.findIndex((m) => m.key === key) + 2;
const byKey = (key) => SIMPLE.find((m) => m.key === key);
// Highlights use the same thresholds as Eye for i's alerts.
function markColumn(ws, r1, r2, c, m) {
  if (m.warn) ws.highlight(r1, c, r2, c, { op: 'greaterThanOrEqual', values: [String(m.warn)], style: WARN });
}
const PCT_AXIS = { min: 0, max: 100, majorUnit: 25, numFmt: '0"%"' };
const faultAxis = (values) => {
  const top = Math.max(1, ...values.filter((v) => v != null));
  const unit = top <= 20 ? 5 : top <= 100 ? 25 : top <= 500 ? 100 : 250;
  return { min: 0, max: Math.ceil(top / unit) * unit, majorUnit: unit, numFmt: '0' };
};

// ---------- one day ----------
function daySheet(wb, day, name, { stepMs, tz, system }) {
  const ws = wb.addSheet(name, { tab: COLORS.line2, gridLines: false, freeze: { row: FIRST, col: 2 } });
  const n = day.rows.length, lastRow = FIRST + n - 1;
  ws.set(1, 1, dayLong(day.w), 'title').height(1, 28);
  ws.set(2, 1, `${system.name || 'IBM i'}  ·  ${intervalLabel(stepMs)} intervals  ·  ${tz}`, 'subtitle');
  ws.height(HEAD_ROW, 30);
  ws.set(HEAD_ROW, 1, 'Time', 'thL');
  SIMPLE.forEach((m, i) => ws.set(HEAD_ROW, i + 2, m.head, 'th'));
  ws.width(1, 10);
  SIMPLE.forEach((_, i) => ws.width(i + 2, 12));
  ws.width(SIMPLE.length + 2, 3);
  day.rows.forEach((r, i) => {
    const row = FIRST + i;
    ws.set(row, 1, excelSerial(r.w), 'timeL');
    SIMPLE.forEach((m, k) => ws.set(row, k + 2, r[m.key], `n${m.digits}`));
  });
  SIMPLE.forEach((m, k) => markColumn(ws, FIRST, lastRow, k + 2, m));

  // Charts beside the table: CPU, the machine pool, user pools and disk.
  const cat = { ref: rangeRef(name, FIRST, 1, lastRow, 1), values: day.rows.map((r) => excelSerial(r.w)), numFmt: 'hh:mm' };
  const ser = (key, color, width = 2) => {
    const c = colOfKey(key);
    return { name: byKey(key).label, nameRef: `${sheetRef(name)}!${cellRef(HEAD_ROW, c, true)}`, ref: rangeRef(name, FIRST, c, lastRow, c), values: day.rows.map((r) => r[key]), color, width, numFmt: '0.0' };
  };
  const x = { skip: tickSkip(n, 6) }, at = SIMPLE.length + 3, h = 15;
  ws.chart({ type: 'line', title: 'CPU utilization', at: [at, HEAD_ROW], size: [9, h], categories: cat, x, legend: null,
    series: [ser('cpu', '3F5EF5')], y: PCT_AXIS });
  ws.chart({ type: 'line', title: 'Machine pool faults per second', at: [at, HEAD_ROW + h + 1], size: [9, h], categories: cat, x, legend: null,
    series: [ser('mchFaults', '3F5EF5')], y: faultAxis(day.rows.map((r) => r.mchFaults)) });
  ws.chart({ type: 'line', title: 'User pool faults per second', at: [at, HEAD_ROW + 2 * (h + 1)], size: [9, h], categories: cat, x, legend: null,
    series: [ser('userFaults', '3F5EF5')], y: faultAxis(day.rows.map((r) => r.userFaults)) });
  ws.chart({ type: 'line', title: 'Disk: busiest unit', at: [at, HEAD_ROW + 3 * (h + 1)], size: [9, h], categories: cat, x, legend: null,
    series: [ser('diskHigh', '3F5EF5')], y: PCT_AXIS });
  return { ws, name, day, first: FIRST, last: lastRow };
}

// ---------- summary ----------
// One table per resource, each column a daily average or peak of one day-sheet column.
const TABLES = [
  { title: 'CPU utilization (%)', chart: 'CPU utilization', pct: true,
    cols: [{ key: 'cpu', agg: 'avg', head: 'Average' }, { key: 'cpu', agg: 'max', head: 'Peak' }] },
  { title: 'Memory: machine pool (faults per second)', chart: 'Machine pool faults per second',
    cols: [{ key: 'mchFaults', agg: 'avg', head: 'Average' }, { key: 'mchFaults', agg: 'max', head: 'Peak' }] },
  { title: 'Memory: user pools (faults per second)', chart: 'User pool faults per second',
    cols: [{ key: 'userFaults', agg: 'avg', head: 'Average' }, { key: 'userFaults', agg: 'max', head: 'Peak' }] },
  { title: 'Disk: busiest unit (%)', chart: 'Disk: busiest unit', pct: true,
    cols: [{ key: 'diskHigh', agg: 'avg', head: 'Average' }, { key: 'diskHigh', agg: 'max', head: 'Peak' }] },
];
const CHART_COL = 5;

function fillSummary(ws, daySheets, o) {
  const { system = {}, stepMs, tz, source } = o;
  ws.set(1, 1, 'Performance report', 'title').height(1, 28);
  ws.set(2, 1, `${system.name || 'IBM i'}  ·  ${dayShort(o.first)} to ${dayShort(o.last)}  ·  ${intervalLabel(stepMs)} intervals  ·  ${tz}${source === 'demo' ? '  ·  demo data' : ''}`, 'subtitle');
  ws.width(1, 16);
  ws.width(2, 11).width(3, 11).width(4, 3);
  const nd = daySheets.length;
  let top = 4;
  for (const t of TABLES) {
    const head = top + 1, r1 = top + 2, r2 = r1 + nd - 1, tot = r2 + 1;
    ws.set(top, 1, t.title, 'section').height(top, 22);
    ws.set(head, 1, 'Date', 'thL');
    const series = [];
    t.cols.forEach((cc, j) => {
      const c = j + 2, col = colName(colOfKey(cc.key)), m = byKey(cc.key);
      const fn = cc.agg === 'avg' ? avg : max;
      ws.set(head, c, cc.head, 'th');
      const vals = daySheets.map((d) => { const v = fn(d.day.rows.map((r) => r[cc.key])); return v == null ? null : round(v, m.digits); });
      daySheets.forEach((d, i) => {
        const ref = `${sheetRef(d.name)}!$${col}$${d.first}:$${col}$${d.last}`;
        const f = cc.agg === 'avg' ? `IFERROR(AVERAGE(${ref}),"")` : `IF(COUNT(${ref}),MAX(${ref}),"")`;
        ws.set(r1 + i, c, { f, v: vals[i] ?? '' }, `n${m.digits}`);
      });
      // As in the classic report: the average of the daily figures.
      const L = colName(c);
      ws.set(tot, c, { f: `IFERROR(AVERAGE(${L}${r1}:${L}${r2}),"")`, v: round(avg(vals), m.digits) ?? '' }, `foot${m.digits}`);
      markColumn(ws, r1, r2, c, m);
      series.push({ name: cc.head, nameRef: `${sheetRef('Summary')}!${cellRef(head, c, true)}`, ref: rangeRef('Summary', r1, c, r2, c), values: vals, numFmt: numFmt(m.digits) });
    });
    daySheets.forEach((d, i) => ws.set(r1 + i, 1, dayShort(d.day.w), 'link').link(r1 + i, 1, d.name));
    ws.set(tot, 1, 'Daily average', 'footL');

    // One chart beside each table: by day, the average and the peak.
    const h = Math.max(14, nd + 3);
    const plot = series;
    plot[0].color = '3F5EF5'; plot[1].color = '9AA9F7';
    const cat = { ref: rangeRef('Summary', r1, 1, r2, 1), values: daySheets.map((d) => dayName(d.day.w)) };
    ws.chart({ type: 'column', title: t.chart, at: [CHART_COL, top], size: [8, h], categories: cat, gap: 60, series: plot,
      y: t.pct ? PCT_AXIS : faultAxis(plot.flatMap((p) => p.values)) });
    top += Math.max(nd + 4, h) + 2;
  }
  ws.set(top, 1, `One sheet per day follows (${daySheets[0].name} to ${daySheets.at(-1).name}). Select a date to open it.`, 'note');
  ws.set(top + 1, 1, 'Amber: CPU 85% or more, machine pool 10 faults a second or more, a disk unit 60% busy or more.', 'note');
  ws.set(top + 2, 1, 'The CSV export has every measure for every interval.', 'note');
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

/** A file name like eye-for-i-PROD01-2026-11-24-to-2026-11-30-1h.xlsx */
export function fileName({ system, rows, tz, stepMs, ext }) {
  const a = wall(rows[0].t, tz), b = wall(rows.at(-1).t, tz);
  const d = (w) => `${w.y}-${pad(w.mo)}-${pad(w.d)}`;
  const step = stepMs % 3600e3 === 0 ? `${stepMs / 3600e3}h` : `${stepMs / 60e3}min`;
  const sys = String(system?.name || 'ibmi').replace(/[^A-Za-z0-9_-]+/g, '');
  return `eye-for-i-${sys}-${d(a)}${d(a) === d(b) ? '' : `-to-${d(b)}`}-${step}.${ext}`;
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
