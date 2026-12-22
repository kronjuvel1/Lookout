// Alert limits live in public/js/thresholds.js. Prometheus and Grafana can't import JavaScript, so
// they keep their own copies; these tests fail when a copy drifts from the limits file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { THRESHOLDS, ALERT_LIMITS } from '../public/js/thresholds.js';
import { RULES } from '../public/js/rules.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const RULE_FILES = ['ops/prometheus/rules/lookout.rules.yml', 'deploy/helm/lookout/files/lookout.rules.yml'];
const DASHBOARDS = ['ops/grafana/dashboards/lookout-ibmi.json', 'deploy/helm/lookout/files/lookout-ibmi.json'];

// The alert name and its expr, from the YAML: "- alert: X" then "expr: ..." on a later line.
function promAlerts(yaml) {
  const out = {};
  let name = null;
  for (const line of yaml.split('\n')) {
    const a = line.match(/^\s*- alert:\s*(\S+)/);
    if (a) { name = a[1]; continue; }
    const e = line.match(/^\s*expr:\s*(.+)$/);
    if (name && e) { out[name] = e[1].trim(); name = null; }
  }
  return out;
}
const squash = (s) => s.replace(/\s+/g, ' ').replace(/ on \([^)]*\)/g, '').trim();

for (const file of RULE_FILES) {
  test(`every rule in rules.js has the same expression in ${file}`, () => {
    const prom = promAlerts(read(file));
    for (const r of RULES) {
      assert.ok(prom[r.name], `${r.name} is missing from ${file}`);
      assert.equal(squash(prom[r.name]), squash(r.expr), `${r.name} differs between rules.js and ${file}`);
    }
  });

  test(`the ASP "filling fast" limit in ${file} matches thresholds.js`, () => {
    const prom = promAlerts(read(file));
    assert.match(prom.IBMiASPFillingFast, new RegExp(`> ${ALERT_LIMITS.aspForecastPct}$`));
  });
}

for (const file of DASHBOARDS) {
  test(`Grafana panel colours in ${file} match thresholds.js`, () => {
    const panels = [];
    const walk = (list) => { for (const p of list || []) { panels.push(p); walk(p.panels); } };
    walk(JSON.parse(read(file)).panels);
    const steps = (title) => {
      const p = panels.find((x) => x.title === title);
      assert.ok(p, `no panel called "${title}" in ${file}`);
      return p.fieldConfig.defaults.thresholds.steps.map((s) => s.value).filter((v) => v != null);
    };
    assert.deepEqual(steps('CPU'), [...THRESHOLDS.cpu]);
    assert.deepEqual(steps('CPU utilization'), [ALERT_LIMITS.cpuPct]);
    assert.deepEqual(steps('System ASP used'), [...THRESHOLDS.asp]);
    assert.deepEqual(steps('System ASP used, with 3-day forecast'), [...THRESHOLDS.asp]);
    assert.deepEqual(steps('Disk units used'), [...THRESHOLDS.disk]);
  });
}

test('the rules fire at the limits, not before', () => {
  const rule = (name) => RULES.find((r) => r.name === name);
  const st = (status) => ({ s: { status } });
  assert.equal(rule('IBMiHighCPU').match(st({ cpuPct: ALERT_LIMITS.cpuPct })).length, 0);
  assert.equal(rule('IBMiHighCPU').match(st({ cpuPct: ALERT_LIMITS.cpuPct + 0.1 })).length, 1);
  assert.equal(rule('IBMiASPWarning').match(st({ aspUsedPct: ALERT_LIMITS.aspWarnPct + 0.1 })).length, 1);
  assert.equal(rule('IBMiASPWarning').match(st({ aspUsedPct: ALERT_LIMITS.aspCriticalPct + 0.1 })).length, 0);
  assert.equal(rule('IBMiASPCritical').match(st({ aspUsedPct: ALERT_LIMITS.aspCriticalPct + 0.1 })).length, 1);
  const disks = (d) => ({ s: { disks: [{ asp: 1, unit: 1, resource: 'DMP001', pctUsed: 0, busyPct: 0, ...d }] } });
  assert.equal(rule('IBMiDiskUnitFull').match(disks({ pctUsed: ALERT_LIMITS.diskFullPct + 1 })).length, 1);
  assert.equal(rule('IBMiDiskUnitBusy').match(disks({ busyPct: ALERT_LIMITS.diskBusyPct + 1 })).length, 1);
});
