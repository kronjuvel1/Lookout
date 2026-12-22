// Reports: GET /api/report (a file) and GET /api/report/data (JSON for the dashboard).
//
// Where the history comes from, in order:
//   1. Demo mode: generated history (series.js demoSamples), any period.
//   2. PROMETHEUS_URL set: Prometheus, which keeps weeks of what Lookout for i exports.
//   3. Otherwise: Lookout for i's own memory, which holds the last 24 hours.
import { deflateRawSync } from 'node:zlib';
import { MIN, DAY, demoSamples, rawStep, periodRange, summarize as summarizeRows, PERIODS, INTERVALS, LIMITS, validTimeZone, alignDown } from '../public/js/report/series.js';
import { makeReport } from '../public/js/report/build.js';
import { buildSummary, reportType, REPORT_TYPES, round, systemStatus, attentionFor, verdictFor, headroomOf, incidentsFromStore } from '../public/js/report/summary.js';
import { summaryHtml, summaryCsv } from '../public/js/report/summary-html.js';
import { DEMO_SYSTEMS } from '../public/js/demo.js';
import { THRESHOLDS, level, aspForecast } from '../public/js/util.js';
import { titleOf } from '../public/js/rules.js';
import { ASP_FORECAST_LINES } from '../public/js/thresholds.js';
import { trendStep, longSeries } from '../public/js/trend.js';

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
  cpuInt: (s) => `max(avg_over_time(ibmi_interactive_cpu_percent[${s}]))`,
  rsp: (s) => `max(avg_over_time(ibmi_interactive_response_seconds[${s}]))`,
  diskHigh: (s) => `max(avg_over_time(ibmi_disk_busy_percent[${s}]))`,
  mchFaults: (s) => `max(avg_over_time(ibmi_memory_pool_faults_per_second{pool_id="1"}[${s}]))`,
  userFaults: (s) => `sum(avg_over_time(ibmi_memory_pool_faults_per_second{pool_id!="1"}[${s}]))`,
  // Readings in the window. The system ASP is exported on every successful collection; CPU is not
  // (the first reading after a reconnect has none), so it would undercount.
  n: (s) => `max(count_over_time(ibmi_system_asp_used_percent[${s}]))`,
};
const MAX_POINTS = 10000; // Prometheus refuses more than 11,000 points per series

/** @param {{ engine: any, live: boolean, prometheusUrl?: string | null, version?: string, log: import('./log.js').Logger, fetchImpl?: (url: string, init?: object) => Promise<any> }} o */
/**
 * alertHistory: what fired and when (server/incidents.js records()) and the alerts firing now, for
 * the summary. environment: LOOKOUT_ENVIRONMENT, or null when nobody said what this IBM i is.
 * @param {any} o
 */
