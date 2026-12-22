// IBM i SQL services used by the monitor. All of them are read-only.
// Requires IBM i 7.4 or later with current Db2 PTF groups (7.3 works for most of them; where a
// service or column is missing, the older-release variants in FALLBACKS are used instead).
// Authority: *USE on QSYS/QSYSOPR (operator messages), and *JOBCTL special authority so every
// operator-controlled job queue and every job's detail is readable. Never *ALLOBJ.
//
// Times. IBM i returns timestamps without a time zone, in the IBM i's own local time, while the
// Lookout server may run in another zone (a container is usually UTC). So every "how long ago"
// is worked out on the IBM i itself, as a number of seconds, and never parsed as a date here.
const SECONDS_SINCE = (col) => `((DAYS(CURRENT TIMESTAMP) - DAYS(${col})) * 86400 + MIDNIGHT_SECONDS(CURRENT TIMESTAMP) - MIDNIGHT_SECONDS(${col}))`;

// Queries Lookout for i can run without. If the profile is not authorized for one of these
// (common on shared systems such as PUB400), Lookout for i shows the rest and reports which failed.
export const OPTIONAL = new Set(['release', 'jobs', 'messages', 'disks', 'pools', 'subsystems', 'jobQueues']);

// Used when the SYSTEM_STATUS table function is not available or not authorized.
export const SYSTEM_FALLBACK = `
    SELECT HOST_NAME, AVERAGE_CPU_UTILIZATION AS ELAPSED_CPU_USED, TOTAL_JOBS_IN_SYSTEM, ACTIVE_JOBS_IN_SYSTEM,
           INTERACTIVE_JOBS_IN_SYSTEM, BATCH_RUNNING, ACTIVE_THREADS_IN_SYSTEM,
           SYSTEM_ASP_USED, SYSTEM_ASP_STORAGE, CURRENT_TEMPORARY_STORAGE,
           CONFIGURED_CPUS, MAIN_STORAGE_SIZE
      FROM QSYS2.SYSTEM_STATUS_INFO`;

// Older-release variants, tried in order when a query in QUERIES fails.
// Each entry is [label, sql]; the label is shown in the dashboard and in check-ibmi.
export const FALLBACKS = {
  // The view never resets its statistics, so its CPU figure covers the time since they were last reset.
  system: [
    ['QSYS2.SYSTEM_STATUS_INFO', SYSTEM_FALLBACK],
  ],
  jobs: [
    // Older releases may lack the interaction columns: no interactive CPU or response time.
    ['ACTIVE_JOB_INFO without interactive totals', `
    SELECT JOB_NAME, AUTHORIZATION_NAME, SUBSYSTEM, JOB_TYPE, FUNCTION_TYPE, FUNCTION,
           JOB_STATUS, ELAPSED_TIME, ELAPSED_CPU_PERCENTAGE, CPU_TIME, TOTAL_DISK_IO_COUNT,
           THREAD_COUNT, TEMPORARY_STORAGE, ${SECONDS_SINCE('JOB_ACTIVE_TIME')} AS JOB_ACTIVE_SECONDS
      FROM TABLE(QSYS2.ACTIVE_JOB_INFO(RESET_STATISTICS => 'NO', DETAILED_INFO => 'WORK')) X
     ORDER BY CASE WHEN JOB_STATUS IN ('MSGW', 'LCKW') THEN 0 ELSE 1 END, ELAPSED_CPU_PERCENTAGE DESC
     FETCH FIRST 300 ROWS ONLY`],
    // The general columns only (DETAILED_INFO NONE): no "running for" times.
    ['ACTIVE_JOB_INFO, general columns only', `
    SELECT JOB_NAME, AUTHORIZATION_NAME, SUBSYSTEM, JOB_TYPE, FUNCTION_TYPE, FUNCTION,
           JOB_STATUS, ELAPSED_TIME, ELAPSED_CPU_PERCENTAGE, CPU_TIME, TOTAL_DISK_IO_COUNT,
           THREAD_COUNT, TEMPORARY_STORAGE
      FROM TABLE(QSYS2.ACTIVE_JOB_INFO(RESET_STATISTICS => 'NO')) X
     ORDER BY CASE WHEN JOB_STATUS IN ('MSGW', 'LCKW') THEN 0 ELSE 1 END, ELAPSED_CPU_PERCENTAGE DESC
     FETCH FIRST 300 ROWS ONLY`],
  ],
  // The view never resets its statistics, so "busy" is the average since they were last reset,
  // which flattens over time. The table function (current Db2 PTF groups) can be reset.
  disks: [
    ['QSYS2.SYSDISKSTAT view (busy % since the last reset)', `
    SELECT ASP_NUMBER, UNIT_NUMBER, UNIT_TYPE, RESOURCE_NAME, PERCENT_USED,
           UNIT_STORAGE_CAPACITY, ELAPSED_PERCENT_BUSY
      FROM QSYS2.SYSDISKSTAT
     ORDER BY ASP_NUMBER, UNIT_NUMBER`],
  ],
  // The view never resets its statistics, so its rates cover the time since they were last reset.
  pools: [
    ['QSYS2.MEMORY_POOL_INFO', `
    SELECT SYSTEM_POOL_ID, POOL_NAME, CURRENT_SIZE, ELAPSED_DATABASE_FAULTS, ELAPSED_NON_DATABASE_FAULTS
      FROM QSYS2.MEMORY_POOL_INFO
     ORDER BY SYSTEM_POOL_ID`],
  ],
  jobQueues: [
    ['JOB_QUEUE_INFO without the subsystem library', `
    SELECT JOB_QUEUE_NAME, JOB_QUEUE_LIBRARY, JOB_QUEUE_STATUS, SUBSYSTEM_NAME, NUMBER_OF_JOBS
      FROM QSYS2.JOB_QUEUE_INFO
     WHERE NUMBER_OF_JOBS > 0 OR SUBSYSTEM_NAME IS NOT NULL
     ORDER BY NUMBER_OF_JOBS DESC
     FETCH FIRST 40 ROWS ONLY`],
  ],
  release: [
    // Without SYSTEM_VALUE_INFO (or authority to it): the release alone.
    ['ENV_SYS_INFO, release only', `
    SELECT OS_VERSION, OS_RELEASE FROM SYSIBMADM.ENV_SYS_INFO`],
  ],
};

