// The fast lane (server/live.js): it reads only while watched, keeps its own statistics baseline,
// keeps its own load under a ceiling, and measures what it costs. Plus the /api/live stream end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFastLane, createLiveReader, OWN_CPU_SQL } from '../server/live.js';
import { createLiveSource } from '../server/collector.js';
import { simulatedIbmi } from './helpers/simulated-ibmi.js';
import { startServer } from './helpers/server.js';
import { hashPassword } from '../server/auth.js';

const quiet = { info() {}, warn() {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A reader that counts its calls; each one takes `ms` of real time.
 * @param {{ ms?: number, fail?: (n: number) => boolean, cpuMs?: (n: number) => number | null }} [o]
 */
function fakeReader({ ms = 0, fail = () => false, cpuMs = () => null } = {}) {
  const r = { calls: 0, measured: 0, closes: 0 };
  r.read = async ({ measureCost }) => {
    r.calls++;
    if (measureCost) r.measured++;
    if (ms) await wait(ms);
    if (fail(r.calls)) throw new Error('Communication link failure.');
    return { status: { cpuPct: 12.5, activeJobs: 180, aspUsedPct: 40, extra: 'not sent' }, cpus: 2, ms, jobCpuMs: cpuMs(r.calls) };
  };
  r.close = async () => { r.closes++; };
  return r;
}

test('reads nothing until someone watches, and stops when the last viewer leaves', async () => {
  const rd = fakeReader();
  const lane = createFastLane({ read: rd.read, close: rd.close, intervalMs: 1000, idleCloseMs: 50, log: quiet });
  await wait(30);
  assert.equal(rd.calls, 0);
  const got = [];
  const stop = lane.watch((type, data) => got.push([type, data]));
  await wait(20);
  assert.equal(rd.calls, 1);
  assert.equal(got[0][0], 'reading');
  assert.deepEqual(got[0][1].status, { cpuPct: 12.5, activeJobs: 180, aspUsedPct: 40 }); // only the light figures
  assert.equal(lane.state().running, true);
  assert.equal(lane.state().viewers, 1);
  stop();
  assert.equal(lane.state().running, false);
  await wait(80);
  assert.equal(rd.closes, 1, 'the connection is closed once nobody has watched for a while');
  await lane.shutdown();
});

test('a viewer who comes back before the idle time keeps the connection', async () => {
  const rd = fakeReader();
  const lane = createFastLane({ read: rd.read, close: rd.close, intervalMs: 1000, idleCloseMs: 100, log: quiet });
  lane.watch(() => {})();
  await wait(20);
  const stop = lane.watch(() => {});
  await wait(150);
  assert.equal(rd.closes, 0);
  stop();
  await lane.shutdown();
});

test('never reads more often than once a second, and 0 turns it off', async () => {
  const rd = fakeReader();
  const fast = createFastLane({ read: rd.read, intervalMs: 10, log: quiet });
  assert.equal(fast.state().intervalMs, 1000);
  const off = createFastLane({ read: rd.read, intervalMs: 0, log: quiet });
  const stop = off.watch(() => {});
  await wait(20);
  assert.equal(rd.calls, 0);
  assert.equal(off.state().enabled, false);
  stop();
});

test('slows itself down so its database job is busy at most 10% of the time', async () => {
  const rd = fakeReader({ ms: 150 });
  const lane = createFastLane({ read: rd.read, intervalMs: 1000, log: quiet });
  const stop = lane.watch(() => {});
  await wait(200);
  const s = lane.state();
  assert.equal(s.slowed, true);
  assert.ok(s.everyMs >= 1450, `every ${s.everyMs} ms`); // 150 ms of work in at least 1.5 s
  assert.ok(s.busyShare <= 0.1001);
  stop(); await lane.shutdown();
});

test('backs off after a failure and says why', async () => {
  const rd = fakeReader({ fail: (n) => n === 1 });
  const got = [];
  const lane = createFastLane({ read: rd.read, intervalMs: 1000, log: quiet });
  const stop = lane.watch((type, data) => got.push([type, data]));
  await wait(20);
  const s = lane.state();
  assert.equal(s.failures, 1);
  assert.equal(s.everyMs, 2000);
  assert.match(s.lastError.message, /link failure/);
  assert.equal(got[0][0], 'lane');
  stop(); await lane.shutdown();
});

test('measures the CPU its own database job used, as a share of the partition', async () => {
  let t = 0;
  const rd = fakeReader({ cpuMs: (n) => (n === 1 ? 1000 : 1300) });
  const lane = createFastLane({ read: rd.read, intervalMs: 1000, log: quiet, now: () => t });
  const stop = lane.watch(() => {});
  await wait(10);
  assert.equal(rd.measured, 1);
  assert.equal(lane.state().cost, null); // one mark is not a measurement yet
  stop(); // pause, then come back 30 s later
  t = 30000;
  const stop2 = lane.watch(() => {});
  await wait(10);
  const c = lane.state().cost;
  assert.equal(c.cpuMs, 300);
  assert.equal(c.overMs, 30000);
  assert.equal(c.partitionShare, 0.005); // 300 ms of CPU in 30 s on 2 processors
  stop2(); await lane.shutdown();
});

test('live reader: its own connection, its own baseline; the regular collection is not disturbed', async () => {
  const clock = { t: 1_000_000 };
  const ibmi = simulatedIbmi({ clock, cpu: (t) => (Math.floor((t - 1_000_000) / 1000) % 2 ? 90 : 10), queryMs: 5 });
  const collection = createLiveSource({ odbc: ibmi, connectionString: 'x', queryTimeoutMs: 10000, log: quiet });
  const reader = createLiveReader({ odbc: ibmi, connectionString: 'x', queryTimeoutMs: 10000, log: quiet });

  await collection.source(); // baseline for the collection
  const first = await reader.read({ measureCost: true });
  assert.equal(first.status.cpuPct, null, 'a new connection has no baseline: no data, not 0');
  assert.equal(ibmi.log.connects, 2);
  assert.ok(ibmi.log.statements.some((s) => s.sql === OWN_CPU_SQL), 'asks for its own CPU when measuring');

  // Fast readings every second in between two collections 4 s apart.
  const fast = [];
  for (let i = 0; i < 4; i++) { clock.t += 1000; fast.push((await reader.read({ measureCost: false })).status.cpuPct); }
  assert.ok(fast.every((v) => v != null && v >= 0 && v <= 100), `fast readings ${fast}`);
  assert.ok(Math.max(...fast) - Math.min(...fast) > 30, `one-second readings follow the swings: ${fast}`);
  const slow = (await collection.source()).snapshot.status;
  assert.ok(Math.abs(slow.cpuPct - 50) < 6, `the collection still covers its whole 4 s: ${slow.cpuPct}`);
  assert.ok(slow.cpuSpanSec >= 4, `span ${slow.cpuSpanSec}`);
  assert.ok(!ibmi.log.statements.some((s) => s.sql === OWN_CPU_SQL && s !== ibmi.log.statements.find((x) => x.sql === OWN_CPU_SQL)), 'the CPU check runs only when asked');
});

test('/api/live streams readings and collections, and the lane runs only while it is open', async () => {
  const srv = await startServer({ LIVE_INTERVAL_MS: '1000' });
  try {
    const before = await srv.json('/api/snapshot');
    assert.equal(before.body.integrations.live.enabled, true);
    assert.equal(before.body.integrations.live.running, false);

    const ac = new AbortController();
    const r = await srv.request('/api/live', { signal: ac.signal });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/event-stream/);
    assert.equal(r.headers.get('x-accel-buffering'), 'no');
    assert.ok(r.headers.get('content-security-policy'));
    const reader = r.body.getReader();
    let text = '';
    const end = Date.now() + 4000;
    while (Date.now() < end && !(/event: reading/.test(text) && /event: collected/.test(text))) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    assert.match(text, /event: hello/);
    assert.match(text, /event: reading\ndata: \{"t":\d+,"status":\{"cpuPct":/);
    assert.match(text, /event: collected/);
    const during = await srv.json('/api/snapshot');
    assert.equal(during.body.integrations.live.viewers, 1);
    const metrics = await (await srv.request('/metrics')).text();
    assert.match(metrics, /^lookout_live_viewers 1$/m);
    ac.abort();
    await wait(200);
    const after = await srv.json('/api/snapshot');
    assert.equal(after.body.integrations.live.viewers, 0);
    assert.equal(after.body.integrations.live.running, false);
  } finally { await srv.stop(); }
});

test('/api/live needs sign-in like the rest of the API', async () => {
  const srv = await startServer({ LOOKOUT_USERS: `ana=${await hashPassword('pw-for-tests')}`, SESSION_SECRET: 'x'.repeat(40) });
  try {
    const r = await srv.request('/api/live');
    assert.equal(r.status, 401);
  } finally { await srv.stop(); }
});
