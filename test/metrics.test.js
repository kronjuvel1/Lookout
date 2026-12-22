import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../public/js/engine.js';
import { createDemo } from '../public/js/demo.js';
import { renderMetrics } from '../server/metrics.js';
import { mapSnapshot } from '../server/queries.js';

test('metrics follow the Prometheus text format', async () => {
  const e = createEngine({ source: createDemo().source });
  await e.collect();
  const text = renderMetrics(e);
  const lines = text.trim().split('\n');
  const sample = /^[a-zA-Z_:][a-zA-Z0-9_:]*(\{([a-zA-Z_][a-zA-Z0-9_]*="([^"\\]|\\.)*",?)*\})? -?(\d+(\.\d+)?(e[+-]?\d+)?|\+Inf|-Inf|NaN)$/;
  for (const l of lines) {
    if (l.startsWith('# HELP ') || l.startsWith('# TYPE ')) continue;
    assert.match(l, sample, `bad line: ${l}`);
  }
  assert.match(text, /^ibmi_up\{system="PROD01"\} 1$/m);
  assert.match(text, /^lookout_collection_duration_seconds_bucket\{le="\+Inf"\} 1$/m);
});

test('histogram buckets are cumulative', async () => {
  const e = createEngine({ source: createDemo().source });
  for (let i = 0; i < 5; i++) await e.collect();
  const counts = [...renderMetrics(e).matchAll(/^lookout_collection_duration_seconds_bucket\{le="[^"]+"\} (\d+)$/gm)].map((m) => Number(m[1]));
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] >= counts[i - 1]);
  assert.equal(counts.at(-1), 5);
});

test('label values are escaped', async () => {
  const d = createDemo();
  const e = createEngine({
    source: async () => {
      const r = await d.source();
      r.snapshot.jobs[0].subsystem = 'A"B\\C';
      r.snapshot.jobs[0].cpuPct = 99;
      return r;
    },
  });
  await e.collect();
  assert.match(renderMetrics(e), /subsystem="A\\"B\\\\C"/);
});

test('SQL rows map to the snapshot shape', () => {
  const s = mapSnapshot({
    system: [{ HOST_NAME: 'PROD01', ELAPSED_CPU_USED: 42.25, TOTAL_JOBS_IN_SYSTEM: 2000, ACTIVE_JOBS_IN_SYSTEM: 250, SYSTEM_ASP_USED: 81.5, SYSTEM_ASP_STORAGE: 1024000, CONFIGURED_CPUS: 4, MAIN_STORAGE_SIZE: 268435456 }],
    release: [{ OS_VERSION: '7', OS_RELEASE: '5', MACHINE_TYPE: '9105', MACHINE_MODEL: '41B' }],
    jobs: [{ JOB_NAME: '123456/QUSER/QZDASOINIT', SUBSYSTEM: 'QUSRWRK', JOB_TYPE: 'PJ', JOB_STATUS: 'MSGW', ELAPSED_CPU_PERCENTAGE: 1.5 }],
    messages: [{ MESSAGE_KEY: 'K1', MESSAGE_ID: 'CPA5305', MESSAGE_TYPE: 'INQUIRY', SEVERITY: 99, MESSAGE_TEXT: 'x', MESSAGE_TIMESTAMP: '2026-11-30 01:02:03.000000', NEEDS_REPLY: 1 }],
    disks: [], subsystems: [], jobQueues: [],
  });
  assert.equal(s.system.release, 'V7R5');
  assert.equal(s.system.mainStorageGB, 256);
  assert.equal(s.status.aspTotalGB, 1024); // 1,024,000 millions of bytes
  assert.equal(s.status.cpuPct, 42.3);
  assert.deepEqual([s.jobs[0].number, s.jobs[0].user, s.jobs[0].name], ['123456', 'QUSER', 'QZDASOINIT']);
  assert.equal(s.messages[0].needsReply, true);
  assert.equal(new Date(s.messages[0].time).getFullYear(), 2026);
});

test('optional query failures are kept and exported, not fatal', async () => {
  const d = createDemo();
  const e = createEngine({ source: async () => ({ ...(await d.source()), queryErrors: { messages: 'SQL0551 not authorized' } }) });
  await e.collect();
  assert.equal(e.health().queryErrors.messages, 'SQL0551 not authorized');
  assert.equal(e.snapshot().stale, false);
  assert.match(renderMetrics(e), /^lookout_query_errors\{query="messages"\} 1$/m);
});

test('interactive CPU and response time come from the jobs query totals', () => {
  const base = { system: [{ HOST_NAME: 'P1', ELAPSED_CPU_USED: 40 }], release: [], messages: [], disks: [], subsystems: [], jobQueues: [] };
  const job = { JOB_NAME: '1/A/B', JOB_TYPE: 'INT', ELAPSED_CPU_PERCENTAGE: 2 };
  const s = mapSnapshot({ ...base, jobs: [{ ...job, ALL_INT_CPU: 6.5, ALL_INTERACTIONS: 40, ALL_RESPONSE_SECONDS: 10 }] });
  assert.equal(s.status.interactiveCpuPct, 6.5);
  assert.equal(s.status.responseSec, 0.25);
  // No interactions: no response time, rather than zero.
  assert.equal(mapSnapshot({ ...base, jobs: [{ ...job, ALL_INT_CPU: 0, ALL_INTERACTIONS: 0, ALL_RESPONSE_SECONDS: 0 }] }).status.responseSec, null);
  // The older-release query has no totals.
  const old = mapSnapshot({ ...base, jobs: [job] });
  assert.equal(old.status.interactiveCpuPct, null);
  assert.equal(old.status.responseSec, null);
});

test('live rows: binary message keys, and ages worked out on the IBM i', () => {
  const base = { system: [{ HOST_NAME: 'P1' }], release: [{ OS_VERSION: '7', OS_RELEASE: '4', MACHINE_MODEL: '22A' }], disks: [], subsystems: [], jobQueues: [] };
  const before = Date.now();
  const s = mapSnapshot({
    ...base,
    jobs: [{ JOB_NAME: '1/A/B', JOB_TYPE: 'BCH', JOB_ACTIVE_SECONDS: 7200 }, { JOB_NAME: '2/A/C', JOB_TYPE: 'BCH', JOB_ACTIVE_SECONDS: null }],
    messages: [
      // The HEX() column, and raw bytes from an older query: both must give distinct, readable keys.
      { MESSAGE_KEY: '0000A1B2', MESSAGE_ID: 'CPA5305', MESSAGE_TYPE: 'INQUIRY', MESSAGE_AGE_SECONDS: 600, NEEDS_REPLY: 1 },
      { MESSAGE_KEY: new Uint8Array([0, 0, 0xa1, 0xb3]).buffer, MESSAGE_ID: 'CPA3394', MESSAGE_TYPE: 'INQUIRY', MESSAGE_AGE_SECONDS: 60, NEEDS_REPLY: 1 },
    ],
  });
  assert.equal(s.system.model, 'IBM Power model 22A');
  assert.equal(s.jobs[0].elapsedMs, 7200e3);
  assert.equal(s.jobs[1].elapsedMs, null);
  assert.deepEqual(s.messages.map((m) => m.key), ['0000A1B2', '0000A1B3']);
  // 10 minutes ago, whatever time zone the server runs in.
  assert.ok(Math.abs(before - 600e3 - s.messages[0].time) < 2000);
});

test('two inquiries with the same ID from the same job are two series, not a duplicate', async () => {
  const d = createDemo();
  const e = createEngine({
    source: async () => {
      const r = await d.source();
      r.snapshot.messages = ['0001', '0002'].map((key) => ({ key, id: 'CPA5305', type: 'INQUIRY', text: 'x', time: Date.now(), fromJob: '1/A/B', needsReply: true }));
      return r;
    },
  });
  await e.collect();
  const lines = renderMetrics(e).split('\n').filter((l) => l.startsWith('ibmi_message_waiting_reply{'));
  assert.equal(lines.length, 2);
  assert.equal(new Set(lines).size, 2);
});
