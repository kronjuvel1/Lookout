// The monitoring engine. It runs a collection, keeps history, evaluates alert rules and
// tracks its own service level. The Node server runs it against a real IBM i; the browser
// runs the same code against demo data, so both behave the same way.
import { RULES } from './rules.js';

import { MIN, HOUR } from './time.js';
export const RANGES = { '1h': HOUR, '6h': 6 * HOUR, '24h': 24 * HOUR };
export const SLO = {
  windowMs: 24 * HOUR,
  availabilityTarget: 0.99, // 99% of collections succeed
  latencyMs: 2000,
  latencyTarget: 0.95, // 95% of collections finish within 2 s
};
export const DURATION_BUCKETS = [0.1, 0.25, 0.5, 1, 2, 5, 10]; // seconds, for the Prometheus histogram

const perf = () => (globalThis.performance ? performance.now() : Date.now());

/**
 * @param {object} o
 * @param {() => Promise<any>} [o.source] returns { snapshot, timings, queryErrors, queryFallbacks }
 * @param {() => number} [o.now]
 * @param {string} [o.version]
 * @param {number} [o.historyMs]
 * @param {(kind: 'point' | 'run', row: object) => void} [o.onRecord] called with each new history point
 *   and collection run, so the server can keep them on disk (server/history-store.js)
 */
