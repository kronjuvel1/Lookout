import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary, REPORT_TYPES, reportType } from '../public/js/report/summary.js';
import { summaryHtml, summaryCsv } from '../public/js/report/summary-html.js';
import { DEMO_SYSTEMS } from '../public/js/demo.js';

const NOW = Date.UTC(2026, 10, 30, 9, 0); // a fixed reference so the digest is reproducible

test('report types cover the three cadences with sensible sections', () => {
  assert.deepEqual(REPORT_TYPES.map((t) => t.key), ['daily', 'weekly', 'monthly']);
  assert.ok(reportType('weekly').sections.includes('capacity'));
  assert.ok(reportType('monthly').sections[1] === 'slo', 'monthly leads with availability');
  assert.equal(reportType('nope').key, 'weekly', 'unknown type falls back to weekly');
});

test('the digest is deterministic for a fixed now', () => {
  const a = JSON.stringify(buildSummary({ type: 'weekly', now: NOW, tz: 'UTC' }));
  const b = JSON.stringify(buildSummary({ type: 'weekly', now: NOW, tz: 'UTC' }));
  assert.equal(a, b);
});

test('the digest is well formed and verdict matches the worst system', () => {
  const d = buildSummary({ type: 'weekly', now: NOW, tz: 'UTC' });
  assert.equal(d.systems.length, DEMO_SYSTEMS.length);
  assert.equal(d.fleet.total, d.fleet.ok + d.fleet.warning + d.fleet.critical);
  const worst = d.systems.some((r) => r.status === 'critical') ? 'critical' : d.systems.some((r) => r.status === 'warning') ? 'warning' : 'ok';
  assert.equal(d.verdict.level, worst);
  for (const r of d.systems) {
    assert.ok(['ok', 'warning', 'critical'].includes(r.status));
    assert.ok(r.cpu.avg >= 0 && r.cpu.avg <= 100);
    assert.ok(r.asp.now >= 0 && r.asp.now <= 100);
    assert.ok(r.avail.upPct >= 0 && r.avail.upPct <= 100);
  }
});

test('every needs-attention entry names a real system and is ranked by severity', () => {
  const d = buildSummary({ type: 'weekly', now: NOW, tz: 'UTC' });
  const ids = new Set(d.systems.map((r) => r.id));
  for (const a of d.attention) {
    assert.ok(ids.has(a.system), `${a.system} is a fleet system`);
    assert.ok(['warning', 'critical'].includes(a.sev));
  }
  const rank = { critical: 0, warning: 1 };
  for (let i = 1; i < d.attention.length; i += 1) assert.ok(rank[d.attention[i].sev] >= rank[d.attention[i - 1].sev], 'critical before warning');
});

test('filtering by environment narrows the fleet', () => {
  const prod = buildSummary({ type: 'weekly', now: NOW, tz: 'UTC', systems: DEMO_SYSTEMS.filter((s) => s.env === 'PROD') });
  assert.ok(prod.systems.length && prod.systems.every((r) => r.env === 'PROD'));
});

test('an incident store feeds opened/resolved/open counts and MTTA/MTTR', () => {
  const incidents = [
    { createdAt: NOW - 2 * 3600e3, system: 'PROD01', title: 'Stuck job', severity: 'critical', ackedAt: NOW - 2 * 3600e3 + 5 * 60e3 }, // still open
    { createdAt: NOW - 3 * 864e5, resolvedAt: NOW - 3 * 864e5 + 40 * 60e3, system: 'PROD02', title: 'CPU', severity: 'warning' }, // opened and resolved in window
  ];
  const d = buildSummary({ type: 'weekly', now: NOW, tz: 'UTC', incidents });
  assert.equal(d.incidents.source, 'store');
  assert.equal(d.incidents.opened, 2, 'both were created inside the 7-day window');
  assert.equal(d.incidents.resolved, 1);
  assert.equal(d.incidents.open, 1);
  assert.equal(d.incidents.mttaMin, 5);
  assert.equal(d.incidents.mttrMin, 40);
});

test('capacity forecast flags a partition over the warning line now', () => {
  const d = buildSummary({ type: 'weekly', now: NOW, tz: 'UTC' });
  const dr = d.systems.find((r) => r.id === 'DR01');
  assert.ok(dr.asp.now >= 80, 'DR01 sits above the 80% warning line in the demo fleet');
  assert.equal(dr.asp.daysToWarn, 0, 'already over, so zero days');
});

test('HTML and CSV render for every report type', () => {
  for (const t of REPORT_TYPES) {
    const d = buildSummary({ type: t.key, now: NOW, tz: 'UTC' });
    const html = summaryHtml(d);
    assert.match(html, /<!DOCTYPE html>/);
    assert.ok(html.includes(d.verdict.headline), 'verdict appears in the HTML');
    assert.ok(html.length > 2000);
    const csv = summaryCsv(d);
    const lines = csv.trim().split('\n');
    assert.ok(lines.some((l) => l.startsWith('System,Env,Status')), 'CSV has a system header row');
    assert.equal(lines.filter((l) => /^(PROD|UAT|DEV|DR)/.test(l)).length, d.systems.length);
  }
});

test('shared conclusions: status, attention, verdict, incidents', async () => {
  const { systemStatus, attentionFor, verdictFor, incidentsFromStore, headroomOf } = await import('../public/js/report/summary.js');
  assert.equal(systemStatus({ cpuLevel: 'ok', aspLevel: 'ok', daysToWarn: 14.5 }), 'ok');
  assert.equal(systemStatus({ cpuLevel: 'ok', aspLevel: 'ok', daysToWarn: 14 }), 'warning');
  assert.equal(systemStatus({ cpuLevel: 'warning', aspLevel: 'ok', daysToWarn: null, avail: { met: false } }), 'critical');
  const row = (id, status, asp = {}) => ({ id, status, cpu: { level: 'ok' }, asp: { level: 'ok', daysToWarn: null, now: 70, ...asp } });
  // Once the ASP is over the warning line, the forecast line is not repeated.
  assert.deepEqual(attentionFor([row('A', 'warning', { level: 'warning', daysToWarn: 0, now: 82 })]).map((a) => a.what), ['System ASP over warning line']);
  assert.deepEqual(attentionFor([row('A', 'warning', { daysToWarn: 5 })]).map((a) => a.what), ['ASP approaching the warning line']);
  assert.equal(verdictFor([row('A', 'ok')]).headline, 'System healthy');
  assert.equal(verdictFor([row('A', 'ok'), row('B', 'ok')]).headline, 'All 2 systems healthy');
  assert.equal(verdictFor([row('A', 'critical'), row('B', 'warning')]).headline, 'Action required on A');
  assert.equal(headroomOf([row('A', 'ok', { daysToWarn: 30 }), row('B', 'ok')]), 1);
  const MIN = 60e3, t0 = Date.UTC(2026, 0, 5);
  const inc = incidentsFromStore([
    { system: 'A', createdAt: t0, ackedAt: t0 + 10 * MIN, resolvedAt: t0 + 30 * MIN, title: 'x', severity: 'warning' },
    { system: 'B', createdAt: t0, title: 'y', severity: 'critical' },
  ], { from: t0 - MIN, to: t0 + 60 * MIN, ids: new Set(['A']) });
  assert.deepEqual([inc.opened, inc.resolved, inc.open, inc.mttaMin, inc.mttrMin], [1, 1, 0, 10, 30]);
});