export const QUERIES = {
  // Elapsed figures (CPU %, per-job CPU, interactive totals, disk busy, page faults). These four
  // table functions keep a baseline per connection and report the time since it. IBM documents a
  // reset as happening *before* the data is gathered ("reset to zero, as if this were the first
  // call", QWCRSSTS; "reset all the elapsed values to 0", SYSTEM_STATUS), so a query that passes
  // RESET_STATISTICS => 'YES' reads an interval of about nothing. That is why CPU read 0.0% on
  // every collection before. So each one is read with 'NO', and straight after it the collector
  // starts a new baseline with resetFor(sql). The next reading then covers the time since this
  // one: a true figure for each collection interval, whatever COLLECT_INTERVAL_MS is.
  // ELAPSED_TIME (whole seconds since the baseline) is read too: when it is 0, or the connection
  // has not set its own baseline yet (its first collection), the elapsed figures are "no data"
  // rather than 0. See mapSnapshot.
  // DETAILED_INFO is left at its default, BASIC: the only values IBM documents are BASIC and ALL.
  system: `
    SELECT HOST_NAME, ELAPSED_TIME, ELAPSED_CPU_USED, TOTAL_JOBS_IN_SYSTEM, ACTIVE_JOBS_IN_SYSTEM,
           INTERACTIVE_JOBS_IN_SYSTEM, BATCH_RUNNING, ACTIVE_THREADS_IN_SYSTEM,
           SYSTEM_ASP_USED, SYSTEM_ASP_STORAGE, CURRENT_TEMPORARY_STORAGE,
           CONFIGURED_CPUS, MAIN_STORAGE_SIZE
      FROM TABLE(QSYS2.SYSTEM_STATUS(RESET_STATISTICS => 'NO')) X`,

  // ENV_SYS_INFO has no machine type or model columns; the model comes from the QMODEL system value.
  // QCTLSBSD names the controlling subsystem as 'name      library' (two 10-character halves).
  // A shop running QBASE as the controller has no QBATCH or QINTER subsystem to watch.
  release: `
    SELECT OS_VERSION, OS_RELEASE,
           (SELECT TRIM(CURRENT_CHARACTER_VALUE) FROM QSYS2.SYSTEM_VALUE_INFO
             WHERE SYSTEM_VALUE_NAME = 'QMODEL') AS MACHINE_MODEL,
           (SELECT TRIM(CURRENT_CHARACTER_VALUE) FROM QSYS2.SYSTEM_VALUE_INFO
             WHERE SYSTEM_VALUE_NAME = 'QCTLSBSD') AS CONTROLLING_SUBSYSTEM
      FROM SYSIBMADM.ENV_SYS_INFO`,

  // The SUM(...) OVER () columns are totals over every active job, not just the 300 returned:
  // interactive CPU, and the interactions and their total response time (seconds) since the previous collection.
  // Together they give the interactive response time, as WRKSYSACT and the system report show it.
  // ALL_BATCH_JOBS and ALL_INT_JOBS count batch and interactive jobs. SYSTEM_STATUS can't: its
  // BATCH_RUNNING is null unless DETAILED_INFO is ALL, and INTERACTIVE_JOBS_IN_SYSTEM is, despite
  // its name, the percentage of interactive capacity assigned to the partition, not a count.
  // DETAILED_INFO => 'WORK' is the lightest level that returns JOB_ACTIVE_TIME (NONE leaves it null),
  // which the "running for" column, the longest-running card and the long batch count need.
  // Jobs in MSGW or LCKW use almost no CPU, so they are listed first: on a system with more than
  // 300 active jobs they would otherwise fall outside the list and their alerts would never fire.
  jobs: `
    SELECT JOB_NAME, AUTHORIZATION_NAME, SUBSYSTEM, JOB_TYPE, FUNCTION_TYPE, FUNCTION,
           JOB_STATUS, ELAPSED_TIME, ELAPSED_CPU_PERCENTAGE, CPU_TIME, TOTAL_DISK_IO_COUNT,
           THREAD_COUNT, TEMPORARY_STORAGE, ${SECONDS_SINCE('JOB_ACTIVE_TIME')} AS JOB_ACTIVE_SECONDS,
           SUM(CASE WHEN JOB_TYPE = 'INT' THEN ELAPSED_CPU_PERCENTAGE ELSE 0 END) OVER () AS ALL_INT_CPU,
           SUM(CASE WHEN JOB_TYPE = 'BCH' THEN 1 ELSE 0 END) OVER () AS ALL_BATCH_JOBS,
           SUM(CASE WHEN JOB_TYPE = 'INT' THEN 1 ELSE 0 END) OVER () AS ALL_INT_JOBS,
           SUM(ELAPSED_INTERACTION_COUNT) OVER () AS ALL_INTERACTIONS,
           SUM(ELAPSED_TOTAL_RESPONSE_TIME) OVER () AS ALL_RESPONSE_SECONDS
      FROM TABLE(QSYS2.ACTIVE_JOB_INFO(RESET_STATISTICS => 'NO', DETAILED_INFO => 'WORK')) X
     ORDER BY CASE WHEN JOB_STATUS IN ('MSGW', 'LCKW') THEN 0 ELSE 1 END, ELAPSED_CPU_PERCENTAGE DESC
     FETCH FIRST 300 ROWS ONLY`,

  // Inquiry messages that have no reply row yet are the ones a person must answer.
  // A LEFT JOIN rather than NOT EXISTS inside CASE, which older releases reject (SQL0104).
  // MESSAGE_KEY is BINARY(4), which ODBC returns as raw bytes, so it is sent as hex text: it is
  // what tells one inquiry (and its alert) from another. Unanswered inquiries sort first, so an
  // old one is never pushed out of the 60 rows by newer informational messages.
  messages: `
    SELECT HEX(M.MESSAGE_KEY) AS MESSAGE_KEY, M.MESSAGE_ID, M.MESSAGE_TYPE, M.SEVERITY, M.MESSAGE_TEXT,
           ${SECONDS_SINCE('M.MESSAGE_TIMESTAMP')} AS MESSAGE_AGE_SECONDS, M.FROM_USER, M.FROM_JOB,
           CASE WHEN M.MESSAGE_TYPE = 'INQUIRY' AND R.MESSAGE_KEY IS NULL THEN 1 ELSE 0 END AS NEEDS_REPLY
      FROM QSYS2.MESSAGE_QUEUE_INFO M
      LEFT JOIN QSYS2.MESSAGE_QUEUE_INFO R
        ON R.MESSAGE_QUEUE_LIBRARY = 'QSYS' AND R.MESSAGE_QUEUE_NAME = 'QSYSOPR'
       AND R.MESSAGE_TYPE = 'REPLY' AND R.ASSOCIATED_MESSAGE_KEY = M.MESSAGE_KEY
     WHERE M.MESSAGE_QUEUE_LIBRARY = 'QSYS' AND M.MESSAGE_QUEUE_NAME = 'QSYSOPR'
       AND M.MESSAGE_TYPE <> 'REPLY'
     ORDER BY CASE WHEN M.MESSAGE_TYPE = 'INQUIRY' AND R.MESSAGE_KEY IS NULL THEN 0 ELSE 1 END,
              M.MESSAGE_TIMESTAMP DESC
     FETCH FIRST 60 ROWS ONLY`,

  // Busy % over the time since the previous collection. UNIT_STORAGE_CAPACITY is in bytes.
  disks: `
    SELECT ASP_NUMBER, UNIT_NUMBER, UNIT_TYPE, RESOURCE_NAME, PERCENT_USED,
           UNIT_STORAGE_CAPACITY, ELAPSED_TIME, ELAPSED_PERCENT_BUSY
      FROM TABLE(QSYS2.SYSDISKSTAT(RESET_STATISTICS => 'NO')) X
     ORDER BY ASP_NUMBER, UNIT_NUMBER`,

  // Page faults per second in each memory pool, as on WRKSYSSTS. Pool 1 is the machine pool.
  // Shared pools that are defined but not in use (*SHRPOOL1-60, size 0) are left out in mapSnapshot.
  pools: `
    SELECT SYSTEM_POOL_ID, POOL_NAME, CURRENT_SIZE, ELAPSED_TIME, ELAPSED_DATABASE_FAULTS, ELAPSED_NON_DATABASE_FAULTS
      FROM TABLE(QSYS2.MEMORY_POOL(RESET_STATISTICS => 'NO')) X
     ORDER BY SYSTEM_POOL_ID`,

  // QINMEDIA holds copies of the IBM subsystem descriptions from the install media. They are never
  // started, and listing them made QBASE, QCTL and the rest look down twice.
  subsystems: `
    SELECT SUBSYSTEM_DESCRIPTION, SUBSYSTEM_DESCRIPTION_LIBRARY, STATUS,
           CURRENT_ACTIVE_JOBS, MAXIMUM_ACTIVE_JOBS
      FROM QSYS2.SUBSYSTEM_INFO
     WHERE SUBSYSTEM_DESCRIPTION_LIBRARY <> 'QINMEDIA'
     ORDER BY STATUS, SUBSYSTEM_DESCRIPTION`,

  // SUBSYSTEM_NAME and SUBSYSTEM_LIBRARY_NAME are set only while an active subsystem serves the queue
  // (null otherwise), so a queue with a subsystem is being served now.
  jobQueues: `
    SELECT JOB_QUEUE_NAME, JOB_QUEUE_LIBRARY, JOB_QUEUE_STATUS, SUBSYSTEM_NAME, SUBSYSTEM_LIBRARY_NAME, NUMBER_OF_JOBS
      FROM QSYS2.JOB_QUEUE_INFO
     WHERE NUMBER_OF_JOBS > 0 OR SUBSYSTEM_NAME IS NOT NULL
     ORDER BY NUMBER_OF_JOBS DESC
     FETCH FIRST 40 ROWS ONLY`,
};

