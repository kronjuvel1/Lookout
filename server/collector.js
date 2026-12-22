// The live data source: runs the IBM i SQL services queries over ODBC and maps the rows to a snapshot.
// The engine (public/js/engine.js) calls source() once per collection and knows nothing about ODBC.
import { QUERIES, OPTIONAL, FALLBACKS, mapSnapshot } from './queries.js';

/** Reject with "<what> timed out after <ms> ms" if p has not settled by then. */
export const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms))]);

class QueryTimeout extends Error {}

/**
 * @param {object} o
 * @param {{ connect: (cs: string) => Promise<any> }} o.odbc the odbc package (or a stand-in for tests)
 * @param {string} o.connectionString
 * @param {number} o.queryTimeoutMs
 * @param {{ info: Function, warn: Function }} o.log
 * @param {object} [o.queries] QUERIES, OPTIONAL, FALLBACKS and mapSnapshot, for tests
 */
export function createLiveSource({ odbc, connectionString, queryTimeoutMs, log, queries = { QUERIES, OPTIONAL, FALLBACKS, mapSnapshot } }) {
  const { QUERIES: Q, OPTIONAL: OPT, FALLBACKS: FB, mapSnapshot: map } = queries;
  let conn = null, lastFailed = '';
  // Which variant of each query works on this system (0 = the query itself), and why the first failed.
  const preferred = {}, fallbackWhy = {};
  // A query that ran past QUERY_TIMEOUT_MS and may still be running on the IBM i. Lookout stops
  // waiting for it, but it cannot cancel it from here (the odbc package has no cancel call), so
  // its connection is set aside and closed once the query ends, and no new connection is opened
  // while it runs. That keeps a struggling IBM i from piling up one abandoned query per cycle.
  let stuck = null;
  // Also asks the driver for a statement time limit (SQL_ATTR_QUERY_TIMEOUT, whole seconds), so the
  // IBM i can end the query itself where it honours it.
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
        try { conn = await withTimeout(p, queryTimeoutMs, 'Connecting'); } catch (e) {
          p.then((c) => c.close()).catch(() => {}); // a late connection is closed, not leaked
          throw e;
        }
      }
      const rows = {}, timings = {}, queryErrors = {}, queryFallbacks = {};
      const run = async (name, sql) => {
        const c = conn, p = c.query(sql, { timeout: QUERY_TIMEOUT_S });
        // Wait a little past the driver's limit, so a query the IBM i ends itself comes back as an error.
        try { return await withTimeout(p, QUERY_TIMEOUT_S * 1000 + 2000, `Query ${name}`); } catch (e) {
          if (e.odbcErrors?.[0]?.state === 'HYT00') throw new QueryTimeout(`Query ${name} ran past ${QUERY_TIMEOUT_S} s and the IBM i ended it.`);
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
            const msg = e.odbcErrors?.[0]?.message || e.message;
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
      return { snapshot: map(rows), timings, queryErrors, queryFallbacks };
    } catch (e) {
      // Reconnect next time. A connection with an abandoned query is closed when that query ends.
      if (!(e instanceof QueryTimeout)) {
        const c = conn; conn = null;
        try { await c?.close(); } catch {}
      }
      throw new Error(e.odbcErrors?.[0]?.message || e.message, { cause: e });
    }
  }

  async function close() { try { await conn?.close(); } catch {} }

  return { source, close };
}
