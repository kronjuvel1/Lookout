// Trend history survives a server restart: the engine writes each reading to LOOKOUT_HISTORY_FILE
// and a new engine reads it back. Readings older than the 24-hour window are dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine } from '../public/js/engine.js';
import { createDemo } from '../public/js/demo.js';
import { createHistoryStore } from '../server/history-store.js';
import { segments } from '../public/js/charts.js';

const HOUR = 3600e3;
const quiet = { info() {}, warn() {} };
const dir = () => mkdtempSync(join(tmpdir(), 'lookout-history-'));

async function run(file, clock, collections) {
  const demo = createDemo();
  const store = createHistoryStore({ file, now: () => clock.t, log: quiet });
  const engine = createEngine({ source: demo.source, now: () => clock.t, onRecord: store.add });
  engine.restore(store.load());
  for (let i = 0; i < collections; i++) { await engine.collect(); clock.t += 30e3; }
  return engine;
}

test('a restarted server shows the readings from before the restart', async () => {
  const file = join(dir(), 'history.jsonl'), clock = { t: Date.UTC(2026, 11, 22, 8) };
  const first = await run(file, clock, 10);
  assert.equal(first.samples(0, Infinity).length, 10);
  clock.t += 2 * HOUR; // the server was off for two hours
  const second = await run(file, clock, 3);
  const all = second.samples(0, Infinity);
  assert.equal(all.length, 13);
  assert.deepEqual(all.slice(0, 10), first.samples(0, Infinity));
  assert.equal(second.series(6 * HOUR).points.length > 3, true);
  assert.equal(second.health().collections, 13, 'collection runs come back too');
});

test('readings older than 24 hours are dropped, and a line cut short by a crash is skipped', async () => {
  const file = join(dir(), 'history.jsonl'), clock = { t: Date.UTC(2026, 11, 22, 8) };
  await run(file, clock, 4);
  appendFileSync(file, '{"p":{"t":');
  clock.t += 23 * HOUR;
  await run(file, clock, 2);
  clock.t += 2 * HOUR; // the first four are now more than a day old
  const store = createHistoryStore({ file, now: () => clock.t, log: quiet });
  const { points } = store.load();
  assert.equal(points.length, 2);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 4, 'the file keeps only the last day: 2 points and 2 runs');
});

test('restore only adds readings older than the ones the engine already has', async () => {
  const clock = { t: Date.UTC(2026, 11, 22, 8) };
  const engine = createEngine({ source: createDemo().source, now: () => clock.t });
  await engine.collect();
  const newest = engine.samples(0, Infinity)[0];
  engine.restore({ points: [{ ...newest, t: newest.t - 60e3 }, { ...newest, t: newest.t + 60e3 }] });
  assert.deepEqual(engine.samples(0, Infinity).map((p) => p.t), [newest.t - 60e3, newest.t]);
  assert.equal(engine.state().counters.ok, 1, 'restored runs are not counted again for Prometheus');
});

test('no file, or one that cannot be written, keeps history in memory without failing', async () => {
  const none = createHistoryStore({ file: null, log: quiet });
  assert.deepEqual(none.load(), { points: [], runs: [] });
  none.add('point', { t: 1 });
  const blocked = join(dir(), 'f');
  writeFileSync(blocked, '');
  const bad = createHistoryStore({ file: join(blocked, 'history.jsonl'), log: quiet });
  assert.doesNotThrow(() => { bad.load(); bad.add('point', { t: Date.now() }); });
});

test('a chart line breaks where readings stop for a while', () => {
  const at = (...ts) => ts.map((t) => ({ t, v: 1 }));
  assert.equal(segments(at(0, 1, 2, 3, 4)).length, 1);
  assert.equal(segments(at(0, 1, 3, 4, 5)).length, 1, 'one empty bucket is not a gap');
  assert.deepEqual(segments(at(0, 1, 2, 50, 51, 52)).map((s) => s.length), [3, 3]);
});

test('history says why readings are missing: server off, or the IBM i could not be read', async () => {
  const clock = { t: Date.UTC(2026, 11, 22, 8) };
  let fail = false;
  const demo = createDemo();
  const engine = createEngine({ now: () => clock.t, source: async () => { if (fail) throw new Error('no route'); return demo.source(); } });
  const step = async (n) => { for (let i = 0; i < n; i++) { await engine.collect().catch(() => {}); clock.t += 30e3; } };
  await step(20);
  fail = true; await step(40); // 20 minutes of failed reads
  fail = false; await step(20);
  const before = engine.samples(0, Infinity);
  const later = createEngine({ now: () => clock.t + 2 * HOUR, source: demo.source });
  later.restore({ points: before, runs: [] }); // a restart two hours later, no runs kept
  const g = engine.series(HOUR).gaps;
  assert.deepEqual(g.map((x) => x.why), ['off', 'unreachable'], 'before the first reading, then the failed reads');
  assert.equal(g[1].failed, 40);
  assert.equal(later.series(6 * HOUR).gaps.at(-1).why, 'off');
});