/**
 * The statement that starts a new baseline for a table function just read with
 * RESET_STATISTICS => 'NO'. Its other arguments are kept the same (IBM: changing a filter value
 * also resets the statistics). COUNT(*) runs the function to its end. Null for a query with no
 * elapsed statistics, and for the views, which cannot be reset.
 * @param {string} sql
 * @returns {string | null}
 */
export function resetFor(sql) {
  const m = /TABLE\((QSYS2\.\w+)\(([^()]*RESET_STATISTICS => 'NO'[^()]*)\)\)/.exec(sql);
  return m ? `SELECT COUNT(*) AS N FROM TABLE(${m[1]}(${m[2].replace("RESET_STATISTICS => 'NO'", "RESET_STATISTICS => 'YES'")})) X` : null;
}

const num = (v) => (v == null ? 0 : Number(v));
const str = (v) => (v == null ? '' : String(v).trim());
// Binary columns arrive as bytes; show them as hex, as the IBM i does.
const hex = (v) => (v instanceof ArrayBuffer ? Buffer.from(v).toString('hex').toUpperCase()
  : ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex').toUpperCase()
  : str(v));
// A timestamp from an older query, read as the server's local time. Only used when the
// IBM i did not send its own "seconds ago" column.
const localTime = (v) => new Date(str(v).replace(/^(\d{4}-\d{2}-\d{2})[- ](\d{2})[.:](\d{2})[.:](\d{2})/, '$1T$2:$3:$4')).getTime();

