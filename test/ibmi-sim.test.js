// Lookout for i's real queries and collector against a simulated IBM i that resets statistics,
// and applies query time limits, the way IBM documents (test/helpers/simulated-ibmi.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveSource } from '../server/collector.js';
import { QUERIES } from '../server/queries.js';
import { createEngine } from '../public/js/engine.js';
import { renderMetrics } from '../server/metrics.js';
import { simulatedIbmi } from './helpers/simulated-ibmi.js';

const quiet = { info() {}, warn() {} };
const SEC = 1000;

function setup(o = {}) {
  const clock = { t: 1_000_000 };
  const ibmi = simulatedIbmi({ clock, cpu: () => 50, ...o, ...(o.cpu ? { cpu: (t) => o.cpu(t - 1_000_000) } : {}) });
  const live = createLiveSource({ odbc: ibmi, connectionString: 'x', queryTimeoutMs: 10 * SEC, log: quiet });
  return { clock, ibmi, live };
}

test('the simulator: a reset happens before the data is gathered, so a reading with YES covers no time', async () => {
  const clock = { t: 0 };
  const ibmi = simulatedIbmi({ clock, cpu: () => 70 });
  const c = await ibmi.connect();
  clock.t = 60 * SEC;
  const [old] = await c.query("SELECT ELAPSED_TIME, ELAPSED_CPU_USED FROM TABLE(QSYS2.SYSTEM_STATUS(RESET_STATISTICS => 'YES')) X");
  assert.equal(old.ELAPSED_TIME, 0);
  assert.equal(old.ELAPSED_CPU_USED, 0); // what Lookout for i showed: 0.0% all day
  clock.t += 30 * SEC;
  const [next] = await c.query("SELECT * FROM TABLE(QSYS2.SYSTEM_STATUS(RESET_STATISTICS => 'NO')) X");
  assert.equal(next.ELAPSED_TIME, 30);
  assert.equal(next.ELAPSED_CPU_USED, 70);
});

test('CPU, job CPU, disk busy and page faults cover each collection interval', async () => {
  // 40% for the first 30 s, then 80%.
  const { clock, live } = setup({ cpu: (t) => (t < 30 * SEC ? 40 : 80) });
  const first = await live.source();
  // The connection has no baseline of its own yet: no data, not 0.
  assert.equal(first.snapshot.status.cpuPct, null);
  assert.equal(first.snapshot.jobs[0].cpuPct, null);
  assert.equal(first.snapshot.disks[0].busyPct, null);
  assert.equal(first.snapshot.pools[0].faults, null);

  clock.t = 1_000_000 + 30 * SEC;
  const a = (await live.source()).snapshot;
  assert.ok(Math.abs(a.status.cpuPct - 40) < 0.5, `got ${a.status.cpuPct}`);
  assert.ok(Math.abs(a.jobs.find((j) => j.name === 'BIGBATCH').cpuPct - 32) < 0.5);
  assert.ok(Math.abs(a.disks[0].busyPct - 20) < 0.5);
  assert.ok(Math.abs(a.pools[0].faults - 4) < 0.5);

  clock.t = 1_000_000 + 60 * SEC;
  const b = (await live.source()).snapshot;
  assert.ok(Math.abs(b.status.cpuPct - 80) < 1, `got ${b.status.cpuPct}`);
  assert.ok(b.status.cpuSpanSec >= 29 && b.status.cpuSpanSec <= 31);
});

test('holds up at a 2-second interval', async () => {
  // Busy and idle in alternate 2-second stretches.
  const { clock, live } = setup({ cpu: (t) => (Math.floor(t / (2 * SEC)) % 2 ? 90 : 10), queryMs: 5 });
  await live.source();
  const seen = [];
  for (let i = 1; i <= 6; i++) {
    clock.t = 1_000_000 + i * 2 * SEC;
    seen.push((await live.source()).snapshot.status.cpuPct);
  }
  // Each reading is mostly the stretch it covers: high and low alternate instead of flattening.
  for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(seen[i] - seen[i - 1]) > 50, `readings ${seen.join(', ')}`);
});

test('after a reconnect the first reading is no data, then figures come back', async () => {
  const { clock, live, ibmi } = setup();
  await live.source();
  clock.t += 10 * SEC;
  assert.equal((await live.source()).snapshot.status.cpuPct, 50);
  ibmi.dropConnections();
  await assert.rejects(live.source(), /Communication link failure/);
  clock.t += 10 * SEC;
  assert.equal((await live.source()).snapshot.status.cpuPct, null);
  clock.t += 10 * SEC;
  assert.equal((await live.source()).snapshot.status.cpuPct, 50);
});

test('queries are not refused on the optimizer\'s estimate: no driver time limit is set', async () => {
  // The messages, subsystems and job queue services can be estimated far over 10 s and still run in milliseconds.
  const { live, ibmi } = setup({ estimates: { messages: 500, subsystems: 500, jobQueues: 500 } });
  const r = await live.source();
  assert.deepEqual(r.queryErrors, {});
  assert.ok(ibmi.log.statements.every((s) => !s.opts.timeout));
});

test('SQL0666 from the system\'s own limit is explained, not blamed on authority', async () => {
  const { live } = setup({ estimates: { messages: 500 }, qqrytimlmt: 30 });
  const r = await live.source();
  assert.match(r.queryErrors.messages, /SQL0666/);
  assert.match(r.queryErrors.messages, /QQRYTIMLMT/);
  assert.match(r.queryErrors.messages, /not an authority problem/);
});

test('every elapsed table function is read with NO and then reset with the same arguments', () => {
  for (const name of ['system', 'jobs', 'disks', 'pools']) {
    assert.match(QUERIES[name], /RESET_STATISTICS => 'NO'/, name);
    assert.match(QUERIES[name], /ELAPSED_TIME/, name);
  }
  assert.ok(!Object.values(QUERIES).some((q) => /'YES'/.test(q)));
});

test('a refused query is no data in history, alerts and Prometheus, not zero', async () => {
  const { clock, live } = setup({ estimates: { messages: 500 }, qqrytimlmt: 30 });
  const engine = createEngine({ source: live.source, now: () => clock.t });
  await engine.collect();
  clock.t += 10 * SEC;
  await engine.collect();
  const [p0, p1] = engine.samples(0, Infinity);
  assert.equal(p0.cpu, null); // first reading: no baseline yet
  assert.equal(p1.cpu, 50);
  assert.equal(p1.replies, null); // QSYSOPR could not be read
  assert.equal(p1.msgw, 1);
  const series = engine.series(60 * 60 * SEC);
  assert.equal(series.points.at(-1).replies, null);
  const text = renderMetrics(engine);
  assert.match(text, /^ibmi_cpu_utilization_percent\{system="SIMI"\} 50$/m);
  assert.doesNotMatch(text, /^ibmi_messages_waiting_reply\{/m);
  assert.match(text, /^ibmi_jobs_msgw\{system="SIMI"\} 1$/m);
});
