// Report data: what a report contains, and how raw samples become report rows.
// Runs in the browser (demo, on static hosting) and in the Node server (live), so it
// uses no DOM and no Node APIs.

export { MIN, HOUR, DAY } from '../time.js';
import { MIN, HOUR, DAY } from '../time.js';

/**
 * The columns of a report, in order. `agg` says how raw samples in one interval combine:
 * avg = mean of the samples, max = highest sample. `peakOf` reads another raw field.
 */
export const METRICS = [
  // Colours follow the dashboard: the brand blue for the main measure, a lighter blue or a gray for its
  // companions, amber and red only for work waiting on a person.
  { key: 'cpu', label: 'CPU average', short: 'CPU avg', unit: '%', digits: 1, agg: 'avg', color: '3F5EF5' },
  { key: 'cpuPeak', label: 'CPU peak', short: 'CPU peak', unit: '%', digits: 1, agg: 'max', from: 'cpu', color: '9AA9F7' },
  { key: 'asp', label: 'System ASP used', short: 'ASP', unit: '%', digits: 2, agg: 'avg', color: '3F5EF5' },
  { key: 'active', label: 'Active jobs', short: 'Active jobs', unit: '', digits: 0, agg: 'avg', color: '3F5EF5' },
  { key: 'batch', label: 'Batch jobs running', short: 'Batch', unit: '', digits: 0, agg: 'avg', color: '5B6170' },
  { key: 'interactive', label: 'Interactive jobs', short: 'Interactive', unit: '', digits: 0, agg: 'avg', color: 'A3A8B3' },
  { key: 'msgw', label: 'Jobs in MSGW', short: 'MSGW', unit: '', digits: 0, agg: 'max', color: 'D97706' },
  { key: 'replies', label: 'Messages waiting for a reply', short: 'Replies', unit: '', digits: 0, agg: 'max', color: 'C62828' },
  { key: 'tempGB', label: 'Temporary storage', short: 'Temp', unit: 'GB', digits: 1, agg: 'avg', color: '8A8F9A' },
  { key: 'diskBusy', label: 'Disk busy, average', short: 'Disk busy', unit: '%', digits: 1, agg: 'avg', color: '5B6170' },
  { key: 'diskHigh', label: 'Disk busy, busiest unit', short: 'Busiest disk', unit: '%', digits: 1, agg: 'avg', color: '5B6170' },
  { key: 'mchFaults', label: 'Machine pool faults', short: 'Machine pool', unit: '/sec', digits: 1, agg: 'avg', color: '3F5EF5' },
  { key: 'userFaults', label: 'User pool faults', short: 'User pools', unit: '/sec', digits: 1, agg: 'avg', color: '8A8F9A' },
  { key: 'cpuInt', label: 'Interactive CPU', short: 'Interactive CPU', unit: '%', digits: 1, agg: 'avg', color: '9AA9F7' },
  { key: 'rsp', label: 'Interactive response time', short: 'Response time', unit: 'sec', digits: 2, agg: 'avg', color: '000000' },
];

export const INTERVALS = [
  { ms: 5 * MIN, label: '5 minutes' },
  { ms: 15 * MIN, label: '15 minutes' },
  { ms: 30 * MIN, label: '30 minutes' },
  { ms: HOUR, label: '1 hour' },
  { ms: 3 * HOUR, label: '3 hours' },
  { ms: 6 * HOUR, label: '6 hours' },
];

export const LIMITS = { maxRows: 20000, maxDays: 92 };

// ---------- time zones ----------
const fmtCache = new Map();
function partsFmt(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Wall-clock parts of instant t in time zone tz. */
export function wall(t, tz) {
  const p = {};
  for (const { type, value } of partsFmt(tz).formatToParts(new Date(t))) p[type] = value;
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, wd };
}

/** Milliseconds to add to UTC to get wall-clock time in tz, at instant t. */
export function tzOffset(t, tz) {
  const w = wall(t, tz);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
}

/** Round t down to a multiple of stepMs counted from local midnight. */
export function alignDown(t, stepMs, tz) {
  const off = tzOffset(t, tz);
  const local = t + off;
  return Math.floor(local / stepMs) * stepMs - off;
}

