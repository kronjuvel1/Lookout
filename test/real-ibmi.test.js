// What a real IBM i (V7R4, QBASE as the controlling subsystem) showed on 2026-12-22, and what
// Lookout for i got wrong about it: QBATCH and QINTER reported down, install-media subsystems
// listed, job queues said to be served by a subsystem that was "not started", hourly licence
// messages raising no alert and one incident each, and job counts read from the wrong columns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RULES, requiredSubsystems, severeMessages } from '../public/js/rules.js';
import { mapSnapshot, QUERIES } from '../server/queries.js';
import { createIncidentStore } from '../public/js/incidents.js';
import { createHistoryStore } from '../server/history-store.js';
import { createFastLane } from '../server/live.js';
import { renderMetrics } from '../server/metrics.js';

const rule = (name) => RULES.find((r) => r.name === name);
const sbs = (library, name, status) => ({ library, name, status, active: 0, max: null });
const HOUR = 3600e3, NOW = Date.UTC(2026, 11, 22, 6, 30);
const quiet = { info() {}, warn() {} };

// The real system: QBASE active, QBATCH, QINTER and QCTL not started, QBASE serving QGPL/QBATCH.
const qbaseSystem = (ctl = 'QSYS/QBASE') => ({
  system: { controllingSubsystem: ctl },
  subsystems: [sbs('QSYS', 'QBASE', 'ACTIVE'), sbs('QSYS', 'QBATCH', 'INACTIVE'), sbs('QSYS', 'QINTER', 'INACTIVE'), sbs('QSYS', 'QCTL', 'INACTIVE'),
    sbs('QSYS', 'QUSRWRK', 'ACTIVE'), sbs('QSYS', 'QSYSWRK', 'ACTIVE'), sbs('QSYS', 'QSERVER', 'ACTIVE')],
  jobQueues: [{ name: 'QBATCH', library: 'QGPL', status: 'RELEASED', subsystem: 'QBASE', subsystemLibrary: 'QSYS', waiting: 0 }],
});

test('with QBASE as the controlling subsystem, QBATCH and QINTER being down is normal', () => {
  assert.deepEqual(requiredSubsystems(qbaseSystem()), ['QUSRWRK', 'QSYSWRK', 'QSERVER']);
  assert.deepEqual(rule('IBMiSubsystemDown').match({ s: qbaseSystem() }), []);
  // QCTLSBSD unreadable: QSYS/QBASE being active says the same.
  assert.deepEqual(rule('IBMiSubsystemDown').match({ s: qbaseSystem('') }), []);
});

test('with QCTL as the controller, QBATCH and QINTER down still alert', () => {
  const s = qbaseSystem('QSYS/QCTL');
  s.subsystems = s.subsystems.map((x) => (x.name === 'QBASE' ? { ...x, status: 'INACTIVE' } : x.name === 'QCTL' ? { ...x, status: 'ACTIVE' } : x));
  s.jobQueues = [];
  assert.deepEqual(rule('IBMiSubsystemDown').match({ s }).map((m) => m.id), ['QBATCH', 'QINTER']);
  // Another active subsystem serving QGPL/QBATCH covers batch work.
  s.jobQueues = [{ name: 'QBATCH', library: 'QGPL', status: 'RELEASED', subsystem: 'NIGHTSBS', subsystemLibrary: 'APPLIB', waiting: 0 }];
  assert.deepEqual(rule('IBMiSubsystemDown').match({ s }).map((m) => m.id), ['QINTER']);
});

test('/metrics says which subsystems are required, for the Prometheus rule', () => {
  const s = { ...qbaseSystem(), status: { cpuPct: 1 }, jobs: [], messages: [], disks: [], pools: [] };
  const engine = { state: () => ({ latest: s, up: true, queryErrors: {}, counters: { ok: 1, error: 0, buckets: [], sumSeconds: 0 }, queryMs: {}, lastSuccess: 1, alerts: { firing: [], pending: [] }, version: 'x', startedAt: 0 }) };
  const text = renderMetrics(engine);
  assert.match(text, /ibmi_subsystem_required\{system="ibmi",subsystem="QBATCH"\} 0/);
  assert.match(text, /ibmi_subsystem_required\{system="ibmi",subsystem="QSERVER"\} 1/);
});

test('install-media subsystems are not read, and queues name the library of their subsystem', () => {
  assert.match(QUERIES.subsystems, /SUBSYSTEM_DESCRIPTION_LIBRARY <> 'QINMEDIA'/);
  assert.match(QUERIES.jobQueues, /SUBSYSTEM_LIBRARY_NAME/);
  const snap = mapSnapshot({ jobQueues: [{ JOB_QUEUE_NAME: 'QBATCH', JOB_QUEUE_LIBRARY: 'QGPL', JOB_QUEUE_STATUS: 'RELEASED', SUBSYSTEM_NAME: 'QBASE', SUBSYSTEM_LIBRARY_NAME: 'QSYS', NUMBER_OF_JOBS: 0 }] });
  assert.equal(snap.jobQueues[0].subsystemLibrary, 'QSYS');
});

test('the controlling subsystem is read from QCTLSBSD', () => {
  assert.equal(mapSnapshot({ release: [{ OS_VERSION: '7', OS_RELEASE: '4', CONTROLLING_SUBSYSTEM: 'QBASE     QSYS' }] }).system.controllingSubsystem, 'QSYS/QBASE');
  assert.equal(mapSnapshot({ release: [{ OS_VERSION: '7', OS_RELEASE: '4' }] }).system.controllingSubsystem, '');
});