export function createEngine({ source, now = () => Date.now(), version = 'dev', historyMs = 24 * HOUR, onRecord } = {}) {
  const startedAt = now();
  const history = []; // { t, cpu, asp, active, msgw, replies }
  const runs = []; // { t, ok, ms }
  const active = new Map(); // alert key -> alert
  let resolved = [];
  let latest = null, up = false, lastSuccess = null, lastError = null, queryMs = {}, queryErrors = {}, queryFallbacks = {};
  // Cumulative counters for /metrics. These only ever go up, as Prometheus expects.
  const counters = { ok: 0, error: 0, sumSeconds: 0, buckets: DURATION_BUCKETS.map(() => 0) };

  const prune = (arr, keepMs) => { const cut = now() - keepMs; while (arr.length && arr[0].t < cut) arr.shift(); };

  // A reading whose query failed, or whose elapsed figures cover no interval yet, is kept as null
  // ("no data"), never as 0: an empty list from a refused query is not "nothing waiting".
  function record(s, t, failed = {}) {
    const disks = (s.disks || []).filter((d) => d.busyPct != null);
    const busy = disks.length ? disks.reduce((a, d) => a + d.busyPct, 0) / disks.length : null;
    const high = disks.length ? Math.max(...disks.map((d) => d.busyPct)) : null;
    // Pool 1 is the machine pool; the rest (*BASE, *INTERACT, *SPOOL, shared and private pools) are user pools.
    const pools = s.pools || [], mch = pools.find((p) => p.id === 1 || p.name === '*MACHINE');
    const user = pools.filter((p) => p !== mch);
    const point = {
      t, cpu: s.status.cpuPct ?? null, asp: s.status.aspUsedPct, active: s.status.activeJobs,
      msgw: failed.jobs ? null : s.jobs.filter((j) => j.status === 'MSGW').length,
      replies: failed.messages ? null : s.messages.filter((m) => m.needsReply).length,
      // Kept for reports.
      batch: s.status.batchRunning, interactive: s.status.interactiveJobs,
      tempGB: s.status.tempStorageMB != null ? +(s.status.tempStorageMB / 1024).toFixed(2) : null,
      diskBusy: busy == null ? null : +busy.toFixed(1),
      diskHigh: high == null ? null : +high.toFixed(1),
      cpuInt: s.status.interactiveCpuPct ?? null,
      rsp: s.status.responseSec ?? null,
      mchFaults: mch ? mch.faults ?? null : null,
      userFaults: user.length && user.every((p) => p.faults != null) ? +user.reduce((a, p) => a + p.faults, 0).toFixed(1) : null,
    };
    history.push(point);
    onRecord?.('point', point);
    prune(history, historyMs);
  }

  // A rule whose query failed this time has no data, not good data: keep its alerts as they are
  // instead of resolving them. (An optional query that fails returns an empty list.)
  // A rule can need several parts (a query, or a figure that has no reading yet).
  function evaluate(ctx, t, onlyDown = false, failed = {}) {
    const rules = RULES.filter((r) => (onlyDown ? r.when === 'down' : ![r.needs || []].flat().some((n) => failed[n])));
    const evaluated = new Set(rules.map((r) => r.name));
    const seen = new Set();
    for (const rule of rules) {
      for (const m of rule.match(ctx)) {
        const key = `${rule.name}|${m.id}`;
        seen.add(key);
        let a = active.get(key);
        if (!a) {
          a = { key, name: rule.name, severity: rule.severity, expr: rule.expr, forMs: rule.forMs, labels: m.labels || {}, since: t, state: 'pending' };
          active.set(key, a);
        }
        a.summary = m.summary; a.value = m.value;
        if (a.state === 'pending' && t - a.since >= rule.forMs) { a.state = 'firing'; a.startsAt = t; }
      }
    }
    for (const [key, a] of active) {
      if (!evaluated.has(a.name) || seen.has(key)) continue;
      active.delete(key);
      if (a.state === 'firing') resolved.unshift({ ...a, state: 'resolved', endsAt: t });
    }
    resolved = resolved.filter((a) => a.endsAt > t - 24 * HOUR).slice(0, 100);
  }

  function addRun(run) { runs.push(run); onRecord?.('run', run); }

  function countRun(ok, ms) {
    if (ok) counters.ok++; else counters.error++;
    const s = ms / 1000;
    counters.sumSeconds += s;
    DURATION_BUCKETS.forEach((b, i) => { if (s <= b) counters.buckets[i]++; });
  }

  async function collect() {
    const t = now();
    const start = perf();
    try {
      const r = await source();
      const ms = r.durationMs ?? perf() - start;
      latest = r.snapshot; up = true; lastSuccess = t; queryMs = r.timings || {}; queryErrors = r.queryErrors || {}; queryFallbacks = r.queryFallbacks || {};
      addRun({ t, ok: true, ms });
      countRun(true, ms);
      const failed = missingParts(latest, queryErrors);
      record(latest, t, failed);
      evaluate({ s: latest, up: true }, t, false, failed);
    } catch (e) {
      const ms = perf() - start;
      up = false; lastError = { t, message: e.message };
      addRun({ t, ok: false, ms });
      countRun(false, ms);
      evaluate({ s: latest, up: false }, t, true);
      throw e;
    } finally {
      prune(runs, SLO.windowMs);
    }
  }

  /** Failed queries, plus the elapsed figures that have no reading this time (see server/queries.js). */
  function missingParts(s, errors) {
    const out = { ...errors };
    if (s.status.cpuPct == null) out.cpu = 'no CPU reading yet';
    if (s.disks?.some((d) => d.busyPct == null)) out.diskBusy = 'no disk busy reading yet';
    return out;
  }

  function alerts() {
    const list = [...active.values()];
    const bySeverity = (a, b) => (a.severity === b.severity ? a.since - b.since : a.severity === 'critical' ? -1 : 1);
    return {
      source: 'built-in',
      firing: list.filter((a) => a.state === 'firing').sort(bySeverity),
      pending: list.filter((a) => a.state === 'pending').sort(bySeverity),
      resolved,
    };
  }

  function health() {
    const total = runs.length;
    const ok = runs.filter((r) => r.ok).length;
    const fast = runs.filter((r) => r.ok && r.ms <= SLO.latencyMs).length;
    const availability = total ? ok / total : 1;
    const latency = total ? fast / total : 1;
    // Share of the error budget still left: 1 = untouched, 0 = spent.
    const budget = (actual, target) => Math.max(0, Math.min(1, 1 - (1 - actual) / (1 - target)));
    const sorted = runs.filter((r) => r.ok).map((r) => r.ms).sort((a, b) => a - b);
    const q = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
    return {
      version, startedAt, up, lastSuccess, lastError, queryMs, queryErrors, queryFallbacks,
      collections: total, failures: total - ok,
      availability, latency,
      availabilityBudget: budget(availability, SLO.availabilityTarget),
      latencyBudget: budget(latency, SLO.latencyTarget),
      p50: q(0.5), p95: q(0.95), p99: q(0.99),
      slo: SLO,
    };
  }

  // Stretches with no readings, and why: 'off' when no collection ran at all (the server was not
  // running), 'unreachable' when collections ran and failed (the IBM i could not be read).
  // A gap is a step more than three times the usual one, and at least a minute.
  function gaps(start, end) {
    const pts = history.filter((p) => p.t >= start);
    const ts = [start, ...pts.map((p) => p.t), end];
    const steps = pts.slice(1).map((p, i) => p.t - pts[i].t).sort((a, b) => a - b);
    const limit = Math.max(MIN, 3 * (steps[Math.floor(steps.length / 2)] || 0));
    const out = [];
    for (let i = 1; i < ts.length; i++) {
      const from = ts[i - 1], to = ts[i];
      if (to - from <= limit) continue;
      const tried = runs.filter((r) => r.t > from && r.t < to);
      const failed = tried.filter((r) => !r.ok).length;
      out.push({ from, to, why: failed ? 'unreachable' : 'off', failed });
    }
    return out;
  }

  // Averages (or maxima) per time bucket, for charts.
  function series(rangeMs, buckets = 120) {
    const end = now(), start = end - rangeMs, step = rangeMs / buckets;
    // Null readings are left out of each bucket; a bucket with none of a figure has null for it.
    const max = (a, v) => (v == null ? a : a == null ? v : Math.max(a, v));
    const b = Array.from({ length: buckets }, (_, i) => ({ t: start + (i + 1) * step, n: 0, nCpu: 0, cpu: 0, cpuMax: null, asp: 0, active: 0, msgw: null, replies: null }));
    for (const p of history) {
      if (p.t < start) continue;
      const x = b[Math.min(buckets - 1, Math.floor((p.t - start) / step))];
      x.n++; x.asp += p.asp; x.active += p.active;
      if (p.cpu != null) { x.nCpu++; x.cpu += p.cpu; x.cpuMax = max(x.cpuMax, p.cpu); }
      x.msgw = max(x.msgw, p.msgw); x.replies = max(x.replies, p.replies);
    }
    const r = Array.from({ length: buckets }, (_, i) => ({ t: start + (i + 1) * step, n: 0, worst: 0, fails: 0, slow: 0 }));
    for (const run of runs) {
      if (run.t < start) continue;
      const x = r[Math.min(buckets - 1, Math.floor((run.t - start) / step))];
      x.n++; if (!run.ok) x.fails++; else { x.worst = Math.max(x.worst, run.ms); if (run.ms > SLO.latencyMs) x.slow++; }
    }
    return {
      range: rangeMs,
      gaps: gaps(start, end),
      source: 'lookout',
      points: b.filter((x) => x.n).map((x) => ({ t: x.t, cpu: x.nCpu ? x.cpu / x.nCpu : null, cpuMax: x.cpuMax, asp: x.asp / x.n, active: Math.round(x.active / x.n), msgw: x.msgw, replies: x.replies })),
      collector: r.filter((x) => x.n).map((x) => ({ t: x.t, worstMs: x.worst, fails: x.fails, slow: x.slow, n: x.n })),
    };
  }

  function snapshot() {
    if (!latest) return null;
    const recent = history.filter((p) => p.t >= now() - 10 * MIN && p.cpu != null).map((p) => ({ t: p.t, v: p.cpu }));
    return { ...latest, stale: !up, cpuHistory: recent, alerts: alerts(), health: health() };
  }

  // Demo only: start with a day of believable history instead of an empty screen.
  function seed({ points = [], runs: seededRuns = [], alerts: seededAlerts = [], resolved: seededResolved = [] }) {
    history.push(...points);
    runs.push(...seededRuns);
    for (const r of seededRuns) countRun(r.ok, r.ms);
    for (const a of seededAlerts) active.set(a.key, a);
    resolved = [...seededResolved];
  }

  // Server only: put back the history kept from before a restart (from disk or Prometheus), oldest first.
  // Readings older than the history window are dropped. The Prometheus counters are not replayed:
  // they count this process's collections, and Prometheus treats their reset to zero as a restart.
  function restore({ points = [], runs: oldRuns = [] }) {
    const firstPoint = history[0]?.t ?? Infinity, firstRun = runs[0]?.t ?? Infinity;
    history.unshift(...points.filter((p) => p.t < firstPoint).sort((a, b) => a.t - b.t));
    runs.unshift(...oldRuns.filter((r) => r.t < firstRun).sort((a, b) => a.t - b.t));
    prune(history, historyMs);
    prune(runs, SLO.windowMs);
  }

  /** Raw history between from and to, for reports. */
  const samples = (from, to) => history.filter((p) => p.t >= from && p.t < to);
  const oldest = () => history[0]?.t ?? null;

  const state = () => ({ latest, up, lastSuccess, lastError, queryMs, queryErrors, queryFallbacks, counters, startedAt, version, alerts: alerts() });

  return { collect, snapshot, series, health, alerts, seed, restore, state, samples, oldest };
}
