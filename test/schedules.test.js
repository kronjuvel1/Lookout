import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScheduleStore, isDue, runDue } from '../server/schedules.js';

const quiet = { info() {}, warn() {} };

test('upsert sanitizes and defaults, and caps the fields', () => {
  const store = createScheduleStore({ log: quiet });
  const s = store.upsert({ name: 'x'.repeat(200), type: 'bogus', format: 'exe', env: 'PROD', recipients: ['a@b.c', 'x'.repeat(500)] });
  assert.equal(s.type, 'weekly', 'bad type falls back');
  assert.equal(s.format, 'pdf', 'bad format falls back');
  assert.equal(s.name.length, 80);
  assert.equal(s.recipients.length, 2);
  assert.equal(s.enabled, true);
  assert.equal(store.list().length, 1);
});

test('upsert updates in place by id and keeps createdAt', () => {
  const store = createScheduleStore({ log: quiet });
  const a = store.upsert({ name: 'Weekly', type: 'weekly' });
  const b = store.upsert({ id: a.id, name: 'Weekly (renamed)', type: 'daily' });
  assert.equal(store.list().length, 1);
  assert.equal(b.name, 'Weekly (renamed)');
  assert.equal(b.type, 'daily');
  assert.equal(b.createdAt, a.createdAt);
});

test('remove deletes by id', () => {
  const store = createScheduleStore({ log: quiet });
  const a = store.upsert({ name: 'one' });
  assert.equal(store.remove(a.id), true);
  assert.equal(store.remove('nope'), false);
  assert.equal(store.list().length, 0);
});

test('isDue: never-run is due, then gated by cadence', () => {
  const now = Date.now();
  assert.equal(isDue({ enabled: true, type: 'daily', lastRunAt: null }, now), true);
  assert.equal(isDue({ enabled: false, type: 'daily', lastRunAt: null }, now), false, 'disabled is never due');
  assert.equal(isDue({ enabled: true, type: 'daily', lastRunAt: now - 23 * 3600e3 }, now), false, 'under a day: not yet');
  assert.equal(isDue({ enabled: true, type: 'daily', lastRunAt: now - 25 * 3600e3 }, now), true, 'over a day: due');
  assert.equal(isDue({ enabled: true, type: 'weekly', lastRunAt: now - 6 * 864e5 }, now), false);
  assert.equal(isDue({ enabled: true, type: 'weekly', lastRunAt: now - 8 * 864e5 }, now), true);
});

test('runDue generates due reports, writes files and stamps the run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lk-reports-'));
  try {
    const store = createScheduleStore({ log: quiet });
    const due = store.upsert({ name: 'Weekly infra', type: 'weekly', format: 'csv' });
    store.upsert({ name: 'Monthly', type: 'monthly', format: 'pdf', enabled: false }); // disabled, skipped
    let calls = 0;
    const ran = await runDue({
      store, dir, log: quiet,
      generate: async (s) => { calls += 1; return { body: `report for ${s.name}`, ext: s.format }; },
    });
    assert.equal(calls, 1, 'only the enabled, due schedule generated');
    assert.equal(ran.length, 1);
    const files = readdirSync(dir);
    assert.equal(files.length, 1);
    assert.match(files[0], /weekly-infra-\d{4}-\d{2}-\d{2}\.csv/);
    assert.ok(store.get(due.id).lastRunAt, 'the run was stamped');
    // A second immediate pass finds nothing due.
    const again = await runDue({ store, dir, log: quiet, generate: async () => ({ body: 'x', ext: 'csv' }) });
    assert.equal(again.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing generator is recorded, not thrown', async () => {
  const store = createScheduleStore({ log: quiet });
  const s = store.upsert({ name: 'boom', type: 'daily' });
  const ran = await runDue({ store, generate: async () => { throw new Error('kaboom'); }, log: quiet });
  assert.equal(ran.length, 0);
  assert.match(store.get(s.id).lastRunStatus, /failed: kaboom/);
});

test('schedules persist to a file when one is given', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lk-sched-'));
  const file = join(dir, 'schedules.json');
  try {
    const a = createScheduleStore({ file, log: quiet });
    a.upsert({ name: 'Persisted', type: 'weekly' });
    const b = createScheduleStore({ file, log: quiet }); // reload
    assert.equal(b.list().length, 1);
    assert.equal(b.list()[0].name, 'Persisted');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