/** The instant of local midnight at the start of a calendar date in tz (handles DST). */
export function zonedMidnight(y, mo, d, tz) {
  const guess = Date.UTC(y, mo - 1, d);
  let t = guess - tzOffset(guess, tz);
  t = guess - tzOffset(t, tz);
  return t;
}

/** Calendar date (y, mo, d) plus n days. */
export function addDays({ y, mo, d }, n) {
  const x = new Date(Date.UTC(y, mo - 1, d + n));
  return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, d: x.getUTCDate() };
}

export const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'month', label: 'This month' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'custom', label: 'Custom' },
];

/**
 * Whole calendar days for a preset, in tz. 'Last 7 days' is today and the six days before.
 * For custom, pass fromDate and toDate as 'YYYY-MM-DD' (inclusive). The end never passes now.
 */
/** @param {string} key @param {{ tz?: string, now?: number, fromDate?: string, toDate?: string }} [o] */
export function periodRange(key, { tz, now = Date.now(), fromDate, toDate } = {}) {
  const today = wall(now, tz);
  const ymd = (s) => { const [y, mo, d] = String(s).split('-').map(Number); return { y, mo, d }; };
  let a, b; // inclusive calendar dates
  switch (key) {
    case 'today': a = b = today; break;
    case 'yesterday': a = b = addDays(today, -1); break;
    case '7d': a = addDays(today, -6); b = today; break;
    case '30d': a = addDays(today, -29); b = today; break;
    case 'month': a = { y: today.y, mo: today.mo, d: 1 }; b = today; break;
    case 'lastMonth': {
      const first = { y: today.mo === 1 ? today.y - 1 : today.y, mo: today.mo === 1 ? 12 : today.mo - 1, d: 1 };
      a = first; b = addDays({ y: today.y, mo: today.mo, d: 1 }, -1); break;
    }
    case 'custom': a = ymd(fromDate); b = ymd(toDate); break;
    default: throw new RangeError(`Unknown period "${key}"`);
  }
  if ([a.y, a.mo, a.d, b.y, b.mo, b.d].some((v) => !Number.isFinite(v))) throw new RangeError('Choose a start and an end date.');
  const from = zonedMidnight(a.y, a.mo, a.d, tz);
  const end = zonedMidnight(...Object.values(addDays(b, 1)), tz);
  if (end <= from) throw new RangeError('The end date is before the start date.');
  if (from >= now) throw new RangeError('That period has not started yet.');
  return { from, to: Math.min(end, now), end };
}