// Whether a reading's elapsed figures cover a real interval. ELAPSED_TIME is whole seconds since the
// baseline: 0 means the baseline was set just now, so every elapsed value is 0 by definition, not
// because the system was idle. A query without the column (an older view) is taken as it is.
const measured = (row, name, fresh) => !fresh.has(name) && (row?.ELAPSED_TIME === undefined || num(row.ELAPSED_TIME) > 0);

// Interactive CPU and response time from the totals on the jobs query, when it has them.
function interactive(jobs, ok) {
  const j = jobs?.[0];
  if (!j || !ok || j.ALL_INTERACTIONS === undefined) return { interactiveCpuPct: null, responseSec: null };
  const n = num(j.ALL_INTERACTIONS);
  return {
    interactiveCpuPct: +num(j.ALL_INT_CPU).toFixed(2),
    // No interactions in the interval: no response time to report, rather than zero.
    responseSec: n > 0 ? +(num(j.ALL_RESPONSE_SECONDS) / n).toFixed(3) : null,
  };
}

// A count over every active job, from the window totals on the jobs query. An older variant of the
// query has no totals: then the rows are counted, if all of them came back. Otherwise null.
const JOBS_LIMIT = 300;
function jobsCount(jobs, col, type) {
  if (!jobs?.length) return null;
  if (jobs[0][col] != null) return num(jobs[0][col]);
  return jobs.length < JOBS_LIMIT ? jobs.filter((j) => str(j.JOB_TYPE) === type).length : null;
}

