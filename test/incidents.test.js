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
    assert.deepEqual(store.get(), { overlay: {}, archive: [] });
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
