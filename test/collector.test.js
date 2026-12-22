// The live collector against a stand-in for the odbc package: fallbacks, optional queries,
// time limits and reconnecting. No IBM i needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveSource, withTimeout } from '../server/collector.js';

const quiet = { info() {}, warn() {} };
const queries = (over = {}) => ({
  QUERIES: { status: 'SELECT status', jobs: 'SELECT jobs' },
  OPTIONAL: new Set(['jobs']),
  FALLBACKS: { status: [['the 7.3 query', 'SELECT status73']] },
  mapSnapshot: (rows) => ({ rows }),
  ...over,
});

// answers: sql -> rows, an Error to throw, or a function returning a promise.
function fakeOdbc(answers) {
  const log = { connects: 0, closes: 0, queries: [] };
  return {
    log,
    async connect() {
      log.connects++;
      return {
        async query(sql, opts) {
          log.queries.push([sql, opts]);
          const a = answers[sql];
          if (typeof a === 'function') return a();
          if (a instanceof Error) throw a;
          return a ?? [];
        },
        async close() { log.closes++; },
      };
    },
  };
}

test('runs every query and maps the rows', async () => {
  const odbc = fakeOdbc({ 'SELECT status': [{ cpu: 5 }], 'SELECT jobs': [{ n: 1 }] });
  const { source } = createLiveSource({ odbc, connectionString: 'x', queryTimeoutMs: 1000, log: quiet, queries: queries() });
  const r = await source();
  assert.deepEqual(r.snapshot, { rows: { status: [{ cpu: 5 }], jobs: [{ n: 1 }] } });
  assert.deepEqual(r.queryErrors, {});
  assert.ok(r.timings.status >= 0);
  // No driver time limit: IBM i would check it against the optimizer's estimate (SQL0666).
  assert.equal(odbc.log.queries[0][1], undefined);
});

test('falls back to an older-release query, and starts with it next time', async () => {
  const err = Object.assign(new Error('x'), { odbcErrors: [{ message: 'Column FOO not found.' }] });
  const odbc = fakeOdbc({ 'SELECT status': err, 'SELECT status73': [{ cpu: 1 }] });
  const { source } = createLiveSource({ odbc, connectionString: 'x', queryTimeoutMs: 1000, log: quiet, queries: queries() });
  const r = await source();
  assert.equal(r.queryFallbacks.status, 'Using the 7.3 query: Column FOO not found.');
  await source();
  const ran = odbc.log.queries.map(([sql]) => sql);
  assert.deepEqual(ran, ['SELECT status', 'SELECT status73', 'SELECT jobs', 'SELECT status73', 'SELECT jobs']);
});

test('an optional query that fails leaves its rows empty and is reported', async () => {
  const odbc = fakeOdbc({ 'SELECT jobs': new Error('Not authorized to QSYS2/ACTIVE_JOB_INFO') });
  const { source } = createLiveSource({ odbc, connectionString: 'x', queryTimeoutMs: 1000, log: quiet, queries: queries() });
  const r = await source();
  assert.deepEqual(r.snapshot.rows.jobs, []);
  assert.match(r.queryErrors.jobs, /Not authorized/);
});

test('a required query that fails fails the collection and drops the connection', async () => {
  const odbc = fakeOdbc({ 'SELECT status': new Error('boom'), 'SELECT status73': new Error('boom73') });
  const { source } = createLiveSource({ odbc, connectionString: 'x', queryTimeoutMs: 1000, log: quiet, queries: queries() });
  await assert.rejects(source(), /boom73/);
  assert.equal(odbc.log.closes, 1);
  await assert.rejects(source());
  assert.equal(odbc.log.connects, 2);
});

test('SQL0666 keeps every driver message and says why, without blaming authority', async () => {
  const e = Object.assign(new Error('x'), { odbcErrors: [{ state: '57005', code: -666, message: 'SQL0666 - SQL query exceeds specified limit or threshold.' }] });
  const odbc = fakeOdbc({ 'SELECT jobs': e });
  const { source } = createLiveSource({ odbc, connectionString: 'x', queryTimeoutMs: 1000, log: quiet, queries: queries() });
  const r = await source();
  assert.match(r.queryErrors.jobs, /SQLSTATE 57005, code -666/);
  assert.match(r.queryErrors.jobs, /not an authority problem/);
});

test('a query that never answers is abandoned; no new connection until it ends', { timeout: 10000 }, async () => {
  /** @type {(rows: any) => void} */
  let finish;
  const hang = new Promise((r) => { finish = r; });
  const odbc = fakeOdbc({ 'SELECT status': () => hang });
  const { source } = createLiveSource({ odbc, connectionString: 'x', queryTimeoutMs: 1, log: quiet, queries: queries() });
  await assert.rejects(source(), /did not finish within 1 s/);
  await assert.rejects(source(), /still running on the IBM i/);
  assert.equal(odbc.log.connects, 1);
  finish([]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(odbc.log.closes, 1);
  await source(); // connects again
  assert.equal(odbc.log.connects, 2);
});

test('withTimeout', async () => {
  assert.equal(await withTimeout(Promise.resolve(1), 50, 'x'), 1);
  await assert.rejects(withTimeout(new Promise(() => {}), 10, 'Thing'), /Thing timed out after 10 ms/);
});
