// The live data source: runs the IBM i SQL services queries over ODBC and maps the rows to a snapshot.
// The engine (public/js/engine.js) calls source() once per collection and knows nothing about ODBC.
import { QUERIES, OPTIONAL, FALLBACKS, mapSnapshot, resetFor } from './queries.js';

/**
 * Every message the driver gave for an error, with its SQLSTATE and code, so nothing is hidden.
 * @param {any} e
 */
export function fullError(e) {
  const list = e?.odbcErrors?.length ? e.odbcErrors : null;
  if (!list) return e?.message || String(e);
  return list.map((x) => `${x.message}${x.state ? ` (SQLSTATE ${x.state}${x.code != null ? `, code ${x.code}` : ''})` : ''}`).join(' ');
}

/**
 * A query error in words a person can act on.
 * @param {string} msg the driver's full text (fullError)
 * @param {{ qqrytimlmt?: string | null }} [facts] what Lookout could read about the system's limits
 */
export function explainQueryError(msg, { qqrytimlmt } = {}) {
  if (/SQL0666/.test(msg)) {
    const sv = qqrytimlmt ? ` QQRYTIMLMT is ${qqrytimlmt} on this system.` : '';
    return `${msg} Why: the IBM i would not run this query because it is over a limit or threshold set on the IBM i, checked against the optimizer's estimate before the query starts (it was refused in milliseconds). It is not an authority problem, and Lookout for i sets no limit of its own. The limits that do this: the query time limit (the QQRYTIMLMT system value, or CHGQRYA QRYTIMLMT for the job), the query storage limit (CHGQRYA QRYSTGLMT), a QAQQINI options file used by the QZDASOINIT jobs, or a Query Supervisor threshold.${sv} The joblog of the QZDASOINIT job (message CPA4259 or SQL0666) names the limit and the estimate.`;
  }
  if (/SQL0551|SQL0552|CPF2189|CPF9802|not authorized/i.test(msg)) return `${msg} The profile Lookout for i signs on with is not authorized to this.`;
  return msg;
}

/** Reject with "<what> timed out after <ms> ms" if p has not settled by then. */
export const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms))]);

class QueryTimeout extends Error {}

/**
 * @param {object} o
 * @param {{ connect: (cs: string) => Promise<any> }} o.odbc the odbc package (or a stand-in for tests)
 * @param {string} o.connectionString
 * @param {number} o.queryTimeoutMs
 * @param {{ info: Function, warn: Function }} o.log
 * @param {object} [o.queries] QUERIES, OPTIONAL, FALLBACKS, mapSnapshot and resetFor, for tests
 */
