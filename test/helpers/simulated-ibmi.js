// A simulated IBM i behind a stand-in for the odbc package. It answers Lookout for i's real queries
// (server/queries.js) and behaves as IBM documents in the places where Lookout depends on it, so a
// test fails if the queries rely on behaviour the real system doesn't have. (The earlier stand-in
// returned whatever a test asked for, which is how "reset on every call" reading 0% got through.)
//
// What it follows, from IBM's documentation for IBM i 7.4:
// - SYSTEM_STATUS, ACTIVE_JOB_INFO, SYSDISKSTAT and MEMORY_POOL keep their statistics baseline per
//   connection. RESET_STATISTICS => 'YES' resets it *before* the data is gathered ("reset to zero,
//   as if this were the first call", QWCRSSTS), so that call reports ELAPSED_TIME 0 and elapsed
//   values of 0. 'NO', the default, reports the time since the baseline.
// - ACTIVE_JOB_INFO's first call in a connection always resets ("Elapsed data will not get returned
//   the first time"), and so does a change of its other arguments. The other three, never reset in
//   a connection, report since an older baseline: here, the simulated system's start.
// - SQL_ATTR_QUERY_TIMEOUT (node-odbc's query(sql, { timeout })) is compared with the optimizer's
//   *estimate*, and a nonzero value overrides QQRYTIMLMT. A query estimated over the limit is
//   refused with SQL0666 before it runs.
// - ELAPSED_TIME is whole seconds.

const FUNCS = ['SYSTEM_STATUS', 'ACTIVE_JOB_INFO', 'SYSDISKSTAT', 'MEMORY_POOL'];

/**
 * @param {object} o
 * @param {{ t: number }} o.clock milliseconds; the test moves it on
 * @param {(t: number) => number} o.cpu the partition's CPU % at time t
 * @param {Record<string, number>} [o.estimates] optimizer estimates in seconds, by query kind
 * @param {number | null} [o.qqrytimlmt] the QQRYTIMLMT system value in seconds, null for *NOMAX
 * @param {number} [o.queryMs] how long each statement takes on the clock
 */
