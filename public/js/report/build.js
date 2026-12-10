// Eye for i performance reports: an Excel workbook (Overview, one sheet per day, All data)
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
  s.define('footL', { font: { b: true, sz: 10 }, border: { t: COLORS.ink3 }, align: { v: 'center', indent: 1 } })
    .define('footTime', { font: { b: true, sz: 10 }, border: { t: COLORS.ink3 }, numFmt: 'hh:mm', align: { h: 'center', v: 'center' } });
  for (const d of [0, 1, 2]) s.define(`foot${d}`, { font: { b: true, sz: 10 }, border: { t: COLORS.ink3 }, numFmt: numFmt(d) });
}

const WARN = { fill: 'FDF1E2', color: 'B25F00' };
const CRIT = { fill: 'FDE8E7', color: 'C62828' };

/** Conditional highlights for metric columns: the same thresholds as Eye for i's alerts. */
function highlights(ws, r1, r2, colOf) {
  const at = (key, rules) => { const c = colOf(key); if (c) rules.forEach((rule) => ws.highlight(r1, c, r2, c, rule)); };
  at('cpu', [{ op: 'greaterThanOrEqual', values: ['85'], style: WARN }]);
  at('cpuPeak', [{ op: 'greaterThanOrEqual', values: ['85'], style: WARN }]);
  at('asp', [{ op: 'greaterThanOrEqual', values: ['90'], style: CRIT }, { op: 'between', values: ['80', '89.9999'], style: WARN }]);
  at('aspMax', [{ op: 'greaterThanOrEqual', values: ['90'], style: CRIT }, { op: 'between', values: ['80', '89.9999'], style: WARN }]);
  at('msgw', [{ op: 'greaterThan', values: ['0'], style: WARN }]);
  at('replies', [{ op: 'greaterThan', values: ['0'], style: CRIT }]);
  at('diskBusy', [{ op: 'greaterThanOrEqual', values: ['60'], style: WARN }]);
}

const tickSkip = (n, labels = 8) => Math.max(1, Math.round(n / labels));
const yRange = (values, pad = 0.5) => {
  const v = values.filter((x) => x != null);
  if (!v.length) return {};
  return { min: Math.max(0, Math.floor(Math.min(...v) - pad)), max: Math.min(100, Math.ceil(Math.max(...v) + pad)) };
};