test('batch and interactive counts come from the job list, not SYSTEM_STATUS', () => {
  const job = (type, extra = {}) => ({ JOB_NAME: '1/QSYS/X', JOB_TYPE: type, ELAPSED_TIME: 15, ...extra });
  // INTERACTIVE_JOBS_IN_SYSTEM is a percentage and BATCH_RUNNING is null with DETAILED_INFO BASIC.
  const system = [{ ELAPSED_TIME: 15, ELAPSED_CPU_USED: 1, INTERACTIVE_JOBS_IN_SYSTEM: 0, BATCH_RUNNING: null }];
  const totals = mapSnapshot({ system, jobs: [job('BCH', { ALL_BATCH_JOBS: 59, ALL_INT_JOBS: 0 })] }).status;
  assert.equal(totals.batchRunning, 59);
  assert.equal(totals.interactiveJobs, 0);
  // An older query without the totals: the rows are counted.
  const rows = mapSnapshot({ system, jobs: [job('BCH'), job('BCH'), job('INT'), job('SYS')] }).status;
  assert.deepEqual([rows.batchRunning, rows.interactiveJobs], [2, 1]);
  // No job list: no data, not 0.
  const none = mapSnapshot({ system, jobs: [] }).status;
  assert.deepEqual([none.batchRunning, none.interactiveJobs], [null, null]);
});

test('shared pools that are not in use are left out', () => {
  const pools = mapSnapshot({ pools: [
    { SYSTEM_POOL_ID: 1, POOL_NAME: '*MACHINE', CURRENT_SIZE: 2000, ELAPSED_TIME: 15 },
    { SYSTEM_POOL_ID: null, POOL_NAME: '*SHRPOOL1', CURRENT_SIZE: 0, ELAPSED_TIME: 15 },
  ] }).pools;
  assert.deepEqual(pools.map((p) => p.name), ['*MACHINE']);
});

// QSYSOPR as it was: CPF9E7C (severity 90) and CPF9E7F (severity 40) every hour.
const licence = (hours) => Array.from({ length: hours }, (_, h) => [
  { key: `C${h}`, id: 'CPF9E7C', type: 'INFORMATIONAL', severity: 90, text: 'IBM i grace period expired.', time: NOW - (h * 60 + 29) * 60e3, fromUser: 'QSYS', fromJob: '000831/QSYS/QSYSARB' },
  { key: `F${h}`, id: 'CPF9E7F', type: 'INFORMATIONAL', severity: 40, text: 'IBM i usage limit exceeded - operator action required.', time: NOW - (h * 60 + 18) * 60e3, fromUser: 'QSYS', fromJob: '000831/QSYS/QSYSARB' },
]).flat();

test('a severity 90 message alerts once per message ID, however often it repeats', () => {
  const s = { timestamp: NOW, messages: licence(12) };
  const m = rule('IBMiSevereMessage').match({ s });
  assert.equal(m.length, 1);
  assert.equal(m[0].id, 'CPF9E7C');
  assert.equal(m[0].value, 2); // the copies in the last 2 hours
  assert.match(m[0].summary, /Sent 2 times/);
  // Two hours after the last copy, it stops.
  assert.deepEqual(severeMessages({ timestamp: NOW + 2 * HOUR, messages: licence(12) }), []);
});

test('repeated informational messages are one incident per message ID', () => {
  const store = createIncidentStore({ storageKey: 'test', backend: 'local' });
  const inc = store.sync({ alerts: { firing: [], resolved: [] }, messages: licence(30) });
  assert.deepEqual(inc.map((i) => i.name).sort(), ['CPF9E7C', 'CPF9E7F']);
  const c = inc.find((i) => i.name === 'CPF9E7C');
  assert.equal(c.count, 30);
  assert.match(c.summary, /Sent 30 times\.$/);
  assert.equal(c.endsAt, NOW - 29 * 60e3); // the latest copy
});

test('history written before the CPU fix loads its CPU as no data', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lookout-real-')), 'history.jsonl');
  const t = Date.now();
  writeFileSync(file, `${JSON.stringify({ p: { t: t - HOUR, cpu: 0, asp: 1.3, active: 183, diskBusy: 0 } })}\n${JSON.stringify({ p: { t: t - 60e3, cpu: 0.2, asp: 1.3, active: 183 }, v: 2 })}\n`);
  const { points } = createHistoryStore({ file, log: quiet }).load();
  assert.deepEqual(points.map((p) => p.cpu), [null, 0.2]);
  assert.equal(points[0].diskBusy, null);
  assert.equal(points[0].asp, 1.3); // the rest is kept
});

test('a failed live reading keeps its reason after readings work again', async () => {
  let fail = true;
  const lane = createFastLane({ read: async () => { if (fail) { fail = false; throw new Error('CWB0001 connection lost'); } return { status: { cpuPct: 1 } }; }, intervalMs: 1000, log: quiet });
  await new Promise((done) => {
    const stop = lane.watch((type) => { if (type === 'reading') { stop(); done(); } });
  });
  const st = lane.state();
  assert.equal(st.lastError, null);
  assert.equal(st.lastFailure.message, 'CWB0001 connection lost');
  await lane.shutdown?.();
});
