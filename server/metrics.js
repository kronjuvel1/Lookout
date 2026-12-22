// Prometheus text exposition (format 0.0.4), written by hand so there are no dependencies.
import { DURATION_BUCKETS } from '../public/js/engine.js';
import { CRITICAL_SUBSYSTEMS, requiredSubsystems, severeMessages } from '../public/js/rules.js';

const escLabel = (v) => String(v).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const fmt = (v) => (Number.isFinite(v) ? String(v) : v > 0 ? '+Inf' : v < 0 ? '-Inf' : 'NaN');
const labels = (l = {}) => {
  const parts = Object.entries(l).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}="${escLabel(v)}"`);
  return parts.length ? `{${parts.join(',')}}` : '';
};

// Keep per-job series bounded: only the busiest jobs get their own CPU series.
const TOP_JOBS = 20;

/**
 * @param {any} engine
 * @param {{ system?: string, environment?: string | null, live?: ReturnType<ReturnType<typeof import('./live.js').createFastLane>['state']> }} [o]
 *   live: the fast lane's state. Its readings are not exported: the ibmi_* series stay one per collection.
 */
export function renderMetrics(engine, { system = 'ibmi', environment = null, live } = {}) {
  const out = [];
  const family = (name, type, help, samples) => {
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    for (const [l, v] of samples) out.push(`${name}${labels(l)} ${fmt(v)}`);
  };
  const st = engine.state();
  const s = st.latest;
  // Every ibmi_* series names the system it is from (its host name), and its environment when one is set.
  const sys = { system: s?.system?.name || system, ...(environment ? { environment } : {}) };

  family('ibmi_up', 'gauge', 'Whether the last collection from IBM i succeeded (1) or failed (0).', [[sys, st.up ? 1 : 0]]);

  // Only what the last collection actually read. While the IBM i cannot be read, or a query is
  // refused, its series are left out, so Prometheus records a gap ("no data") rather than the
  // last good value or an empty list's zero.
  if (s && st.up) {
    const x = s.status, failed = st.queryErrors || {};
    const ok = (part) => !failed[part];
    family('ibmi_cpu_utilization_percent', 'gauge', 'CPU used since the previous collection, percent of configured capacity.', x.cpuPct == null ? [] : [[sys, x.cpuPct]]);
    family('ibmi_configured_cpus', 'gauge', 'Processors configured for the partition.', [[sys, s.system.cpus]]);
    family('ibmi_jobs_in_system', 'gauge', 'Jobs in the system, active or not.', [[sys, x.totalJobs]]);
    family('ibmi_active_jobs', 'gauge', 'Active jobs.', [[sys, x.activeJobs]]);
    family('ibmi_interactive_jobs', 'gauge', 'Active interactive jobs.', x.interactiveJobs == null ? [] : [[sys, x.interactiveJobs]]);
    family('ibmi_batch_jobs_running', 'gauge', 'Active batch jobs (job type BCH).', x.batchRunning == null ? [] : [[sys, x.batchRunning]]);
    family('ibmi_active_threads', 'gauge', 'Active threads.', [[sys, x.activeThreads]]);
    family('ibmi_system_asp_used_percent', 'gauge', 'System ASP used, percent.', [[sys, x.aspUsedPct]]);
    family('ibmi_system_asp_capacity_bytes', 'gauge', 'System ASP capacity in bytes.', [[sys, x.aspTotalGB * 1e9]]);
    // SYSTEM_STATUS reports temporary storage in millions of bytes.
    family('ibmi_temporary_storage_bytes', 'gauge', 'Temporary storage in use, bytes.', [[sys, x.tempStorageMB * 1e6]]);

    const jobs = ok('jobs') ? s.jobs : [], none = !ok('jobs');
    const byStatus = {};
    for (const j of jobs) byStatus[j.status] = (byStatus[j.status] || 0) + 1;
    family('ibmi_jobs_by_status', 'gauge', 'Active jobs by job status (RUN, MSGW, LCKW ...).', Object.entries(byStatus).map(([status, n]) => [{ ...sys, status }, n]));

    const top = jobs.filter((j) => j.cpuPct != null).sort((a, b) => b.cpuPct - a.cpuPct).slice(0, TOP_JOBS);
    family('ibmi_job_cpu_percent', 'gauge', `CPU percent of the ${TOP_JOBS} busiest jobs.`, top.map((j) => [{ ...sys, job: `${j.number}/${j.user}/${j.name}`, subsystem: j.subsystem, type: j.type }, j.cpuPct]));
    family('ibmi_job_msgw', 'gauge', 'Jobs stopped in message wait (MSGW), one series per job.', jobs.filter((j) => j.status === 'MSGW').map((j) => [{ ...sys, job: `${j.number}/${j.user}/${j.name}`, subsystem: j.subsystem }, 1]));
    family('ibmi_jobs_msgw', 'gauge', 'Number of jobs in message wait.', none ? [] : [[sys, jobs.filter((j) => j.status === 'MSGW').length]]);

    // The message key keeps two inquiries with the same ID from the same job apart: a duplicate
    // series would make Prometheus reject the whole scrape.
    family('ibmi_message_waiting_reply', 'gauge', 'Inquiry messages in QSYSOPR with no reply, one series per message.', s.messages.filter((m) => m.needsReply).map((m) => [{ ...sys, msgid: m.id, job: m.fromJob, key: m.key }, 1]));
    family('ibmi_message_severe_recent', 'gauge', 'QSYSOPR messages of severity 90 or more in the last 2 hours, by message ID.', ok('messages') ? severeMessages(s).map((g) => [{ ...sys, msgid: g.id }, g.count]) : []);
    family('ibmi_messages_waiting_reply', 'gauge', 'Number of QSYSOPR inquiry messages with no reply.', ok('messages') ? [[sys, s.messages.filter((m) => m.needsReply).length]] : []);

    const unit = (d) => ({ ...sys, asp: d.asp, unit: d.unit, resource: d.resource });
    family('ibmi_disk_used_percent', 'gauge', 'Disk unit space used, percent.', s.disks.map((d) => [unit(d), d.pctUsed]));
    family('ibmi_disk_busy_percent', 'gauge', 'Disk unit busy, percent, since the previous collection.', s.disks.filter((d) => d.busyPct != null).map((d) => [unit(d), d.busyPct]));
    family('ibmi_disk_capacity_bytes', 'gauge', 'Disk unit capacity in bytes.', s.disks.map((d) => [unit(d), d.capacityGB * 1e9]));

    if (s.status.interactiveCpuPct != null) family('ibmi_interactive_cpu_percent', 'gauge', 'CPU used by interactive jobs, percent, since the previous collection.', [[sys, s.status.interactiveCpuPct]]);
    if (s.status.responseSec != null) family('ibmi_interactive_response_seconds', 'gauge', 'Average interactive response time per transaction, seconds, since the previous collection.', [[sys, s.status.responseSec]]);

    const pool = (p) => ({ ...sys, pool: p.name, pool_id: String(p.id) });
    family('ibmi_memory_pool_faults_per_second', 'gauge', 'Page faults per second in the memory pool, database and non-database, since the previous collection.', (s.pools || []).filter((p) => p.faults != null).map((p) => [pool(p), p.faults]));
    family('ibmi_memory_pool_size_bytes', 'gauge', 'Current size of the memory pool in bytes.', (s.pools || []).map((p) => [pool(p), p.sizeMB * 1048576]));

    const sbs = (x) => ({ ...sys, subsystem: x.name, library: x.library });
    family('ibmi_subsystem_active', 'gauge', 'Whether the subsystem is active (1) or not (0).', s.subsystems.map((x) => [sbs(x), x.status === 'ACTIVE' ? 1 : 0]));
    family('ibmi_subsystem_jobs', 'gauge', 'Active jobs in the subsystem.', s.subsystems.map((x) => [sbs(x), x.active]));
    const need = new Set(requiredSubsystems(s));
    family('ibmi_subsystem_required', 'gauge', 'Whether this system needs the subsystem running (1) or not (0), for example QBATCH and QINTER when QBASE is the controlling subsystem.',
      ok('subsystems') ? CRITICAL_SUBSYSTEMS.map((name) => [{ ...sys, subsystem: name }, need.has(name) ? 1 : 0]) : []);

    const jq = (q) => ({ ...sys, queue: q.name, library: q.library });
    family('ibmi_job_queue_waiting', 'gauge', 'Jobs waiting in the job queue.', s.jobQueues.map((q) => [jq(q), q.waiting]));
    family('ibmi_job_queue_held', 'gauge', 'Whether the job queue is held (1) or released (0).', s.jobQueues.map((q) => [jq(q), q.status === 'HELD' ? 1 : 0]));
  }

  // Lookout for i's own health.
  const c = st.counters;
  family('lookout_collections_total', 'counter', 'Collections from IBM i, by result.', [[{ result: 'success' }, c.ok], [{ result: 'error' }, c.error]]);
  out.push('# HELP lookout_collection_duration_seconds Time taken by one collection from IBM i.', '# TYPE lookout_collection_duration_seconds histogram');
  DURATION_BUCKETS.forEach((b, i) => out.push(`lookout_collection_duration_seconds_bucket{le="${b}"} ${c.buckets[i]}`));
  out.push(`lookout_collection_duration_seconds_bucket{le="+Inf"} ${c.ok + c.error}`);
  out.push(`lookout_collection_duration_seconds_sum ${c.sumSeconds.toFixed(6)}`, `lookout_collection_duration_seconds_count ${c.ok + c.error}`);
  family('lookout_query_duration_seconds', 'gauge', 'Duration of each SQL query in the last successful collection.', Object.entries(st.queryMs).map(([query, ms]) => [{ query }, +(ms / 1000).toFixed(6)]));
  family('lookout_query_errors', 'gauge', 'Queries that failed in the last collection (1) and were left out.', Object.keys(st.queryErrors || {}).map((query) => [{ query }, 1]));
  family('lookout_last_success_timestamp_seconds', 'gauge', 'Unix time of the last successful collection.', [[{}, st.lastSuccess ? st.lastSuccess / 1000 : 0]]);
  const counts = {};
  for (const a of [...st.alerts.firing, ...st.alerts.pending]) {
    const k = `${a.name}|${a.severity}|${a.state}`;
    counts[k] = (counts[k] || 0) + 1;
  }
  family('lookout_alerts', 'gauge', 'Alerts from Lookout for i\'s built-in rules, by name, severity and state.', Object.entries(counts).map(([k, n]) => { const [alertname, severity, state] = k.split('|'); return [{ alertname, severity, state }, n]; }));
  if (live?.enabled) {
    family('lookout_live_viewers', 'gauge', 'Dashboards with the live stream open. Live readings run only while this is above 0.', [[{}, live.viewers]]);
    family('lookout_live_readings_total', 'counter', 'Live readings (the fast lane), by result.', [[{ result: 'success' }, live.reads], [{ result: 'error' }, live.errors]]);
    if (live.avgMs != null) family('lookout_live_reading_seconds', 'gauge', 'Average time of the last 20 live readings.', [[{}, +(live.avgMs / 1000).toFixed(6)]]);
    if (live.cost) family('lookout_live_ibmi_cpu_share', 'gauge', 'Share of the partition\'s CPU used by the live readings\' own database job, measured on the IBM i.', [[{}, live.cost.partitionShare]]);
  }
  family('lookout_build_info', 'gauge', 'Lookout for i version and runtime.', [[{ version: st.version, node: process.version }, 1]]);
  family('process_start_time_seconds', 'gauge', 'Start time of the process, Unix seconds.', [[{}, Math.floor(st.startedAt / 1000)]]);
  family('process_resident_memory_bytes', 'gauge', 'Resident memory size in bytes.', [[{}, process.memoryUsage().rss]]);
  return `${out.join('\n')}\n`;
}