export function createLiveSource({ odbc, connectionString, queryTimeoutMs, log, queries = { QUERIES, OPTIONAL, FALLBACKS, mapSnapshot, resetFor } }) {
  const { QUERIES: Q, OPTIONAL: OPT, FALLBACKS: FB, mapSnapshot: map, resetFor: resetOf = () => null } = queries;
  let conn = null, lastFailed = '';
  // Statements whose statistics this connection has reset at least once. The baseline belongs to
  // the connection, so a new connection starts with none and its first reading is "no data".
  let baselined = new Set();
  const resetWarned = new Set();
  // Which variant of each query works on this system (0 = the query itself), and why the first failed.
  const preferred = {}, fallbackWhy = {};
  // A query that ran past QUERY_TIMEOUT_MS and may still be running on the IBM i. Lookout stops
  // waiting for it, but it cannot cancel it from here (the odbc package has no cancel call), so
  // its connection is set aside and closed once the query ends, and no new connection is opened
  // while it runs. That keeps a struggling IBM i from piling up one abandoned query per cycle.
  let stuck = null;
  // QUERY_TIMEOUT_MS is measured here, on the clock. It is deliberately not passed to the driver
  // as SQL_ATTR_QUERY_TIMEOUT: IBM i compares that attribute with the optimizer's *estimate* of a
  // query's run time, not the time it takes, and refuses up front (SQL0666) any query estimated
  // over it. That refused the messages, subsystems and job queue queries in 12 to 20 ms on a real
  // system. A nonzero value also overrides the system's own QQRYTIMLMT. Without it, QQRYTIMLMT
  // (or QAQQINI) applies as the IBM i is set up, and explainQueryError says so if it refuses.
  const QUERY_TIMEOUT_S = Math.max(1, Math.ceil(queryTimeoutMs / 1000));
  const abandon = (c, p, what) => {
    stuck = { what, since: Date.now() };
    conn = null;
    p.catch(() => {}).finally(() => { stuck = null; c?.close().catch(() => {}); log.info('abandoned query finished; its connection is closed', { query: what }); });
  };

  async function source() {
    if (stuck) throw new Error(`${stuck.what} is still running on the IBM i after ${Math.round((Date.now() - stuck.since) / 1000)} s. Lookout for i waits for it to end before it connects again.`);
    try {
      if (!conn) {
        const p = odbc.connect(connectionString);
        baselined = new Set();
        try { conn = await withTimeout(p, queryTimeoutMs, 'Connecting'); } catch (e) {
          p.then((c) => c.close()).catch(() => {}); // a late connection is closed, not leaked
          throw e;
        }
      }
      const rows = {}, timings = {}, queryErrors = {}, queryFallbacks = {}, fresh = new Set();
      const run = async (name, sql) => {
        const c = conn, p = c.query(sql);
        try { return await withTimeout(p, QUERY_TIMEOUT_S * 1000, `Query ${name}`); } catch (e) {
          if (!/timed out after/.test(e.message)) throw e;
          abandon(c, p, `Query ${name}`);
          throw new QueryTimeout(`Query ${name} did not finish within ${QUERY_TIMEOUT_S} s. Lookout for i stopped waiting and set its connection aside.`);
        }
      };
      for (const [name, sql] of Object.entries(Q)) {
        const t0 = performance.now();
        // The query itself, then its older-release variants. Start with the one that worked last
        // time, so a system that needs a fallback doesn't run a failing query on every collection.
        const variants = [[null, sql], ...(FB[name] || [])];
        const order = [preferred[name] || 0, ...variants.keys()].filter((i, k, a) => a.indexOf(i) === k);
        let done = false, firstErr = null, lastErr = null;
        for (const i of order) {
          const [label, q] = variants.at(i);
          try {
            rows[name] = await run(name, q);
            // Start the next interval now: see QUERIES in queries.js.
            const reset = resetOf(q);
            if (reset) {
              if (!baselined.has(q)) fresh.add(name);
              try { await run(name, reset); baselined.add(q); } catch (e) {
                if (e instanceof QueryTimeout) throw e;
                baselined.delete(q);
                if (!resetWarned.has(name)) { resetWarned.add(name); log.warn('could not reset statistics; the next reading covers a longer time', { query: name, error: fullError(e) }); }
              }
            }
            if (label) {
              queryFallbacks[name] = `Using ${label}${fallbackWhy[name] ? `: ${fallbackWhy[name]}` : ''}`;
              if (preferred[name] !== i) log.info('using an older-release query', { query: name, variant: label, reason: fallbackWhy[name] || null });
            }
            preferred[name] = i;
            done = true;
            break;
          } catch (e) {
            // A timeout is not a missing column: trying an older variant on a busy system only adds load.
            if (e instanceof QueryTimeout) throw e;
            const text = fullError(e);
            const msg = explainQueryError(text, /SQL0666/.test(text) ? { qqrytimlmt: await systemLimit() } : {});
            if (i === 0) fallbackWhy[name] = msg;
            firstErr ??= msg; lastErr = e;
          }
        }
        if (!done) {
          if (!OPT.has(name)) throw lastErr;
          rows[name] = [];
          queryErrors[name] = fallbackWhy[name] || firstErr;
        }
        timings[name] = +(performance.now() - t0).toFixed(1);
      }
      const failed = Object.keys(queryErrors).sort().join(',');
      if (failed !== lastFailed) {
        if (failed) log.warn('some queries failed; showing the rest', { queryErrors });
        else if (lastFailed) log.info('all queries succeeding again');
        lastFailed = failed;
      }
      return { snapshot: map(rows, { fresh }), timings, queryErrors, queryFallbacks };
    } catch (e) {
      // Reconnect next time. A connection with an abandoned query is closed when that query ends.
      if (!(e instanceof QueryTimeout)) {
        const c = conn; conn = null;
        try { await c?.close(); } catch {}
      }
      throw new Error(e.odbcErrors?.[0]?.message || e.message, { cause: e });
    }
  }

  // The QQRYTIMLMT system value, read once (only after a query is refused with SQL0666) to say which
  // limit is likely in the way. Null when it cannot be read.
  let limitRead = null;
  function systemLimit() {
    limitRead ??= (async () => {
      try {
        const [r] = await withTimeout(conn.query("SELECT TRIM(CURRENT_CHARACTER_VALUE) AS C, CURRENT_NUMERIC_VALUE AS N FROM QSYS2.SYSTEM_VALUE_INFO WHERE SYSTEM_VALUE_NAME = 'QQRYTIMLMT'"), queryTimeoutMs, 'Reading QQRYTIMLMT');
        const v = r?.C || (r?.N != null ? `${r.N} seconds` : null);
        return v || null;
      } catch { return null; }
    })();
    return limitRead;
  }

  async function close() { try { await conn?.close(); } catch {} }

  return { source, close };
}
