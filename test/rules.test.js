import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../public/js/rules.js';

const rule = RULES.find((r) => r.name === 'IBMiSubsystemDown');
const sbs = (library, name, status) => ({ library, name, status, active: 0, max: null });

test('inactive copies in other libraries do not raise IBMiSubsystemDown', () => {
  const s = { subsystems: [sbs('QSYS', 'QBATCH', 'ACTIVE'), sbs('QINMEDIA', 'QBATCH', 'INACTIVE'), sbs('QINMEDIA', 'QINTER', 'INACTIVE'), sbs('QSYS', 'QINTER', 'ACTIVE')] };
  assert.deepEqual(rule.match({ s }), []);
});

test('IBMiSubsystemDown fires once per name when no copy is active, naming the QSYS one', () => {
  const s = { subsystems: [sbs('QINMEDIA', 'QBATCH', 'INACTIVE'), sbs('QSYS', 'QBATCH', 'INACTIVE'), sbs('QSYS', 'QINTER', 'ACTIVE')] };
  const m = rule.match({ s });
  assert.equal(m.length, 1);
  assert.equal(m[0].labels.subsystem, 'QSYS/QBATCH');
});

test('a subsystem that does not exist at all is not reported', () => {
  assert.deepEqual(rule.match({ s: { subsystems: [] } }), []);
});