export function simulatedIbmi({ clock, cpu, estimates = {}, qqrytimlmt = null, queryMs = 20 }) {
  const startedAt = clock.t;
  const log = { connects: 0, statements: [] };
  let generation = 0;
  const err = (state, message) => Object.assign(new Error(message), { odbcErrors: [{ state, message }] });

  // Average CPU % over [a, b), in 10 ms steps.
  const avgCpu = (a, b) => {
    if (b <= a) return 0;
    let sum = 0, n = 0;
    for (let t = a; t < b; t += 10) { sum += cpu(t); n++; }
    return sum / n;
  };

  const kindOf = (sql) => {
    const f = FUNCS.find((x) => sql.includes(`QSYS2.${x}(`));
    if (f) return f;
    if (sql.includes('MESSAGE_QUEUE_INFO')) return 'messages';
    if (sql.includes('SUBSYSTEM_INFO')) return 'subsystems';
    if (sql.includes('JOB_QUEUE_INFO')) return 'jobQueues';
    if (sql.includes('ENV_SYS_INFO')) return 'release';
    if (sql.includes("'QQRYTIMLMT'")) return 'sysval';
    return 'other';
  };

  const JOBS = [
    { name: '123456/QUSER/BIGBATCH', share: 0.8, type: 'BCH', status: 'RUN' },
    { name: '123457/QUSER/SMALL', share: 0.2, type: 'BCH', status: 'RUN' },
    { name: '123458/QUSER/STUCK', share: 0, type: 'BCH', status: 'MSGW' },
  ];

  /** @returns {any[]} */
  function rows(kind, from, to) {
    const secs = Math.floor((to - from) / 1000);
    // The IBM i works the average out over the exact interval, then reports it rounded.
    const c = secs > 0 ? avgCpu(from, to) : 0;
    switch (kind) {
      case 'SYSTEM_STATUS':
        return [{ HOST_NAME: 'SIMI', ELAPSED_TIME: secs, ELAPSED_CPU_USED: +c.toFixed(2), TOTAL_JOBS_IN_SYSTEM: 500, ACTIVE_JOBS_IN_SYSTEM: 183, INTERACTIVE_JOBS_IN_SYSTEM: 0, BATCH_RUNNING: 3, ACTIVE_THREADS_IN_SYSTEM: 900, SYSTEM_ASP_USED: 1.3, SYSTEM_ASP_STORAGE: 1000000, CURRENT_TEMPORARY_STORAGE: 2000, CONFIGURED_CPUS: 1, MAIN_STORAGE_SIZE: 16777216 }];
      case 'ACTIVE_JOB_INFO':
        return JOBS.map((j) => ({ JOB_NAME: j.name, AUTHORIZATION_NAME: 'QUSER', SUBSYSTEM: 'QBATCH', JOB_TYPE: j.type, FUNCTION_TYPE: null, FUNCTION: null, JOB_STATUS: j.status, ELAPSED_TIME: secs, ELAPSED_CPU_PERCENTAGE: +(c * j.share).toFixed(2), CPU_TIME: 1000, TOTAL_DISK_IO_COUNT: 10, THREAD_COUNT: 1, TEMPORARY_STORAGE: 5, JOB_ACTIVE_SECONDS: 3600, ALL_INT_CPU: 0, ALL_INTERACTIONS: 0, ALL_RESPONSE_SECONDS: 0 }));
      case 'SYSDISKSTAT':
        return [{ ASP_NUMBER: 1, UNIT_NUMBER: 1, UNIT_TYPE: '6B22', RESOURCE_NAME: 'DMP001', PERCENT_USED: 40, UNIT_STORAGE_CAPACITY: 100e9, ELAPSED_TIME: secs, ELAPSED_PERCENT_BUSY: +(c / 2).toFixed(1) }];
      case 'MEMORY_POOL':
        return [{ SYSTEM_POOL_ID: 1, POOL_NAME: '*MACHINE', CURRENT_SIZE: 1000, ELAPSED_TIME: secs, ELAPSED_DATABASE_FAULTS: +(c / 10).toFixed(1), ELAPSED_NON_DATABASE_FAULTS: 0 }];
      case 'messages':
        return [{ MESSAGE_KEY: '00000001', MESSAGE_ID: 'CPA0701', MESSAGE_TYPE: 'INQUIRY', SEVERITY: 99, MESSAGE_TEXT: 'Reply needed (C D I R)', MESSAGE_AGE_SECONDS: 60, FROM_USER: 'QUSER', FROM_JOB: '123458/QUSER/STUCK', NEEDS_REPLY: 1 }];
      case 'subsystems':
        return [{ SUBSYSTEM_DESCRIPTION: 'QBATCH', SUBSYSTEM_DESCRIPTION_LIBRARY: 'QSYS', STATUS: 'ACTIVE', CURRENT_ACTIVE_JOBS: 3, MAXIMUM_ACTIVE_JOBS: 0 }];
      case 'jobQueues':
        return [{ JOB_QUEUE_NAME: 'QBATCH', JOB_QUEUE_LIBRARY: 'QGPL', JOB_QUEUE_STATUS: 'RELEASED', SUBSYSTEM_NAME: 'QBATCH', NUMBER_OF_JOBS: 2 }];
      case 'sysval':
        return [{ C: qqrytimlmt == null ? '*NOMAX' : String(qqrytimlmt), N: null }];
      case 'release':
        return [{ OS_VERSION: '7', OS_RELEASE: '4', MACHINE_MODEL: '41G' }];
      default:
        return [];
    }
  }

  return {
    log,
    /** Break every open connection, as a network drop or an ended QZDASOINIT job would. */
    dropConnections() { generation++; },
    async connect() {
      log.connects++;
      const baseline = {}, args = {}, mine = generation;
      return {
        /** @param {string} sql @param {{ timeout?: number }} [opts] @returns {Promise<any[]>} */
        async query(sql, opts = {}) {
          if (mine !== generation) throw err('08S01', 'Communication link failure.');
          const kind = kindOf(sql);
          log.statements.push({ kind, sql, opts });
          const limit = opts.timeout ? opts.timeout : qqrytimlmt;
          if (limit != null && (estimates[kind] ?? 0.001) > limit) throw err('57005', '[IBM][System i Access ODBC Driver][DB2 for i5/OS]SQL0666 - SQL query exceeds specified limit or threshold.');
          clock.t += queryMs;
          const now = clock.t;
          if (FUNCS.includes(kind)) {
            const m = new RegExp(`QSYS2\\.${kind}\\(([^()]*)\\)`).exec(sql);
            const a = m ? m[1] : '';
            const reset = /RESET_STATISTICS\s*=>\s*'YES'/.test(a);
            const rest = a.replace(/RESET_STATISTICS\s*=>\s*'(YES|NO)'\s*,?\s*/, '').trim();
            const implicit = kind === 'ACTIVE_JOB_INFO' && (baseline[kind] == null || args[kind] !== rest);
            if (reset || implicit) baseline[kind] = now; // reset first, then gather
            args[kind] = rest;
            const from = baseline[kind] ?? startedAt;
            const out = rows(kind, from, now);
            return /COUNT\(\*\)/.test(sql) ? [{ N: out.length }] : out;
          }
          return rows(kind, 0, now);
        },
        async close() {},
      };
    },
  };
}
