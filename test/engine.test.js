import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, SLO } from '../public/js/engine.js';
import { createDemo } from '../public/js/demo.js';

// A controllable clock and source so rules can be tested step by step.
function harness(initial) {
  let t = Date.UTC(2026, 0, 1);
  const snap = structuredClone(initial);
  let fail = false;
  const engine = createEngine({
    now: () => t,
    source: async () => { if (fail) throw new Error('boom'); return { snapshot: structuredClone(snap), durationMs: 300 }; },
  });
  return {
    engine,
    advance: (ms) => { t += ms; },
    set: (fn) => fn(snap),
    fail: (v) => { fail = v; },
    collect: () => engine.collect().catch(() => {}),
  };
}

const base = async () => (await createDemo().source()).snapshot;

test('an alert is pending until its for-duration passes, then fires, then resolves', async () => {
  const h = harness(await base());
  h.set((s) => { s.status.cpuPct = 95; });
  await h.collect();
  assert.equal(h.engine.alerts().pending.filter((a) => a.name === 'IBMiHighCPU').length, 1);
  h.advance(11 * 60e3);
  await h.collect();
  assert.equal(h.engine.alerts().firing.filter((a) => a.name === 'IBMiHighCPU').length, 1);
  h.set((s) => { s.status.cpuPct = 30; });
  h.advance(60e3);
  await h.collect();
  const a = h.engine.alerts();
  assert.equal(a.firing.filter((x) => x.name === 'IBMiHighCPU').length, 0);
  assert.equal(a.resolved[0].name, 'IBMiHighCPU');
});

test('a pending alert that clears is not recorded as resolved', async () => {
  const h = harness(await base());
  h.set((s) => { s.status.cpuPct = 95; });
  await h.collect();
  h.set((s) => { s.status.cpuPct = 20; });
  h.advance(60e3);
  await h.collect();
  assert.equal(h.engine.alerts().resolved.filter((x) => x.name === 'IBMiHighCPU').length, 0);
});

test('failed collections raise IBMiDown and count against the SLO', async () => {
  const h = harness(await base());
  await h.collect();
  h.fail(true);
  for (let i = 0; i < 4; i++) { h.advance(15e3); await h.collect(); }
  const firing = h.engine.alerts().firing.map((a) => a.name);
  assert.ok(firing.includes('IBMiDown'));
  const health = h.engine.health();
  assert.equal(health.failures, 4);
  assert.equal(health.collections, 5);
  assert.ok(health.availability < SLO.availabilityTarget);
  assert.equal(health.availabilityBudget, 0);
  assert.equal(h.engine.snapshot().stale, true);
});

test('history is bucketed for charts', async () => {
  const h = harness(await base());
  for (let i = 0; i < 30; i++) { await h.collect(); h.advance(60e3); }
  const s = h.engine.series(60 * 60e3, 10);
  assert.ok(s.points.length > 0 && s.points.length <= 10);
  assert.ok(s.points.every((p) => p.cpu >= 0 && p.cpu <= 100));
});

test('demo backfill gives a day of history and consistent alerts', async () => {
  const d = createDemo();
  const e = createEngine({ source: d.source });
  e.seed(d.backfill());
  await e.collect();
  const s = e.snapshot();
  assert.ok(s.alerts.firing.length >= 4);
  assert.ok(s.alerts.resolved.some((a) => a.name === 'IBMiDown'));
  assert.ok(s.health.availability > 0.99);
  assert.ok(e.series(24 * 3600e3).points.length > 100);
});

test('an alert is kept, not resolved, while the query behind it fails', async () => {
  let t = Date.UTC(2026, 0, 1), failMessages = false;
  const snap = await base();
  snap.messages = [{ key: 'K1', id: 'CPA5305', type: 'INQUIRY', text: 'x', time: t, needsReply: true }];
  const engine = createEngine({
    now: () => t,
    source: async () => {
      const s = structuredClone(snap);
      if (failMessages) s.messages = [];
      return { snapshot: s, durationMs: 300, queryErrors: failMessages ? { messages: 'SQL0551' } : {} };
    },
  });
  const firing = () => engine.alerts().firing.filter((a) => a.name === 'IBMiInquiryWaiting').length;
  await engine.collect(); t += 3 * 60e3; await engine.collect();
  assert.equal(firing(), 1);
  failMessages = true; t += 15e3; await engine.collect();
  assert.equal(firing(), 1, 'no data is not the same as answered');
  failMessages = false; snap.messages = []; t += 15e3; await engine.collect();
  assert.equal(firing(), 0);
});
