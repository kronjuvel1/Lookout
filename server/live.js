// The fast lane: CPU, jobs in the system, system ASP and temporary storage, read about every
// second while someone has the dashboard open, and pushed to the browser as they arrive.
//
// It is kept apart from the regular collection (server.js), which still reads everything every
// COLLECT_INTERVAL_MS for history, alerts, reports and Prometheus whether or not anyone watches:
// - Only while watched. With no stream open it reads nothing; a minute later it closes its
//   connection, so an unwatched production system carries no extra load at all.
// - Its own connection. IBM i keeps elapsed statistics per connection (each one is its own
//   QZDASOINIT job), so the fast lane's one-second baseline never shortens the regular
//   collection's interval, and the reverse.
// - One light query. SYSTEM_STATUS only (about 50 ms on an idle system), never the job,
//   message, queue or disk lists.
// - A ceiling on its own load. If a reading starts taking longer, the lane slows down so its
//   database job is busy at most MAX_BUSY of the time, and backs off further after failures.
// - Measured. Every 30 s it asks the IBM i how much CPU its own database job has used, so the
//   dashboard can show what the live readings cost rather than an estimate.

/** Fields of status a fast reading carries. The rest (batch and interactive job counts, interactive CPU, response time) need the job list. */
export const LIVE_FIELDS = ['cpuPct', 'cpuSpanSec', 'totalJobs', 'activeJobs', 'activeThreads', 'aspUsedPct', 'aspTotalGB', 'tempStorageMB'];

import { createLiveSource } from './collector.js';
import { QUERIES, FALLBACKS, mapSnapshot, resetFor } from './queries.js';

export const MIN_INTERVAL_MS = 1000;
const MAX_BUSY = 0.1; // the lane's database job is busy at most 10% of the time
const MAX_BACKOFF_MS = 30000;
const COST_EVERY_MS = 30000;
const MAX_VIEWERS = 50;

/**
 * @param {object} o
 * @param {(opts: { measureCost: boolean }) => Promise<{ status: object, cpus?: number, ms?: number, jobCpuMs?: number | null }>} o.read
 *   one light reading; with measureCost, also the CPU milliseconds the reading's own job has used so far
 * @param {() => Promise<void>} [o.close] close the lane's connection
 * @param {number} o.intervalMs pause between the end of one reading and the start of the next; 0 turns the lane off
 * @param {number} [o.idleCloseMs] close the connection this long after the last viewer leaves
 * @param {{ info: Function, warn: Function }} o.log
 * @param {() => number} [o.now]
 */
