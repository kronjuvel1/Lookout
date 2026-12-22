// Executive summary digest — the glanceable report behind Reports › Summary and /api/report/summary.
//
// The design goal is a ten-second read: a verdict, a traffic-light tile per partition, and a
// ranked "needs attention" list, with capacity outlook, availability/SLO, incidents and (for the
// longer cadences) protection posture and changes below for whoever wants the detail.
//
// Everything here is deterministic given `now`: per-system values come from demoSamples (shifted
// per partition) and the seeded demo-ops generators, so the same period always yields the same
// report and tests can assert on it. On a live server the same shape is built from recorded
// samples and the incident store; the sections that still need an integration (HA, backup,
// change history) are flagged, exactly as the dashboard flags them.

import { demoSamples, summarize, periodRange, DAY, HOUR, MIN } from './series.js';
import { DEMO_SYSTEMS } from '../demo.js';
import { systemHistory, haStatus, backupStatus, rng } from '../demo-ops.js';
import { THRESHOLDS, level, aspForecast } from '../util.js';
import { ASP_FORECAST_LINES } from '../thresholds.js';

// Report types: which sections each cadence carries, and who it is for.
export const REPORT_TYPES = [
  { key: 'daily', label: 'Daily health', period: 'yesterday', audience: 'Administrators',
    sections: ['verdict', 'fleet', 'attention', 'incidents', 'trends'],
    blurb: 'A compact morning read: what broke overnight and what needs a hand today.' },
  { key: 'weekly', label: 'Weekly infrastructure', period: '7d', audience: 'Platform / infra team',
    sections: ['verdict', 'fleet', 'attention', 'capacity', 'slo', 'incidents', 'trends', 'protection', 'changes'],
    blurb: 'The full picture: health, capacity runway, incidents, backups, HA and what changed.' },
  { key: 'monthly', label: 'Monthly availability', period: '30d', audience: 'Infrastructure managers',
    sections: ['verdict', 'slo', 'fleet', 'incidents', 'capacity', 'downtime'],
    blurb: 'An uptime-led summary for review: availability against target, incidents and runway.' },
];
export const reportType = (key) => REPORT_TYPES.find((t) => t.key === key) || REPORT_TYPES[1];

const WORST = { ok: 0, warning: 1, critical: 2 };
const worse = (a, b) => (WORST[b] > WORST[a] ? b : a);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

// Per-partition offsets so the shared demo history reads differently for each system.
const shiftOf = (sys) => ({ cpu: sys.cpuShift || 0, asp: sys.aspShift || 0 });

// Daily ASP points across the period, for the days-to-threshold forecast.
function aspDailyPoints(from, to, aspShift, tz) {
  const pts = [];
  for (let t = from; t <= to; t += DAY) {
    const day = demoSamples(t, t + DAY, { stepMs: 60 * MIN, tz });
    const vals = day.map((s) => s.asp + aspShift).filter(Number.isFinite);
    if (vals.length) pts.push({ t, v: avg(vals) });
  }
  return pts;
}

// Availability for the period: healthy partitions stay up; busier ones take a little seeded
// downtime. Deterministic from the system id and the period so a report never jumps around.
function availability(sys, periodMs, now) {
  const r = rng(`${sys.id}:avail:${Math.floor(now / DAY)}:${Math.round(periodMs / HOUR)}`);
  const target = 99.9;
  const budgetMin = (periodMs / MIN) * (1 - target / 100); // minutes allowed below target
  let downMin;
  if (sys.scenario === 'incident') downMin = 3 + r() * 9;      // the partition with the open incident
  else if (sys.env === 'PROD') downMin = r() < 0.4 ? r() * 4 : 0;
  else if (sys.env === 'DR') downMin = 0;
  else downMin = r() < 0.2 ? r() * 2 : 0;
  downMin = Math.round(downMin * 10) / 10;
  const upPct = Math.max(0, 100 - (downMin / (periodMs / MIN)) * 100);
  const budgetUsed = budgetMin > 0 ? Math.min(1.5, downMin / budgetMin) : 0;
  return { target, downMin, upPct: round(upPct, 3), budgetUsed, met: upPct >= target };
}

// Count alert episodes in a sample series: a run of CPU over the critical line, or a job in MSGW.
function alertCounts(samples) {
  let cpu = 0, msgw = 0, inCpu = false, inMsgw = false;
  for (const s of samples) {
    const hot = s.cpu >= THRESHOLDS.cpu[1];
    if (hot && !inCpu) cpu += 1; inCpu = hot;
    const stuck = (s.msgw || 0) > 0;
    if (stuck && !inMsgw) msgw += 1; inMsgw = stuck;
  }
  return { cpu, msgw, total: cpu + msgw };
}

// ---------- conclusions shared by the demo digest below and the live one in server/report.js ----------

/**
 * A partition's traffic light: the worst thing true of it. daysToWarn is the unrounded forecast
 * (Infinity or null when the ASP is not heading for the warning line).
 */
