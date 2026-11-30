import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemHistory, haStatus, backupStatus } from '../public/js/demo-ops.js';

const PROD = { id: 'PROD01', env: 'PROD', release: 'V7R5M0' };
const DR = { id: 'DR01', env: 'DR', release: 'V7R5M0' };
const DEV = { id: 'DEV01', env: 'DEV', release: 'V7R5M0' };

// The generators are stable in structure but their timestamps are relative to now, so
// determinism is checked on the fields the seeded RNG produces, not absolute times.
const histSig = (h) => [h.os.version, h.os.cumLevel, h.ptfGroups.map((g) => `${g.id}:${g.level}:${g.status}`).join(','), h.events.map((e) => `${e.type}:${e.title}`).join('|')];

test('system history is deterministic per partition and well formed', () => {
  assert.deepEqual(histSig(systemHistory(PROD)), histSig(systemHistory(PROD)), 'same partition yields identical history');
  const a = systemHistory(PROD);
  assert.ok(a.os.release === 'V7R5M0' && a.ptfGroups.length >= 5 && a.events.length > 5);
  for (let i = 1; i < a.events.length; i += 1) assert.ok(a.events[i].t <= a.events[i - 1].t, 'events are newest first');
  assert.notDeepEqual(histSig(systemHistory(DR)), histSig(a), 'a different partition differs');
});

test('HA reflects role and is disabled for non-replicated environments', () => {
  const prod = haStatus(PROD);
  assert.equal(prod.enabled, true);
  assert.match(prod.role, /Production/);
  assert.ok(prod.groups.length >= 2);
  const dr = haStatus(DR);
  assert.match(dr.role, /DR/);
  assert.equal(haStatus(DEV).enabled, false, 'DEV is not replicated');
});

test('backup history covers two weeks, newest first, with a weekly full', () => {
  const b = backupStatus(PROD);
  assert.equal(b.history.length, 14);
  for (let i = 1; i < b.history.length; i += 1) assert.ok(b.history[i].t <= b.history[i - 1].t);
  assert.ok(b.history.some((x) => x.type.startsWith('Full')), 'has at least one full save');
  assert.ok(b.coverage.length >= 3 && b.schedule.length >= 2);
  const sig = (x) => `${x.type}:${x.status}:${x.durationMin}:${x.sizeGB}:${x.control}`;
  assert.equal(sig(backupStatus(PROD).last), sig(b.last), 'deterministic per partition');
});
