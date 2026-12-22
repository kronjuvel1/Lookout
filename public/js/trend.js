// Trends longer than the 24 hours Lookout for i keeps itself: 7, 14 and 30 days, read from
// Prometheus (which scraped Lookout for i while it ran) on a live server, or made up in the demo.
// Both come back in the same shape as engine.series(), so the Trends page draws them the same way.
import { MIN, DAY } from './time.js';

export const LONG_RANGES = { '7d': 7 * DAY, '14d': 14 * DAY, '30d': 30 * DAY };
const BUCKETS = 120;

/** The width of one chart point for a range: about 120 points, in whole minutes. */
export const trendStep = (rangeMs) => Math.max(MIN, Math.round(rangeMs / BUCKETS / MIN) * MIN);

/**
 * Fold raw samples ({ t, cpu, asp, active, msgw, replies }) into windows of stepMs, labelled by
 * their start, as Prometheus returns them. A figure with no reading in a window stays null.
 * @param {any[]} samples
 * @param {number} from
 * @param {number} stepMs
 */
export function bucket(samples, from, stepMs) {
  const by = new Map();
  const avg = (o, k, v) => { if (v == null) return; o[`${k}N`] = (o[`${k}N`] || 0) + 1; o[`${k}S`] = (o[`${k}S`] || 0) + v; };
  const max = (o, k, v) => { if (v != null) o[k] = o[k] == null ? v : Math.max(o[k], v); };
  for (const s of samples) {
    const t = from + Math.floor((s.t - from) / stepMs) * stepMs;
    if (!by.has(t)) by.set(t, { t, n: 0 });
    const o = by.get(t);
    o.n++;
    avg(o, 'cpu', s.cpu); max(o, 'cpuMax', s.cpu); avg(o, 'asp', s.asp); avg(o, 'active', s.active);
    max(o, 'msgw', s.msgw); max(o, 'replies', s.replies);
  }
  const mean = (o, k) => (o[`${k}N`] ? o[`${k}S`] / o[`${k}N`] : null);
  return [...by.values()].sort((a, b) => a.t - b.t).map((o) => ({ t: o.t, n: o.n, cpu: mean(o, 'cpu'), cpuMax: o.cpuMax ?? null, asp: mean(o, 'asp'), active: mean(o, 'active'), msgw: o.msgw ?? null, replies: o.replies ?? null }));
}

/**
 * Windows (labelled by their start) to the chart's shape: points at each window's end, the
 * stretches with nothing recorded, and when the readings begin.
 * @param {any[]} rows
 * @param {{ from: number, to: number, stepMs: number, source: string }} o
 */
export function longSeries(rows, { from, to, stepMs, source }) {
  const points = rows.filter((r) => r.asp != null || r.cpu != null || r.active != null).map((r) => ({
    t: r.t + stepMs, cpu: r.cpu ?? null, cpuMax: r.cpuMax ?? r.cpu ?? null, asp: r.asp ?? null,
    active: r.active == null ? null : Math.round(r.active), msgw: r.msgw ?? null, replies: r.replies ?? null,
  }));
  const gaps = [];
  for (let i = 1; i < points.length; i++) {
    if (points[i].t - points[i - 1].t > 1.5 * stepMs) gaps.push({ from: points[i - 1].t, to: points[i].t - stepMs, why: 'none' });
  }
  if (points.length && to - points.at(-1).t > 2 * stepMs) gaps.push({ from: points.at(-1).t, to, why: 'none' });
  return { range: to - from, step: stepMs, source, oldest: points[0] ? points[0].t - stepMs : null, points, gaps, collector: [] };
}
