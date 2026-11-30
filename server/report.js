// Reports: GET /api/report (a file) and GET /api/report/data (JSON for the dashboard).
//
// Where the history comes from, in order:
//   1. Demo mode: generated history (series.js demoSamples), any period.
//   2. PROMETHEUS_URL set: Prometheus, which keeps weeks of what Lookout exports.
//   3. Otherwise: Lookout's own memory, which holds the last 24 hours.
import { deflateRawSync } from 'node:zlib';
import { demoSamples, rawStep, periodRange, PERIODS, INTERVALS, LIMITS, validTimeZone, alignDown } from '../public/js/report/series.js';
import { makeReport } from '../public/js/report/build.js';

const SERVER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// PromQL for each sample field. ${s} is the range, e.g. 3600s. max() folds away labels.
const PROM = {
  cpu: (s) => `max(avg_over_time(ibmi_cpu_utilization_percent[${s}]))`,
  cpuMax: (s) => `max(max_over_time(ibmi_cpu_utilization_percent[${s}]))`,
  asp: (s) => `max(avg_over_time(ibmi_system_asp_used_percent[${s}]))`,
  active: (s) => `max(avg_over_time(ibmi_active_jobs[${s}]))`,
  batch: (s) => `max(avg_over_time(ibmi_batch_jobs_running[${s}]))`,
  interactive: (s) => `max(avg_over_time(ibmi_interactive_jobs[${s}]))`,
  msgw: (s) => `max(max_over_time(ibmi_jobs_msgw[${s}]))`,
  replies: (s) => `max(max_over_time(ibmi_messages_waiting_reply[${s}]))`,
  tempGB: (s) => `max(avg_over_time(ibmi_temporary_storage_bytes[${s}])) / 1073741824`,
  diskBusy: (s) => `avg(avg_over_time(ibmi_disk_busy_percent[${s}]))`,
  n: (s) => `max(count_over_time(ibmi_cpu_utilization_percent[${s}]))`,
};
const MAX_POINTS = 10000; // Prometheus refuses more than 11,000 points per series

export function createReports({ engine, live, prometheusUrl, version, log, fetchImpl = fetch }) {
  const prom = prometheusUrl?.replace(/\/$/, '');

  async function fromPrometheus(from, to, stepMs) {
    const step = Math.round(stepMs / 1000);
    const byT = new Map();
    // Prometheus timestamps mark the END of each window; our rows are labelled by their start.
    for (let start = from + stepMs; start <= to; start += MAX_POINTS * stepMs) {
      const end = Math.min(to, start + (MAX_POINTS - 1) * stepMs);
      await Promise.all(Object.entries(PROM).map(async ([key, q]) => {
        const url = `${prom}/api/v1/query_range?${new URLSearchParams({ query: q(`${step}s`), start: start / 1000, end: end / 1000, step })}`;
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(20000), headers: { accept: 'application/json' } });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body.status !== 'success') throw new Error(`Prometheus: ${body.error || `HTTP ${res.status}`}`);
        for (const [ts, v] of body.data.result[0]?.values || []) {
          const t = Math.round(ts * 1000) - stepMs;
          if (!byT.has(t)) byT.set(t, { t });
          const num = Number(v);
          if (Number.isFinite(num)) byT.get(t)[key] = num;
        }
      }));
    }
    return [...byT.values()].filter((s) => s.n > 0).sort((a, b) => a.t - b.t);
  }

  /** Raw samples for a period, and where they came from. */
  async function samples({ from, to, stepMs, tz }) {
    if (!live) return { source: 'demo', samples: demoSamples(from, to, { stepMs: rawStep(stepMs), tz }) };
    if (prom) return { source: 'prometheus', samples: await fromPrometheus(alignDown(from, stepMs, tz), to, stepMs) };
    return { source: 'memory', samples: engine.samples(from, to), oldest: engine.oldest() };
  }

  /** Read and check the query string. Throws RangeError with a message for the user. */
  function parse(url) {
    const q = url.searchParams;
    const tz = q.get('tz') || SERVER_TZ;
    if (!validTimeZone(tz)) throw new RangeError(`Unknown time zone "${tz}".`);
    const period = q.get('period') || (q.get('from') ? 'custom' : '7d');
    if (!PERIODS.some((p) => p.key === period)) throw new RangeError(`period must be one of ${PERIODS.map((p) => p.key).join(', ')}.`);
    const minutes = Number(q.get('interval') || 60);
    const stepMs = minutes * 60e3;
    if (!INTERVALS.some((i) => i.ms === stepMs)) throw new RangeError(`interval must be one of ${INTERVALS.map((i) => i.ms / 60e3).join(', ')} (minutes).`);
    const format = q.get('format') || 'xlsx';
    if (!['xlsx', 'csv'].includes(format)) throw new RangeError('format must be xlsx or csv.');
    const { from, to } = periodRange(period, { tz, fromDate: q.get('from'), toDate: q.get('to') });
    if ((to - from) / stepMs > LIMITS.maxRows) throw new RangeError(`That is more than ${LIMITS.maxRows} rows; choose a longer interval or a shorter period.`);
    return { tz, period, stepMs, format, from, to };
  }

  async function handle(req, url, res, send) {
    let p;
    try { p = parse(url); } catch (e) { return send(res, 400, JSON.stringify({ error: e.message }), 'application/json'); }
    const t0 = performance.now();
    try {
      const { source, samples: list, oldest } = await samples(p);
      const system = engine.snapshot()?.system || {};
      if (url.pathname === '/api/report/data') {
        return send(res, 200, JSON.stringify({ ...p, source, system, version, oldest, samples: list }), 'application/json');
      }
      const r = await makeReport({ ...p, samples: list, system, source, version, zipOptions: { deflate: async (b) => deflateRawSync(b) } });
      log.info('report', { format: p.format, period: p.period, intervalMin: p.stepMs / 60e3, rows: r.rows.length, bytes: r.bytes.length, source, ms: Math.round(performance.now() - t0) });
      return send(res, 200, Buffer.from(r.bytes), r.type, { 'content-disposition': `attachment; filename="${r.name}"` });
    } catch (e) {
      const status = e instanceof RangeError ? 400 : 502;
      log.warn('report failed', { error: e.message });
      return send(res, status, JSON.stringify({ error: e.message }), 'application/json');
    }
  }

  return { handle, samples, source: () => (!live ? 'demo' : prom ? 'prometheus' : 'memory') };
}