export const dayKey = (w) => `${w.y}-${String(w.mo).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;

/** Excel date serial (days since 1899-12-30) of a wall-clock time. */
export const excelSerial = (w) => (Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Date.UTC(1899, 11, 30)) / DAY;

export function validTimeZone(tz) {
  try { partsFmt(tz); return true; } catch { return false; }
}

// ---------- intervals ----------
/**
 * Group raw samples into fixed intervals.
 * samples: [{ t, cpu, asp, active, ... }] in any order.
 * Returns one row per interval from `from` to `to`, labelled by the interval's start.
 * An interval with no samples keeps n = 0 and null values, so gaps stay visible.
 */
export function intervals(samples, { from, to, stepMs, tz }) {
  const start = alignDown(from, stepMs, tz);
  const count = Math.max(1, Math.ceil((to - start) / stepMs));
  if (count > LIMITS.maxRows) throw new RangeError(`That is ${count} rows; choose a longer interval or a shorter period (limit ${LIMITS.maxRows}).`);
  /** @type {{ t: number, n: number, _s: Record<string, number>, _m: Record<string, number>, _w?: Record<string, number> }[]} */
  const rows = Array.from({ length: count }, (_, i) => ({ t: start + i * stepMs, n: 0, _s: {}, _m: {} }));
  for (const s of samples) {
    if (s.t < start || s.t >= start + count * stepMs) continue;
    const r = rows[Math.floor((s.t - start) / stepMs)];
    // A sample can stand for several collections (Prometheus count_over_time): weight it.
    const w = s.n > 0 ? s.n : 1;
    r.n += w;
    for (const m of METRICS) {
      const v = s[m.from || m.key] ?? (m.key === 'cpuPeak' ? s.cpuMax : undefined);
      if (v == null || Number.isNaN(v)) continue;
      // A sample may carry its own peak (Prometheus max_over_time).
      const peak = m.agg === 'max' && m.key === 'cpuPeak' && s.cpuMax != null ? s.cpuMax : v;
      r._s[m.key] = (r._s[m.key] || 0) + v * w;
      r._w = r._w || {};
      r._w[m.key] = (r._w[m.key] || 0) + w;
      r._m[m.key] = Math.max(r._m[m.key] ?? -Infinity, peak);
    }
  }
  return rows.map(({ t, n, _s, _m, _w }) => {
    const row = { t, n };
    for (const m of METRICS) {
      if (!n || _m[m.key] == null) { row[m.key] = null; continue; }
      const v = m.agg === 'max' ? _m[m.key] : _s[m.key] / _w[m.key];
      const f = 10 ** m.digits;
      row[m.key] = Math.round(v * f) / f;
    }
    return row;
  });
}

/** Split interval rows into local days. */
export function byDay(rows, tz) {
  const days = [];
  let cur = null;
  for (const r of rows) {
    const w = wall(r.t, tz);
    const key = dayKey(w);
    if (!cur || cur.key !== key) { cur = { key, w, rows: [] }; days.push(cur); }
    cur.rows.push({ ...r, w });
  }
  if (days.length > LIMITS.maxDays) throw new RangeError(`That is ${days.length} days; the limit is ${LIMITS.maxDays} (one sheet per day).`);
  return days;
}

/** Summary of one day (or the whole period): averages, peaks and when the CPU peak happened. */
export function summarize(rows) {
  const have = rows.filter((r) => r.n);
  const avg = (k) => { const v = have.filter((r) => r[k] != null); return v.length ? v.reduce((a, r) => a + r[k] * r.n, 0) / v.reduce((a, r) => a + r.n, 0) : null; };
  const max = (k) => { const v = have.filter((r) => r[k] != null); return v.length ? Math.max(...v.map((r) => r[k])) : null; };
  const peakRow = have.reduce((b, r) => (r.cpuPeak != null && (!b || r.cpuPeak > b.cpuPeak) ? r : b), null);
  return {
    samples: have.reduce((a, r) => a + r.n, 0),
    intervals: rows.length, covered: have.length,
    cpu: avg('cpu'), cpuPeak: max('cpuPeak'), cpuPeakAt: peakRow?.t ?? null,
    asp: avg('asp'), aspMax: max('asp'), aspLast: [...have].reverse().find((r) => r.asp != null)?.asp ?? null,
    active: avg('active'), activePeak: max('active'),
    batch: avg('batch'), interactive: avg('interactive'),
    msgw: max('msgw'), replies: max('replies'),
    tempGB: avg('tempGB'), diskBusy: avg('diskBusy'),
    diskHigh: avg('diskHigh'), diskHighPeak: max('diskHigh'), mchFaults: avg('mchFaults'), userFaults: avg('userFaults'), userFaultsPeak: max('userFaults'),
  };
}

// ---------- demo history ----------
// Deterministic, so the same period always gives the same numbers: values come from
// hashes of the time, not from Math.random.
function hash(n) {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
const lerp = (a, b, f) => a + (b - a) * f;
const smooth = (f) => f * f * (3 - 2 * f);
/** Smooth noise in [-1, 1] that changes over `period` ms. */
function noise(t, period, seed) {
  const i = Math.floor(t / period), f = (t - i * period) / period;
  return lerp(hash(i * 7919 + seed), hash((i + 1) * 7919 + seed), smooth(f)) * 2 - 1;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const bell = (h, a, b) => (h < a || h >= b ? 0 : Math.sin(((h - a) / (b - a)) * Math.PI));

/** The demo partition's history, one sample every stepMs, in the shape the server records. */
export function demoSamples(from, to, { stepMs = 5 * MIN, tz = 'UTC' } = {}) {
  const out = [];
  const anchor = Date.UTC(2026, 5, 7, 18); // a Sunday cleanup, for the weekly storage sawtooth
  for (let t = Math.ceil(from / stepMs) * stepMs; t < to; t += stepMs) {
    const w = wall(t, tz);
    const h = w.h + w.mi / 60;
    const workday = w.wd >= 1 && w.wd <= 5;
    const dayIndex = Math.floor((t + tzOffset(t, tz)) / DAY);
    const monthEnd = w.d >= 28;
    const batchWin = h >= 1 && h < 3.5;
    const business = workday ? bell(h, 7.5, 18.5) : 0.15 * bell(h, 9, 15);

    let cpu = 14 + 5 * noise(t, 3 * HOUR, 11) + 40 * business + (workday && h >= 12 && h < 13 ? -7 : 0);
    if (batchWin) cpu += (workday ? 56 : 38) * bell(h, 0.9, 3.6) + 10;
    if (monthEnd && workday) cpu += 9 * business;
    // A few unplanned bursts: about one hour in twenty.
    const hourIdx = Math.floor(t / HOUR);
    if (hash(hourIdx * 31 + 5) < 0.05 && !batchWin) cpu += 22 * bell((t % HOUR) / HOUR, 0, 1);
    cpu += 3.5 * noise(t, 10 * MIN, 23) + 2 * (hash(Math.floor(t / MIN)) - 0.5);
    cpu = clamp(cpu, 3, 99);

    const weeks = (t - anchor) / (7 * DAY);
    const intoWeek = weeks - Math.floor(weeks);
    const asp = clamp(75.1 + 0.18 * Math.floor(weeks) + 0.75 * intoWeek + (batchWin ? 0.22 * bell(h, 0.9, 3.6) : 0) + 0.02 * noise(t, HOUR, 7), 40, 99);

    const interactive = Math.max(0, Math.round(3 + 46 * business + 4 * noise(t, 40 * MIN, 41)));
    const batch = Math.max(0, Math.round(1 + (batchWin ? 6 : 0) + 3 * business + 1.4 * noise(t, 30 * MIN, 43)));
    const active = Math.round(212 + 64 * business + (batchWin ? 22 : 0) + interactive * 0.4 + 5 * noise(t, 20 * MIN, 47));

    // On some days a job stops on a message for a while.
    let msgw = 0, replies = 0;
    const inc = hash(dayIndex * 13 + 3);
    if (inc < 0.4) {
      const at = 8.5 + hash(dayIndex * 17 + 1) * 9, len = 0.3 + hash(dayIndex * 19 + 2) * 1.4;
      if (h >= at && h < at + len) { msgw = 1; replies = 1; }
      if (inc < 0.1 && h >= at + 0.2 && h < at + len * 0.6) msgw = 2;
    }
    const tempGB = 13.8 + cpu * 0.11 + batch * 0.7 + 0.6 * noise(t, 2 * HOUR, 53);
    const diskBusy = clamp(2.5 + cpu * 0.16 + (batchWin ? 14 * bell(h, 0.9, 3.6) : 0) + 1.5 * noise(t, 15 * MIN, 59), 0.5, 80);

    const diskHigh = clamp(diskBusy * 1.7 + 4 + 3 * noise(t, 10 * MIN, 61), diskBusy, 95);
    // Page faults per second. The machine pool stays low; user pools fault more as work grows.
    const mchFaults = clamp(1.2 + cpu * 0.03 + 0.8 * noise(t, 20 * MIN, 67) + (batchWin ? 9 * bell(h, 0.9, 3.6) : 0), 0.1, 40);
    const userFaults = clamp(18 + cpu * 1.6 + interactive * 0.9 + (batchWin ? 90 * bell(h, 0.9, 3.6) : 0) + 12 * noise(t, 15 * MIN, 71), 2, 900);

    // Interactive work: its share of CPU, and the response time per transaction (seconds).
    const cpuInt = clamp(interactive * 0.32 + 1.2 * noise(t, 20 * MIN, 73), 0, cpu * 0.6);
    const rsp = interactive > 2 ? clamp(0.12 + cpu * 0.0035 + (cpu > 80 ? (cpu - 80) * 0.02 : 0) + 0.04 * noise(t, 15 * MIN, 79), 0.05, 5) : null;

    out.push({ t, cpu: +cpu.toFixed(1), cpuInt: +cpuInt.toFixed(1), rsp: rsp == null ? null : +rsp.toFixed(3), asp: +asp.toFixed(2), active, batch, interactive, msgw, replies, tempGB: +tempGB.toFixed(2), diskBusy: +diskBusy.toFixed(1),
      diskHigh: +diskHigh.toFixed(1), mchFaults: +mchFaults.toFixed(1), userFaults: +userFaults.toFixed(1) });
  }
  return out;
}

/** The raw sample step to use for a report interval. */
export const rawStep = (stepMs) => clamp(Math.round(stepMs / 12 / MIN) * MIN, MIN, 5 * MIN);