/**
 * Build the workbook.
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

  const overview = wb.addSheet('Overview', { tab: '3F5EF5', gridLines: false, landscape: true });
  const sheetNames = days.map((d) => dayName(d.w));
  const daySheets = days.map((d, i) => daySheet(wb, d, sheetNames[i], { stepMs, tz, system }));
  const all = allDataSheet(wb, rows, { stepMs, tz, system });
  fillOverview(overview, days, daySheets, { ...opts, first, last, all });
  return wb;
}

// ---------- one day ----------
const DAY_COLS = ['time', ...METRICS.map((m) => m.key), 'n'];
const HEAD_ROW = 4, FIRST = 5;

function daySheet(wb, day, name, { stepMs, tz, system }) {
  const ws = wb.addSheet(name, { tab: day.w.wd === 0 || day.w.wd === 6 ? COLORS.line2 : COLORS.ink3, gridLines: false, freeze: { row: FIRST, col: 2 } });
  const n = day.rows.length, lastRow = FIRST + n - 1;
  ws.set(1, 1, dayLong(day.w), 'title').height(1, 30);
  ws.set(2, 1, `${system.name || 'IBM i'}  ·  ${intervalLabel(stepMs)} intervals  ·  times are interval starts in ${tz}`, 'subtitle');
  ws.height(HEAD_ROW, 32);
  ws.set(HEAD_ROW, 1, 'Time', 'th');
  METRICS.forEach((m, i) => ws.set(HEAD_ROW, i + 2, `${m.label}${m.unit ? ` (${m.unit})` : ''}`, 'th'));
  ws.set(HEAD_ROW, METRICS.length + 2, 'Samples', 'th');
  ws.width(1, 9);
  METRICS.forEach((m, i) => ws.width(i + 2, m.key === 'replies' ? 12 : 10.5));
  ws.width(METRICS.length + 2, 8.5).width(METRICS.length + 3, 3);

  day.rows.forEach((r, i) => {
    const row = FIRST + i, z = i % 2 ? 'Z' : '';
    ws.set(row, 1, excelSerial(r.w), `time${z}`);
    METRICS.forEach((m, k) => ws.set(row, k + 2, r[m.key], `n${m.digits}${z}`));
    ws.set(row, METRICS.length + 2, r.n, `n0${z}`);
  });

  // Average and peak of the day, as live formulas.
  const avgRow = lastRow + 2, peakRow = lastRow + 3;
  ws.set(avgRow, 1, 'Average', 'footL').set(peakRow, 1, 'Peak', 'footL');
  METRICS.forEach((m, k) => {
    const c = k + 2, col = colName(c), vals = day.rows.map((r) => r[m.key]);
    const a = avg(vals), p = max(vals);
    ws.set(avgRow, c, { f: `IFERROR(AVERAGE(${col}${FIRST}:${col}${lastRow}),"")`, v: a == null ? '' : round(a, m.digits + 1) }, `foot${Math.min(2, m.digits + (m.digits === 0 ? 1 : 0))}`);
    ws.set(peakRow, c, { f: `IF(COUNT(${col}${FIRST}:${col}${lastRow}),MAX(${col}${FIRST}:${col}${lastRow}),"")`, v: p == null ? '' : p }, `foot${m.digits}`);
  });
  const nc = colName(METRICS.length + 2);
  ws.set(avgRow, METRICS.length + 2, { f: `SUM(${nc}${FIRST}:${nc}${lastRow})`, v: sum(day.rows.map((r) => r.n)) }, 'foot0');
  ws.set(avgRow + 2, 1, 'Each row covers one interval starting at the time shown. CPU peak is the highest sample in the interval; MSGW and replies are the most seen at once. Empty rows had no data.', 'note');

  const colOf = (key) => { const i = DAY_COLS.indexOf(key); return i < 0 ? null : i + 1; };
  highlights(ws, FIRST, lastRow, colOf);

  // Charts, two by two, to the right of the table.
  const cat = { ref: rangeRef(name, FIRST, 1, lastRow, 1), values: day.rows.map((r) => excelSerial(r.w)), numFmt: 'hh:mm' };
  const ser = (key, extra = {}) => {
    const m = METRICS.find((x) => x.key === key), c = colOf(key);
    return { name: m.label, nameRef: `${sheetRef(name)}!${cellRef(HEAD_ROW, c, true)}`, ref: rangeRef(name, FIRST, c, lastRow, c), values: day.rows.map((r) => r[key]), color: m.color, numFmt: numFmt(m.digits), ...extra };
  };
  const x0 = METRICS.length + 4, w = 8, h = 15, skip = tickSkip(n);
  ws.chart({ type: 'line', title: 'CPU utilization', at: [x0, HEAD_ROW], size: [w, h], categories: cat, x: { skip },
    series: [ser('cpu', { width: 2.25 }), ser('cpuPeak', { width: 1.25, dash: 'dash' })], y: { min: 0, max: 100, majorUnit: 25, numFmt: '0"%"' } });
  ws.chart({ type: 'line', title: 'System ASP used', at: [x0 + w, HEAD_ROW], size: [w, h], categories: cat, x: { skip }, legend: null,
    series: [ser('asp')], y: { ...yRange(day.rows.map((r) => r.asp)), numFmt: '0.0"%"' } });
  ws.chart({ type: 'line', title: 'Jobs', at: [x0, HEAD_ROW + h + 1], size: [w, h], categories: cat, x: { skip },
    series: [ser('active'), ser('interactive', { width: 1.5 }), ser('batch', { width: 1.5 })], y: { min: 0, numFmt: '#,##0' } });
  const waitMax = Math.max(2, ...day.rows.map((r) => Math.max(r.msgw || 0, r.replies || 0))) + 1;
  ws.chart({ type: 'column', title: 'Waiting on the operator', at: [x0 + w, HEAD_ROW + h + 1], size: [w, h], categories: cat, x: { skip }, gap: 40, overlap: 0,
    series: [ser('msgw'), ser('replies')], y: { min: 0, max: waitMax, majorUnit: 1, numFmt: '0' } });

  return { ws, name, day, first: FIRST, last: lastRow, colOf };
}

// ---------- all data ----------
function allDataSheet(wb, rows, { stepMs, tz, system }) {
  const name = 'All data';
  const ws = wb.addSheet(name, { tab: COLORS.ink, gridLines: false, freeze: { row: FIRST, col: 2 } });
  const lastRow = FIRST + rows.length - 1;
  ws.set(1, 1, 'All intervals', 'title').height(1, 30);
  ws.set(2, 1, `${system.name || 'IBM i'}  ·  every ${intervalLabel(stepMs)} interval in one table, for filters and pivot tables  ·  ${tz}`, 'subtitle');
  ws.height(HEAD_ROW, 32).set(HEAD_ROW, 1, 'Interval start', 'thL').set(HEAD_ROW, 2, 'Day', 'th');
  METRICS.forEach((m, i) => ws.set(HEAD_ROW, i + 3, `${m.label}${m.unit ? ` (${m.unit})` : ''}`, 'th'));
  ws.set(HEAD_ROW, METRICS.length + 3, 'Samples', 'th');
  ws.width(1, 17).width(2, 6);
  METRICS.forEach((m, i) => ws.width(i + 3, 10.5));
  ws.width(METRICS.length + 3, 8.5).width(METRICS.length + 4, 3);
  const walls = rows.map((r) => wall(r.t, tz));
  rows.forEach((r, i) => {
    const row = FIRST + i, z = i % 2 ? 'Z' : '';
    ws.set(row, 1, excelSerial(walls[i]), `datetime${z}`).set(row, 2, WD[walls[i].wd], `text${z}`);
    METRICS.forEach((m, k) => ws.set(row, k + 3, r[m.key], `n${m.digits}${z}`));
    ws.set(row, METRICS.length + 3, r.n, `n0${z}`);
  });
  ws.autoFilter(HEAD_ROW, 1, lastRow, METRICS.length + 3);
  const colOf = (key) => { const i = METRICS.findIndex((m) => m.key === key); return i < 0 ? null : i + 3; };
  highlights(ws, FIRST, lastRow, colOf);

  const cat = { ref: rangeRef(name, FIRST, 1, lastRow, 1), values: walls.map(excelSerial), numFmt: rows.length <= Math.round(86400e3 / stepMs) ? 'hh:mm' : 'ddd d mmm' };
  const ser = (key, extra = {}) => {
    const m = METRICS.find((x) => x.key === key), c = colOf(key);
    return { name: m.label, nameRef: `${sheetRef(name)}!${cellRef(HEAD_ROW, c, true)}`, ref: rangeRef(name, FIRST, c, lastRow, c), values: rows.map((r) => r[key]), color: m.color, ...extra };
  };
  // One label per day (or every few days on long periods).
  const perDay = Math.max(1, Math.round(86400e3 / stepMs)), nDays = Math.ceil(rows.length / perDay);
  const x0 = METRICS.length + 5, skip = rows.length <= perDay ? tickSkip(rows.length) : perDay * Math.max(1, Math.ceil(nDays / 12));
  ws.chart({ type: 'line', title: 'CPU utilization, whole period', at: [x0, HEAD_ROW], size: [14, 16], categories: cat, x: { skip },
    series: [ser('cpu', { width: 1.5 }), ser('cpuPeak', { width: 0.75 })], y: { min: 0, max: 100, majorUnit: 25, numFmt: '0"%"' } });
  ws.chart({ type: 'line', title: 'System ASP used, whole period', at: [x0, HEAD_ROW + 17], size: [14, 14], categories: cat, x: { skip }, legend: null,
    series: [ser('asp', { width: 1.75 })], y: { ...yRange(rows.map((r) => r.asp)), numFmt: '0.0"%"' } });
  return { ws, name, first: FIRST, last: lastRow, colOf };
}

// ---------- overview ----------
const OV = [
  // key, header, digits, how to compute from a day sheet: [aggregate, metric]
  ['samples', 'Samples', 0],
  ['cpu', 'CPU average (%)', 1, 'AVERAGE', 'cpu'],
  ['cpuPeak', 'CPU peak (%)', 1, 'MAX', 'cpuPeak'],
  ['cpuPeakAt', 'CPU peak at', 't'],
  ['asp', 'System ASP average (%)', 2, 'AVERAGE', 'asp'],
  ['aspMax', 'System ASP highest (%)', 2, 'MAX', 'asp'],
  ['active', 'Active jobs, average', 0, 'AVERAGE', 'active'],
  ['activePeak', 'Active jobs, peak', 0, 'MAX', 'active'],
  ['interactive', 'Interactive jobs, average', 0, 'AVERAGE', 'interactive'],
  ['batch', 'Batch jobs, average', 1, 'AVERAGE', 'batch'],
  ['msgw', 'Jobs in MSGW, most at once', 0, 'MAX', 'msgw'],
  ['replies', 'Replies waiting, most at once', 0, 'MAX', 'replies'],
  ['diskBusy', 'Disk busy average (%)', 1, 'AVERAGE', 'diskBusy'],
  ['tempGB', 'Temporary storage average (GB)', 1, 'AVERAGE', 'tempGB'],
];

function fillOverview(ws, days, daySheets, o) {
  const { system = {}, stepMs, tz, source, version, generatedAt, rows, first, last, all } = o;
  ws.set(1, 1, 'Performance report', 'title').height(1, 34);
  ws.set(2, 1, [system.name, system.model, system.release, system.cpus ? `${system.cpus} processors` : null].filter(Boolean).join('  ·  ') || 'IBM i', 'subtitle');
  const covered = rows.filter((r) => r.n).length;
  const gen = wall(generatedAt, tz);
  const details = [
    ['Period', `${dayShort(first)} to ${dayShort(last)} (${days.length} ${days.length === 1 ? 'day' : 'days'})`],
    ['Interval', `${intervalLabel(stepMs)}, ${rows.length.toLocaleString('en-US')} intervals`],
    ['Time zone', tz],
    ['Data source', SOURCE_TEXT[source] || source],
    ['Coverage', `${covered.toLocaleString('en-US')} of ${rows.length.toLocaleString('en-US')} intervals have data (${((covered / rows.length) * 100).toFixed(1)}%)`],
    ['Generated', `${dayShort(gen)} ${hhmm(gen)} by Eye for i${version ? ` ${version}` : ''}`],
  ];
  details.forEach(([k, v], i) => { ws.set(4 + i, 1, k, 'key').set(4 + i, 2, v, 'value'); ws.merge(4 + i, 2, 4 + i, 8); });

  const sec = 4 + details.length + 1;
  ws.set(sec, 1, 'Daily summary', 'section').height(sec, 22);
  ws.set(sec, 5, 'Select a date to open that day. Orange and red cells crossed Eye for i’s alert thresholds.', 'note');
  const head = sec + 1, r1 = head + 1, r2 = r1 + days.length - 1, total = r2 + 1;
  ws.height(head, 44).set(head, 1, 'Date', 'thL');
  OV.forEach(([, label], i) => ws.set(head, i + 2, label, 'th'));
  ws.width(1, 18);
  OV.forEach(([key], i) => ws.width(i + 2, key === 'cpuPeakAt' ? 10 : 11.5));

  const summaries = [];
  daySheets.forEach((d, i) => {
    const row = r1 + i, z = i % 2 ? 'Z' : '';
    const ref = (key) => { const c = d.colOf(key); return `${sheetRef(d.name)}!${cellRef(d.first, c, true)}:${cellRef(d.last, c, true)}`; };
    const vals = (key) => d.day.rows.map((r) => r[key]);
    ws.set(row, 1, dayShort(d.day.w), `linkZ${z}`).link(row, 1, d.name);
    const s = {};
    OV.forEach(([key, , digits, fn, metric], k) => {
      const c = k + 2;
      if (key === 'samples') { s[key] = sum(d.day.rows.map((r) => r.n)); ws.set(row, c, { f: `SUM(${ref('n')})`, v: s[key] }, `n0${z}`); return; }
      if (key === 'cpuPeakAt') {
        const best = d.day.rows.reduce((b, r) => (r.cpuPeak != null && (!b || r.cpuPeak > b.cpuPeak) ? r : b), null);
        s[key] = best ? excelSerial(best.w) : null;
        ws.set(row, c, { f: `IFERROR(INDEX(${ref('time')},MATCH(MAX(${ref('cpuPeak')}),${ref('cpuPeak')},0)),"")`, v: s[key] ?? '' }, `time${z}`);
        return;
      }
      const v = fn === 'MAX' ? max(vals(metric)) : avg(vals(metric));
      s[key] = v == null ? null : round(v, digits + 1);
      const f = fn === 'MAX' ? `IF(COUNT(${ref(metric)}),MAX(${ref(metric)}),"")` : `IFERROR(AVERAGE(${ref(metric)}),"")`;
      ws.set(row, c, { f, v: s[key] ?? '' }, `n${digits}${z}`);
    });
    summaries.push(s);
  });

  // Whole period: averages over every interval (not an average of daily averages).
  ws.set(total, 1, 'Whole period', 'footL');
  OV.forEach(([key, , digits, fn, metric], k) => {
    const c = k + 2, col = colName(c);
    if (key === 'samples') { ws.set(total, c, { f: `SUM(${col}${r1}:${col}${r2})`, v: sum(summaries.map((s) => s.samples)) }, 'foot0'); return; }
    if (key === 'cpuPeakAt') {
      const best = rows.reduce((b, r) => (r.cpuPeak != null && (!b || r.cpuPeak > b.cpuPeak) ? r : b), null);
      ws.set(total, c, best ? (() => { const w = wall(best.t, tz); return `${WD[w.wd]} ${hhmm(w)}`; })() : '', 'footL');
      return;
    }
    const v = fn === 'MAX' ? max(rows.map((r) => r[metric])) : avg(rows.map((r) => r[metric]));
    const refs = daySheets.map((d) => `${sheetRef(d.name)}!${cellRef(d.first, d.colOf(metric), true)}:${cellRef(d.last, d.colOf(metric), true)}`).join(',');
    const f = fn === 'MAX' ? `MAX(${col}${r1}:${col}${r2})` : `IFERROR(AVERAGE(${refs}),"")`;
    ws.set(total, c, { f, v: v == null ? '' : round(v, digits + 1) }, `foot${digits}`);
  });
  const ovCol = (key) => { const i = OV.findIndex(([k]) => k === key); return i < 0 ? null : i + 2; };
  highlights(ws, r1, total, ovCol);

  // Charts under the table, two by two.
  const cr = total + 3;
  ws.set(cr - 1, 1, 'By day', 'section');
  const cat = { ref: rangeRef('Overview', r1, 1, r2, 1), values: days.map((d) => dayShort(d.w).replace(/ \d{4}$/, '')), strings: true };
  const ser = (key, color, extra = {}) => {
    const c = ovCol(key);
    return { name: OV.find(([k]) => k === key)[1].replace(/ \(%\)$/, ''), nameRef: `${sheetRef('Overview')}!${cellRef(head, c, true)}`, ref: rangeRef('Overview', r1, c, r2, c), values: summaries.map((s) => s[key]), color, ...extra };
  };
  const w = 7, h = 16;
  ws.chart({ type: 'column', title: 'CPU by day', at: [1, cr], size: [w, h], categories: cat, series: [ser('cpu', '3F5EF5'), ser('cpuPeak', '9AA9F7')], y: { min: 0, max: 100, majorUnit: 25, numFmt: '0"%"' } });
  ws.chart({ type: 'line', title: 'System ASP by day', at: [1 + w + 1, cr], size: [w, h], categories: cat,
    series: [ser('asp', '3F5EF5', { width: 2.25 }), ser('aspMax', '8A8F9A', { width: 1.25, dash: 'dash' })], y: { ...yRange(summaries.flatMap((s) => [s.asp, s.aspMax]), 0.3), numFmt: '0.0"%"' } });
  ws.chart({ type: 'column', title: 'Active jobs by day', at: [1, cr + h + 1], size: [w, h], categories: cat, series: [ser('active', '3F5EF5'), ser('activePeak', '9AA9F7')], y: { min: 0, numFmt: '#,##0' } });
  ws.chart({ type: 'column', title: 'Waiting on the operator, most at once', at: [1 + w + 1, cr + h + 1], size: [w, h], categories: cat,
    series: [ser('msgw', 'D97706'), ser('replies', 'C62828')], y: { min: 0, max: Math.max(2, ...summaries.map((s) => Math.max(s.msgw || 0, s.replies || 0))) + 1, majorUnit: 1, numFmt: '0' } });
  ws.set(cr + 2 * h + 3, 1, `Sheets: Overview, one sheet per day (${daySheets[0].name} to ${daySheets.at(-1).name}) and All data (${all.last - all.first + 1} rows). Made with Eye for i, observability for IBM i.`, 'note');
  return ws;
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