export function createReports({ engine, live, prometheusUrl, version, log, fetchImpl = fetch, alertHistory = () => ({ firing: [] }), environment = null }) {
  const prom = prometheusUrl?.replace(/\/$/, '');

  async function fromPrometheus(from, to, stepMs, keys = Object.keys(PROM)) {
    const step = Math.round(stepMs / 1000);
    const byT = new Map();
    // Prometheus timestamps mark the END of each window; our rows are labelled by their start.
    for (let start = from + stepMs; start <= to; start += MAX_POINTS * stepMs) {
      const end = Math.min(to, start + (MAX_POINTS - 1) * stepMs);
      await Promise.all(Object.entries(PROM).filter(([key]) => keys.includes(key)).map(async ([key, q]) => {
        const url = `${prom}/api/v1/query_range?${new URLSearchParams({ query: q(`${step}s`), start: String(start / 1000), end: String(end / 1000), step: String(step) })}`;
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

  // ---------- executive summary (the glanceable digest) ----------
  // A live digest for the one partition Lookout for i is watching, from its recorded samples and the
  // alert history. Lookout for i does not read HA, backups or PTF levels yet, so those are null
  // ("not measured"), never a made-up 0 or "Not replicated". Alerts firing now set the verdict.
  async function liveDigest({ type, tz, incidents }) {
    const rt = reportType(type);
    const { from, to } = periodRange(rt.period, { tz });
    const { samples: list } = await samples({ from, to, stepMs: 15 * MIN, tz });
    const sys = engine.snapshot()?.system || {};
    const history = alertHistory();
    const firing = (history.firing || []).map((a) => ({ severity: a.severity, title: titleOf(a.name), summary: a.summary }));
    const intervals = list.map((s) => ({ ...s, n: 1, cpuPeak: s.cpu }));
    const stat = summarizeRows(intervals);
    const cpuLevel = level(stat.cpu ?? 0, THRESHOLDS.cpu);
    const aspLevel = level(stat.aspLast ?? stat.asp ?? 0, THRESHOLDS.asp);
    const daily = [];
    for (let t = from; t <= to; t += DAY) { const day = intervals.filter((s) => s.t >= t && s.t < t + DAY && s.asp != null); if (day.length) daily.push({ t, v: day.reduce((a, s) => a + s.asp, 0) / day.length }); }
    const fc = aspForecast(daily, ASP_FORECAST_LINES);
    const warnTh = fc?.thresholds?.[THRESHOLDS.asp[0]];
    const daysToWarn = warnTh?.reached ? 0 : warnTh?.days;
    const status = systemStatus({ cpuLevel, aspLevel, daysToWarn, firing });
    const inPeriod = (incidents || []).filter((i) => i.createdAt <= to && (i.resolvedAt == null || i.resolvedAt >= from));
    const row = {
      id: sys.name || 'IBM i', env: environment || sys.environment || null, status, firing,
      cpu: { now: round(list.at(-1)?.cpu), avg: round(stat.cpu), peak: round(stat.cpuPeak), level: cpuLevel },
      asp: { now: round(stat.aspLast ?? stat.asp, 2), avg: round(stat.asp, 2), level: aspLevel, daysToWarn: daysToWarn == null || daysToWarn === Infinity ? null : Math.round(daysToWarn), slope: round(fc?.slope ?? 0, 3), r2: round(fc?.r2 ?? 0, 2) },
      jobs: { active: Math.round(stat.active ?? 0), peak: Math.round(stat.activePeak ?? 0) },
      avail: { target: 99.9, downMin: null, upPct: null, budgetUsed: 0, met: true },
      alerts: { cpu: inPeriod.filter((i) => /CPU/i.test(i.title || '')).length, msgw: round(stat.msgw) || 0, total: inPeriod.length },
      ha: null, bkp: null,
      maint: { os: sys.release || '', ptfBehind: null, lastEvent: null },
    };
    const attention = attentionFor([row]);
    const inc = incidents
      ? incidentsFromStore(incidents, { from, to })
      : { source: 'alerts', opened: firing.length, resolved: 0, open: firing.length, mttaMin: null, mttrMin: null, openList: [] };
    const verdict = verdictFor([row]);
    return {
      generatedAt: Date.now(), tz, live: true, type: rt.key, typeLabel: rt.label, audience: rt.audience, sections: rt.sections,
      period: { from, to, label: rt.period }, verdict,
      fleet: { total: 1, ok: status === 'ok' ? 1 : 0, warning: status === 'warning' ? 1 : 0, critical: status === 'critical' ? 1 : 0, availability: null, headroom: headroomOf([row]) },
      systems: [row], attention, incidents: inc,
    };
  }

  function digest({ type = 'weekly', env = 'all', tz = SERVER_TZ, incidents = null } = {}) {
    if (!reportType(type) || !REPORT_TYPES.some((t) => t.key === type)) throw new RangeError(`type must be one of ${REPORT_TYPES.map((t) => t.key).join(', ')}.`);
    if (!validTimeZone(tz)) throw new RangeError(`Unknown time zone "${tz}".`);
    if (live) return liveDigest({ type, tz, incidents });
    const sel = env && env !== 'all' ? DEMO_SYSTEMS.filter((s) => s.env === env) : DEMO_SYSTEMS;
    if (!sel.length) throw new RangeError(`No systems in environment "${env}".`);
    return buildSummary({ type, systems: sel, now: Date.now(), tz, incidents, live: false });
  }

  function render(d, format) {
    if (format === 'json') return { body: JSON.stringify(d), contentType: 'application/json', ext: 'json' };
    if (format === 'csv') return { body: summaryCsv(d), contentType: 'text/csv; charset=utf-8', ext: 'csv' };
    return { body: summaryHtml(d), contentType: 'text/html; charset=utf-8', ext: 'html' }; // pdf == print-ready html
  }

  async function summaryHandle(req, url, res, send, incidents) {
    const q = url.searchParams;
    const format = q.get('format') || 'json';
    if (!['json', 'csv', 'pdf', 'html'].includes(format)) return send(res, 400, JSON.stringify({ error: 'format must be json, csv or pdf.' }), 'application/json');
    try {
      const d = await digest({ type: q.get('type') || 'weekly', env: q.get('env') || 'all', tz: q.get('tz') || SERVER_TZ, incidents });
      const r = render(d, format === 'pdf' ? 'html' : format);
      const disp = format === 'json' ? {} : { 'content-disposition': `${format === 'html' || format === 'pdf' ? 'inline' : 'attachment'}; filename="lookout-for-i-${d.type}-report.${r.ext}"` };
      return send(res, 200, r.body, r.contentType, disp);
    } catch (e) {
      const status = e instanceof RangeError ? 400 : 502;
      log.warn('summary failed', { error: e.message });
      return send(res, status, JSON.stringify({ error: e.message }), 'application/json');
    }
  }

  /** Readings from Prometheus to fill the engine's history after a restart, or [] without Prometheus. */
  const recent = (from, to, stepMs) => (live && prom ? fromPrometheus(from, to, stepMs) : Promise.resolve([]));

  /**
   * Trends past the 24 hours kept in memory (7, 14 or 30 days), from Prometheus. Null when there
   * is no Prometheus to ask.
   */
  async function trend(rangeMs, now = Date.now()) {
    if (!live || !prom) return null;
    const stepMs = trendStep(rangeMs), to = Math.floor(now / stepMs) * stepMs, from = to - rangeMs;
    const rows = await fromPrometheus(from, to, stepMs, ['cpu', 'cpuMax', 'asp', 'active', 'msgw', 'replies', 'n']);
    return longSeries(rows, { from, to, stepMs, source: 'prometheus' });
  }

  return { handle, summaryHandle, digest, render, samples, recent, trend, source: () => (!live ? 'demo' : prom ? 'prometheus' : 'memory') };
}