// QCTLSBSD reads 'QBASE     QSYS' (name, then library). Shown as QSYS/QBASE.
function controlling(v) {
  const [name, lib] = str(v).split(/\s+/);
  return name ? `${lib || '*LIBL'}/${name}` : '';
}

/**
 * Map raw rows into the same shape demo.js produces. Elapsed figures that cover no real interval
 * are null ("no data"), never 0.
 * @param {Record<string, any[]>} r rows by query name
 * @param {{ fresh?: Set<string> }} [o] fresh: queries whose statistics this connection has not
 *   reset yet, so their elapsed figures run from a baseline Lookout did not set
 */
export function mapSnapshot(r, { fresh = new Set() } = {}) {
  const sys = r.system?.[0] || {};
  const cpuOk = measured(sys, 'system', fresh) && sys.ELAPSED_CPU_USED != null;
  const jobsOk = measured(r.jobs?.[0], 'jobs', fresh), disksOk = measured(r.disks?.[0], 'disks', fresh), poolsOk = measured(r.pools?.[0], 'pools', fresh);
  const rel = r.release?.[0] || {};
  const cpus = num(sys.CONFIGURED_CPUS) || 1;
  const now = Date.now();
  return {
    source: 'live',
    timestamp: now,
    system: {
      name: str(sys.HOST_NAME) || 'IBM i',
      model: rel.MACHINE_MODEL ? `IBM Power model ${str(rel.MACHINE_MODEL)}` : 'IBM Power',
      release: rel.OS_VERSION ? `V${str(rel.OS_VERSION)}R${str(rel.OS_RELEASE)}` : '',
      cpus,
      mainStorageGB: Math.round(num(sys.MAIN_STORAGE_SIZE) / 1024 / 1024), // reported in KB
      // QCTLSBSD as 'library/name', or '' when it could not be read.
      controllingSubsystem: controlling(rel.CONTROLLING_SUBSYSTEM),
    },
    status: {
      cpuPct: cpuOk ? +num(sys.ELAPSED_CPU_USED).toFixed(1) : null,
      // Seconds the CPU figure covers, when the IBM i says.
      cpuSpanSec: cpuOk && sys.ELAPSED_TIME != null ? num(sys.ELAPSED_TIME) : null,
      totalJobs: num(sys.TOTAL_JOBS_IN_SYSTEM),
      activeJobs: num(sys.ACTIVE_JOBS_IN_SYSTEM),
      // Counted from the job list (see the jobs query). Without it, BATCH_RUNNING when the older
      // SYSTEM_STATUS_INFO view sent it, else no data. INTERACTIVE_JOBS_IN_SYSTEM is never used: it is a percentage.
      interactiveJobs: jobsCount(r.jobs, 'ALL_INT_JOBS', 'INT'),
      batchRunning: jobsCount(r.jobs, 'ALL_BATCH_JOBS', 'BCH') ?? (sys.BATCH_RUNNING == null ? null : num(sys.BATCH_RUNNING)),
      activeThreads: num(sys.ACTIVE_THREADS_IN_SYSTEM),
      aspUsedPct: +num(sys.SYSTEM_ASP_USED).toFixed(2),
      aspTotalGB: Math.round(num(sys.SYSTEM_ASP_STORAGE) / 1000), // reported in millions of bytes; GB here are 10^9 bytes, as for the disks
      tempStorageMB: num(sys.CURRENT_TEMPORARY_STORAGE),
      ...interactive(r.jobs, jobsOk),
    },
    jobs: (r.jobs || []).map((j) => {
      const [number, user, name] = str(j.JOB_NAME).split('/');
      return {
        name: name || str(j.JOB_NAME), user: user || str(j.AUTHORIZATION_NAME), number: number || '',
        subsystem: str(j.SUBSYSTEM), type: str(j.JOB_TYPE),
        function: j.FUNCTION ? `${str(j.FUNCTION_TYPE)}-${str(j.FUNCTION)}` : '',
        status: str(j.JOB_STATUS), cpuPct: jobsOk ? +num(j.ELAPSED_CPU_PERCENTAGE).toFixed(2) : null,
        cpuTimeMs: num(j.CPU_TIME), diskIO: num(j.TOTAL_DISK_IO_COUNT),
        threads: num(j.THREAD_COUNT), tempMB: num(j.TEMPORARY_STORAGE),
        elapsedMs: j.JOB_ACTIVE_SECONDS != null ? Math.max(0, num(j.JOB_ACTIVE_SECONDS) * 1000)
          : j.JOB_ACTIVE_TIME ? Math.max(0, now - localTime(j.JOB_ACTIVE_TIME)) || null : null,
      };
    }),
    messages: (r.messages || []).map((m) => ({
      key: hex(m.MESSAGE_KEY), id: str(m.MESSAGE_ID) || 'IMPROMPTU', type: str(m.MESSAGE_TYPE),
      severity: num(m.SEVERITY), text: str(m.MESSAGE_TEXT),
      time: m.MESSAGE_AGE_SECONDS != null ? now - Math.max(0, num(m.MESSAGE_AGE_SECONDS)) * 1000
        : localTime(m.MESSAGE_TIMESTAMP) || now,
      fromUser: str(m.FROM_USER), fromJob: str(m.FROM_JOB), needsReply: num(m.NEEDS_REPLY) === 1,
    })),
    disks: (r.disks || []).map((d) => ({
      asp: num(d.ASP_NUMBER), unit: num(d.UNIT_NUMBER), type: str(d.UNIT_TYPE), resource: str(d.RESOURCE_NAME),
      capacityGB: Math.round(num(d.UNIT_STORAGE_CAPACITY) / 1e9), pctUsed: num(d.PERCENT_USED), busyPct: disksOk && d.ELAPSED_PERCENT_BUSY != null ? num(d.ELAPSED_PERCENT_BUSY) : null,
    })),
    pools: (r.pools || []).filter((p) => num(p.CURRENT_SIZE) > 0).map((p) => ({
      id: num(p.SYSTEM_POOL_ID), name: str(p.POOL_NAME), sizeMB: num(p.CURRENT_SIZE),
      faults: poolsOk ? +(num(p.ELAPSED_DATABASE_FAULTS) + num(p.ELAPSED_NON_DATABASE_FAULTS)).toFixed(1) : null,
    })),
    subsystems: (r.subsystems || []).map((s) => ({
      name: str(s.SUBSYSTEM_DESCRIPTION), library: str(s.SUBSYSTEM_DESCRIPTION_LIBRARY), status: str(s.STATUS),
      active: num(s.CURRENT_ACTIVE_JOBS),
      max: s.MAXIMUM_ACTIVE_JOBS == null || num(s.MAXIMUM_ACTIVE_JOBS) <= 0 ? null : num(s.MAXIMUM_ACTIVE_JOBS),
    })),
    jobQueues: (r.jobQueues || []).map((q) => ({
      name: str(q.JOB_QUEUE_NAME), library: str(q.JOB_QUEUE_LIBRARY), status: str(q.JOB_QUEUE_STATUS),
      subsystem: str(q.SUBSYSTEM_NAME), subsystemLibrary: str(q.SUBSYSTEM_LIBRARY_NAME), waiting: num(q.NUMBER_OF_JOBS),
    })),
  };
}
