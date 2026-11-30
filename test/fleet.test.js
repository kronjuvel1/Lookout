import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemo, DEMO_SYSTEMS, DEMO_ENVIRONMENTS } from '../public/js/demo.js';
import { createEngine } from '../public/js/engine.js';

async function systemSnapshot(cfg) {
  const d = createDemo(cfg.scenario, cfg);
  const e = createEngine({ source: d.source, version: 'demo' });
  e.seed(d.backfill());
  for (let i = 0; i < 3; i += 1) await e.collect();
  return e.snapshot();
}

test('the demo fleet spans several environments', () => {
  assert.ok(DEMO_SYSTEMS.length >= 4, 'at least four partitions');
  const envs = new Set(DEMO_SYSTEMS.map((s) => s.env));
  assert.ok(envs.size >= 3, 'at least three environments');
  for (const e of envs) assert.ok(DEMO_ENVIRONMENTS.includes(e), `${e} is a known environment`);
  const ids = DEMO_SYSTEMS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'system ids are unique');
});

test('each partition reports its own identity and distinct load', async () => {
  const snaps = {};
  for (const cfg of DEMO_SYSTEMS) {
    const s = await systemSnapshot(cfg);
    assert.equal(s.system.name, cfg.name);
    assert.equal(s.system.env, cfg.env);
    assert.equal(s.system.cpus, cfg.cpus);
    snaps[cfg.id] = s;
  }
  // Bigger partitions carry more active jobs than small ones.
  assert.ok(snaps.PROD02.status.activeJobs > snaps.DEV01.status.activeJobs, 'the 8-way PROD02 is busier than the 2-way DEV01');
});

test('the fleet has a realistic health mix', async () => {
  const prod01 = await systemSnapshot(DEMO_SYSTEMS.find((s) => s.id === 'PROD01'));
  const dev01 = await systemSnapshot(DEMO_SYSTEMS.find((s) => s.id === 'DEV01'));
  assert.ok(prod01.alerts.firing.some((a) => a.severity === 'critical'), 'PROD01 (incident) has a critical alert');
  assert.equal(dev01.alerts.firing.length, 0, 'DEV01 (healthy) has nothing firing');
});