export function systemStatus({ cpuLevel, aspLevel, daysToWarn, avail = null, ha = null, bkp = null, firing = [] }) {
  let status = worse(cpuLevel, aspLevel);
  // An alert firing now is as bad as its severity: a report never calls a system healthy while one fires.
  for (const a of firing) status = worse(status, a.severity === 'critical' ? 'critical' : 'warning');
  if (avail && !avail.met) status = worse(status, 'critical');
  if (ha?.enabled && ha.health === 'Attention') status = worse(status, 'warning');
  if (bkp && (bkp.lastStatus === 'Failed' || bkp.missed)) status = worse(status, 'warning');
  if (daysToWarn != null && daysToWarn !== Infinity && daysToWarn <= 14) status = worse(status, 'warning');
  return status;
}

/** Needs-attention: one entry per real problem across the partitions, most severe first. */
export function attentionFor(rows) {
  const attention = [];
  for (const r of rows) {
    for (const a of r.firing || []) attention.push({ sev: a.severity === 'critical' ? 'critical' : 'warning', system: r.id, what: a.title, detail: a.summary || 'Firing now' });
    if (r.cpu.level === 'critical') attention.push({ sev: 'critical', system: r.id, what: 'CPU sustained over threshold', detail: `${r.cpu.avg}% average, peaked ${r.cpu.peak}%` });
    else if (r.cpu.level === 'warning') attention.push({ sev: 'warning', system: r.id, what: 'CPU running high', detail: `${r.cpu.avg}% average, peaked ${r.cpu.peak}%` });
    if (r.asp.level === 'critical') attention.push({ sev: 'critical', system: r.id, what: 'System ASP critical', detail: `${r.asp.now}% used` });
    else if (r.asp.level === 'warning') attention.push({ sev: 'warning', system: r.id, what: 'System ASP over warning line', detail: `${r.asp.now}% used` });
    if (r.avail && !r.avail.met) attention.push({ sev: 'critical', system: r.id, what: 'Availability under target', detail: `${r.avail.upPct}% vs ${r.avail.target}% (${r.avail.downMin} min down)` });
    // Only forecast the warning line while the ASP is still under it; once over, the line above says so.
    if (r.asp.level === 'ok' && r.asp.daysToWarn != null && r.asp.daysToWarn <= 14) attention.push({ sev: 'warning', system: r.id, what: 'ASP approaching the warning line', detail: `~${r.asp.daysToWarn} days to ${THRESHOLDS.asp[0]}%` });
    if (r.ha?.enabled && r.ha.health === 'Attention') attention.push({ sev: 'warning', system: r.id, what: 'HA replication needs attention', detail: `${r.ha.product}: a data group is held` });
    if (r.bkp?.lastStatus === 'Failed') attention.push({ sev: 'warning', system: r.id, what: 'Last backup failed', detail: `${r.bkp.product} ${r.bkp.lastControl}` });
    else if (r.bkp?.missed) attention.push({ sev: 'warning', system: r.id, what: 'A scheduled backup was missed', detail: r.bkp.product });
  }
  return attention.sort((a, b) => WORST[b.sev] - WORST[a.sev]);
}

/** The one-line verdict at the top of the report. */
export function verdictFor(rows) {
  const crit = rows.filter((r) => r.status === 'critical');
  const warn = rows.filter((r) => r.status === 'warning');
  if (crit.length) return { level: 'critical', headline: crit.length === 1 ? `Action required on ${crit[0].id}` : `Action required on ${crit.length} systems` };
  if (warn.length) return { level: 'warning', headline: warn.length === 1 ? `${warn[0].id} needs attention` : `${warn.length} systems need attention` };
  return { level: 'ok', headline: rows.length === 1 ? 'System healthy' : `All ${rows.length} systems healthy` };
}

/** Partitions with more than 90 days before the ASP reaches the warning line. */
export const headroomOf = (rows) => rows.filter((r) => r.asp.daysToWarn == null || r.asp.daysToWarn > 90).length;

/** Incident numbers for the period, from the incident store. ids limits them to those partitions. */
export function incidentsFromStore(incidents, { from, to, ids = null }) {
  const scoped = ids ? incidents.filter((i) => !i.system || ids.has(i.system)) : incidents;
  const opened = scoped.filter((i) => i.createdAt >= from && i.createdAt <= to);
  const resolved = scoped.filter((i) => i.resolvedAt && i.resolvedAt >= from && i.resolvedAt <= to);
  const open = scoped.filter((i) => !i.resolvedAt);
  const ttaMin = avg(opened.filter((i) => i.ackedAt).map((i) => (i.ackedAt - i.createdAt) / MIN));
  const ttrMin = avg(resolved.map((i) => (i.resolvedAt - i.createdAt) / MIN));
  return { source: 'store', opened: opened.length, resolved: resolved.length, open: open.length,
    mttaMin: round(ttaMin), mttrMin: round(ttrMin), openList: open.slice(0, 8).map((i) => ({ system: i.system, title: i.title, severity: i.severity, since: i.createdAt })) };
}

