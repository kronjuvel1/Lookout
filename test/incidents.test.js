import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, rmSync } from 'node:fs';
import { createDemo } from '../public/js/demo.js';
import { createEngine } from '../public/js/engine.js';
import { createIncidentStore as createClientStore } from '../public/js/incidents.js';
import { createIncidentStore as createServerStore } from '../server/incidents.js';

// A memory-backed demo engine with a day of history seeded, like the dashboard uses.
async function demoSnapshot(scenario = 'incident') {
  const d = createDemo(scenario);
  const e = createEngine({ source: d.source, version: 'demo' });
  e.seed(d.backfill());
  for (let i = 0; i < 3; i += 1) await e.collect();
  return e.snapshot();
}

test('incidents cover every severity and start as firing', async () => {
  const store = createClientStore({ backend: 'local', actor: () => 'tester' });
  await store.load();
  const incidents = store.sync(await demoSnapshot('incident'));
  const sev = new Set(incidents.map((i) => i.severity));
  assert.ok(sev.has('critical') && sev.has('warning') && sev.has('informational'), 'all three severities present');
  assert.ok(incidents.some((i) => i.status === 'firing'), 'something is firing');
});

test('acknowledge then resolve walks an incident through its lifecycle', async () => {
  const store = createClientStore({ backend: 'local', actor: () => 'roberto' });
  await store.load();
  const snap = await demoSnapshot('incident');
  let incidents = store.sync(snap);
  const target = incidents.find((i) => i.status === 'firing' && i.kind === 'alert');
  assert.ok(target, 'a firing alert incident exists');

  await store.acknowledge(target.key);
  incidents = store.sync(snap);
  assert.equal(incidents.find((i) => i.key === target.key).status, 'acknowledged');

  await store.addNote(target.key, 'Looking at the batch job');
  await store.resolve(target.key, 'Replied to the message');
  incidents = store.sync(snap);
  const done = incidents.find((i) => i.key === target.key);
  assert.equal(done.status, 'resolved');
  assert.equal(done.resolution.note, 'Replied to the message');
  assert.ok(done.notes.length >= 2, 'the note and the resolution are both recorded');
});

test('silencing removes an incident from the open count without resolving it', async () => {
  const store = createClientStore({ backend: 'local', actor: () => 'tester' });
  await store.load();
  const snap = await demoSnapshot('incident');
  const before = store.counts(store.sync(snap)).open;
  const target = store.sync(snap).find((i) => i.status === 'firing');
  await store.silence(target.key, Date.now() + 3_600_000);
  const after = store.sync(snap);
  assert.equal(store.counts(after).open, before - 1);
  assert.ok(after.find((i) => i.key === target.key).silenced, 'the incident is marked silenced, not resolved');
});

test('a healthy system produces no firing incidents', async () => {
  const store = createClientStore({ backend: 'local', actor: () => 'tester' });
  await store.load();
  const incidents = store.sync(await demoSnapshot('healthy'));
  assert.equal(incidents.filter((i) => i.status === 'firing').length, 0);
});

test('the server store sanitizes input and persists to a file', () => {
  const file = join(tmpdir(), `lookout-inc-${process.pid}.json`);
  try {
    const store = createServerStore({ file, log: { info() {}, warn() {} } });
    assert.deepEqual(store.get(), { overlay: {}, archive: [], episodes: [] });
    // Non-object overlay entries and junk are dropped.
    store.set({ overlay: { good: { ack: { by: 'a', at: 1 } }, bad: 42 }, archive: [{ key: 'k' }, 'nope'], extra: 'ignored' });
    const state = store.get();
    assert.ok(state.overlay.good && !('bad' in state.overlay));
    assert.equal(state.archive.length, 1);
    assert.ok(!('extra' in state));
    // A fresh store reads the same state back from disk.
    const reopened = createServerStore({ file, log: { info() {}, warn() {} } });
    assert.deepEqual(reopened.get().overlay.good, { ack: { by: 'a', at: 1 } });
    assert.ok(JSON.parse(readFileSync(file, 'utf8')).overlay.good);
  } finally {
    rmSync(file, { force: true });
  }
});

test('the server keeps the alert history by itself, across restarts', () => {
  const file = join(tmpdir(), `lookout-ep-${process.pid}.json`);
  const quiet = { info() {}, warn() {} };
  try {
    const store = createServerStore({ file, log: quiet });
    const a = { key: 'fp1', name: 'IBMiSubsystemDown', severity: 'critical', summary: 'QBATCH down', labels: { system: 'S784C92X', subsystem: 'QBATCH' }, startsAt: 1000 };
    const b = { key: 'fp2', name: 'IBMiSevereMessage', severity: 'warning', summary: 'CPF9E7C', labels: { system: 'S784C92X' }, startsAt: 1500 };
    assert.deepEqual(store.observe([a, b], 2000), []);
    // A restart keeps what is still firing, with its start.
    const again = createServerStore({ file, log: quiet });
    const ended = again.observe([b], 5000);
    assert.equal(ended.length, 1);
    assert.deepEqual({ key: ended[0].key, startsAt: ended[0].startsAt, endsAt: ended[0].endsAt }, { key: 'fp1@1000', startsAt: 1000, endsAt: 5000 });
    assert.equal(again.get().episodes.length, 1);
    // A dashboard's save never removes it.
    again.set({ overlay: { fp1: { ack: { by: 'rob', at: 3000 } } }, archive: [] });
    assert.equal(again.get().episodes.length, 1);
    // Reports count it, with the acknowledgement made while it fired, and the one still firing.
    const recs = again.records();
    const done = recs.find((r) => r.key === 'fp1@1000'), open = recs.find((r) => r.key === 'fp2');
    assert.deepEqual([done.createdAt, done.resolvedAt, done.ackedAt, done.system], [1000, 5000, 3000, 'S784C92X']);
    assert.equal(open.resolvedAt, null);
    assert.equal(done.title, 'Subsystem down');
  } finally {
    rmSync(file, { force: true });
  }
});

test('the dashboard shows the server\'s alert history as resolved incidents', async () => {
  const episodes = [{ key: 'fp1@1000', alertKey: 'fp1', name: 'IBMiSubsystemDown', severity: 'critical', summary: 'QBATCH down', labels: {}, startsAt: 1000, endsAt: 5000 }];
  const store = createClientStore({ backend: 'api', get: async () => ({ overlay: { fp1: { notes: [{ text: 'restarted' }] } }, archive: [], episodes }), post: async () => ({ ok: true }) });
  await store.load();
  const list = store.sync({ alerts: { firing: [], resolved: [] }, messages: [] });
  const inc = list.find((i) => i.key === 'fp1@1000');
  assert.equal(inc.status, 'resolved');
  assert.equal(inc.notes.length, 1, 'notes made while it fired stay with it');
});