export function createFastLane({ read, close = async () => {}, intervalMs, idleCloseMs = 60000, log, now = () => Date.now() }) {
  const on = intervalMs > 0;
  const base = on ? Math.max(MIN_INTERVAL_MS, intervalMs) : 0;
  const viewers = new Set();
  let timer = null, idleTimer = null, running = false, gen = 0;
  let failures = 0, lastError = null, lastFailure = null, lastReading = null;
  const recent = []; // ms of the last 20 readings
  const stats = { reads: 0, errors: 0 };
  // The lane's own database job: CPU used, sampled every COST_EVERY_MS while it runs.
  let costMark = null, lastCostAt = -Infinity, cost = null; // cost: { cpuMs, overMs, at }
  let cpus = 1;

  const avgMs = () => (recent.length ? recent.reduce((a, v) => a + v, 0) / recent.length : 0);
  // The pause before the next reading: the configured one, longer if readings got slow, longer still after failures.
  const pauseMs = () => {
    const slow = avgMs() * (1 - MAX_BUSY) / MAX_BUSY;
    const p = Math.max(base, slow);
    return failures ? Math.min(MAX_BACKOFF_MS, p * 2 ** failures) : p;
  };

  function emit(type, data) {
    for (const fn of viewers) { try { fn(type, data); } catch {} }
  }

  async function step(g) {
    if (g !== gen) return;
    const measureCost = now() - lastCostAt >= COST_EVERY_MS;
    const t0 = performance.now();
    try {
      const r = await read({ measureCost });
      const ms = r.ms ?? performance.now() - t0;
      recent.push(ms); if (recent.length > 20) recent.shift();
      stats.reads++;
      if (failures) log.info('live readings working again');
      failures = 0; lastError = null;
      if (r.cpus) cpus = r.cpus;
      if (measureCost && Number.isFinite(r.jobCpuMs)) {
        const t = now();
        if (costMark && r.jobCpuMs >= costMark.cpuMs) cost = { cpuMs: r.jobCpuMs - costMark.cpuMs, overMs: t - costMark.t, at: t };
        costMark = { cpuMs: r.jobCpuMs, t }; lastCostAt = t;
      }
      const status = Object.fromEntries(LIVE_FIELDS.filter((k) => k in r.status).map((k) => [k, r.status[k]]));
      lastReading = { t: now(), status, ms: +ms.toFixed(1) };
      if (g === gen) emit('reading', { ...lastReading, lane: state() });
    } catch (e) {
      stats.errors++; failures++;
      lastError = { t: now(), message: e.message };
      lastFailure = lastError; // kept after readings work again, so Collector health can say why one failed
      costMark = null; // a failed reading usually means a new connection, and a new job
      if (failures === 1) log.warn('live reading failed; slowing down until it works again', { error: e.message });
      if (g === gen) emit('lane', state());
    }
    if (g === gen && viewers.size) timer = setTimeout(() => step(g), pauseMs());
  }

  function start() {
    if (!on || running) return;
    clearTimeout(idleTimer); idleTimer = null;
    running = true;
    const g = ++gen;
    log.info('live readings started', { intervalMs: base });
    step(g);
  }

  function stop() {
    if (!running) return;
    running = false; gen++; clearTimeout(timer);
    log.info('live readings paused: nobody is watching');
    // Keep the connection a little while, for a page reload or a quick switch between tabs.
    idleTimer = setTimeout(() => { idleTimer = null; costMark = null; close().catch(() => {}); }, idleCloseMs);
    idleTimer.unref?.();
  }

  /**
   * Start receiving readings. Returns a function that stops them, or null when the lane is full.
   * @param {(type: 'reading' | 'lane', data: any) => void} fn
   */
  function watch(fn) {
    if (viewers.size >= MAX_VIEWERS) return null;
    viewers.add(fn);
    if (lastReading && running) fn('reading', { ...lastReading, lane: state() });
    start();
    return () => { viewers.delete(fn); if (!viewers.size) stop(); };
  }

  /** What the lane is doing and what it costs, for the dashboard, Collector health and /metrics. */
  function state() {
    const avg = avgMs(), pause = on ? pauseMs() : 0;
    return {
      enabled: on, running, viewers: viewers.size,
      intervalMs: base, // as configured (at least 1 s)
      everyMs: on ? Math.round(pause + avg) : 0, // a reading every this long, as it actually runs
      slowed: on && pause > base, failures, lastError, lastFailure,
      lastMs: recent.length ? +recent.at(-1).toFixed(1) : null, avgMs: recent.length ? +avg.toFixed(1) : null,
      busyShare: on && recent.length ? +(avg / (pause + avg)).toFixed(4) : null, // share of the time its database job is busy
      // CPU the lane's own database job used, measured on the IBM i: ms over a window, and the share of the partition.
      cost: cost ? { cpuMs: cost.cpuMs, overMs: cost.overMs, at: cost.at, partitionShare: +(cost.cpuMs / cost.overMs / cpus).toFixed(5) } : null,
      reads: stats.reads, errors: stats.errors,
    };
  }

  async function shutdown() {
    gen++; running = false; clearTimeout(timer); clearTimeout(idleTimer);
    viewers.clear();
    await close().catch(() => {});
  }

  return { watch, state, shutdown, get enabled() { return on; } };
}

// CPU milliseconds used so far by the job that runs this statement: the lane's own QZDASOINIT job.
export const OWN_CPU_SQL = 'SELECT V_CPU_USED AS CPU_MS FROM TABLE(QSYS2.GET_JOB_INFO(QSYS2.JOB_NAME)) X';

/**
 * The fast lane's reader on a live IBM i: its own connection, the system query alone, with the
 * regular collector's baseline reset, reconnects, wall-clock time limit and error messages.
 * @param {object} o
 * @param {{ connect: (cs: string) => Promise<any> }} o.odbc
 * @param {string} o.connectionString
 * @param {number} o.queryTimeoutMs
 * @param {{ info: Function, warn: Function }} o.log
 */
export function createLiveReader({ odbc, connectionString, queryTimeoutMs, log }) {
  // The collector runs every entry of this object on each call, so the CPU check is added only on
  // the readings that measure the cost.
  /** @type {Record<string, string>} */
  const Q = { system: QUERIES.system };
  let costRefused = false;
  const src = createLiveSource({
    odbc, connectionString, queryTimeoutMs, log,
    queries: { QUERIES: Q, OPTIONAL: new Set(['cost']), FALLBACKS: { system: FALLBACKS.system }, mapSnapshot: (rows, o) => ({ ...mapSnapshot(rows, o), cpuMs: rows.cost?.[0]?.CPU_MS }), resetFor },
  });
  async function read({ measureCost }) {
    if (measureCost && !costRefused) Q.cost = OWN_CPU_SQL;
    try {
      const r = await src.source();
      if (r.queryErrors.cost) { costRefused = true; log.info('live readings: cannot measure their own CPU', { error: r.queryErrors.cost }); }
      const cpuMs = r.snapshot.cpuMs;
      return { status: r.snapshot.status, cpus: r.snapshot.system.cpus, ms: r.timings.system, jobCpuMs: cpuMs == null ? null : Number(cpuMs) };
    } finally { delete Q.cost; }
  }
  return { read, close: src.close };
}

/** The fast lane's reader in demo mode: the simulated system's next reading. */
export function demoReader(demo) {
  return {
    async read() { const t0 = performance.now(); const r = await demo.source(); return { status: r.snapshot.status, cpus: r.snapshot.system.cpus, ms: performance.now() - t0 }; },
    close: async () => {},
  };
}