/**
 * Build the digest.
 *   opts.type    report type key (daily | weekly | monthly)
 *   opts.systems array of system objects (defaults to the demo fleet); may be filtered by env
 *   opts.now     reference time (ms)
 *   opts.tz      IANA time zone for day boundaries
 *   opts.incidents  optional incident records { createdAt, resolvedAt?, system?, severity? }
 *   opts.live    true on a live server (marks HA/backup/change sections as needing integration)
 */
/** @param {{ type?: string, systems?: any[], now?: number, tz?: string, incidents?: any, live?: boolean }} [o] */
export function buildSummary({ type = 'weekly', systems, now = Date.now(), tz = 'UTC', incidents = null, live = false } = {}) {
  const rt = reportType(type);
  const { from, to } = periodRange(rt.period, { tz, now });
  const periodMs = to - from;
  const pick = (systems && systems.length ? systems : DEMO_SYSTEMS);

  const rows = pick.map((sys) => {
    const sh = shiftOf(sys);
    const raw = demoSamples(from, to, { stepMs: 15 * MIN, tz }).map((s) => ({
      ...s, cpu: Math.max(3, Math.min(99, s.cpu + sh.cpu)), asp: Math.max(40, Math.min(99, s.asp + sh.asp)),
    }));
    const intervals = raw.map((s) => ({ ...s, n: 1, cpuPeak: s.cpu }));
    const stat = summarize(intervals);
    const cpuNow = raw.at(-1)?.cpu ?? stat.cpu ?? 0;
    const aspNow = stat.aspLast ?? stat.asp ?? 0;
    const cpuLevel = level(stat.cpu ?? cpuNow, THRESHOLDS.cpu); // sustained average, not a lone peak
    const aspLevel = level(aspNow, THRESHOLDS.asp);

    const fc = aspForecast(aspDailyPoints(from, to, sh.asp, tz), ASP_FORECAST_LINES);
    const warnTh = fc?.thresholds?.[THRESHOLDS.asp[0]];
    const daysToWarn = warnTh?.reached ? 0 : warnTh?.days ?? Infinity;

    const avail = availability(sys, periodMs, now);
    const alerts = alertCounts(raw);
    // Carry only the decision-relevant, stable fields from the ops generators — not their raw
    // objects, which stamp live timestamps and would make the digest change on every call.
    const h = haStatus(sys);
    const ha = { enabled: h.enabled, health: h.enabled ? h.health : null, product: h.product || null, role: h.role || null };
    const b = backupStatus(sys);
    const bkp = { product: b.product, lastStatus: b.last?.status || null, lastControl: b.last?.control || null, missed: !!b.missed, coverage: b.coverage.filter((c) => c.status === 'Covered').length, coverageOf: b.coverage.length };
    const hist = systemHistory(sys);
    const maint = { os: hist.os?.release || sys.release, ptfBehind: hist.ptfGroups.filter((g) => g.behind > 0).length, lastEvent: hist.events[0]?.title || null };

    const status = systemStatus({ cpuLevel, aspLevel, daysToWarn, avail, ha, bkp });

    return {
      id: sys.id, env: sys.env, status,
      cpu: { now: round(cpuNow), avg: round(stat.cpu), peak: round(stat.cpuPeak), level: cpuLevel },
      asp: { now: round(aspNow, 2), avg: round(stat.asp, 2), level: aspLevel, daysToWarn: daysToWarn === Infinity ? null : Math.round(daysToWarn), slope: round(fc?.slope ?? 0, 3), r2: round(fc?.r2 ?? 0, 2) },
      jobs: { active: Math.round(stat.active ?? 0), peak: Math.round(stat.activePeak ?? 0) },
      avail, alerts, ha, bkp, maint,
    };
  });

  const attention = attentionFor(rows);

  // Incidents: from the store when given, else the deterministic alert episodes stand in.
  let inc;
  if (incidents) {
    inc = incidentsFromStore(incidents, { from, to, ids: new Set(pick.map((s) => s.id)) });
  } else {
    const totalAlerts = rows.reduce((a, r) => a + r.alerts.total, 0);
    inc = { source: 'alerts', opened: totalAlerts, resolved: Math.max(0, totalAlerts - attention.filter((a) => a.sev === 'critical').length), open: attention.filter((a) => a.sev === 'critical').length, mttaMin: null, mttrMin: null, openList: [] };
  }

  const crit = rows.filter((r) => r.status === 'critical');
  const warn = rows.filter((r) => r.status === 'warning');
  const verdict = verdictFor(rows);

  const fleetAvail = avg(rows.map((r) => r.avail.upPct));
  const headroom = headroomOf(rows);

  return {
    generatedAt: now, tz, live,
    type: rt.key, typeLabel: rt.label, audience: rt.audience, sections: rt.sections,
    period: { from, to, label: rt.period },
    verdict,
    fleet: { total: rows.length, ok: rows.length - crit.length - warn.length, warning: warn.length, critical: crit.length, availability: round(fleetAvail, 3), headroom },
    systems: rows,
    attention,
    incidents: inc,
  };
}
