// The dashboard's own conclusions, without a browser: the overall state line, partition health,
// alert grouping and where each alert sends you. test/browser/ drives the real pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overall, systemHealth, groupBlocked } from '../public/js/dashboard/model.js';
import { alertTarget, alertTitle, tabGroup, navKey, NAV, TAB_GROUPS } from '../public/js/dashboard/state.js';
import { createDemo } from '../public/js/demo.js';
import { createEngine } from '../public/js/engine.js';

const snap = (firing = [], extra = {}) => ({ system: { name: 'PROD01' }, alerts: { firing }, health: {}, timestamp: Date.UTC(2026, 0, 1), ...extra });
const alert = (name, severity, extra = {}) => ({ name, severity, summary: `${name} summary`, labels: {}, ...extra });

test('overall: healthy, warning, critical and unreachable', () => {
  assert.deepEqual(overall(snap()), { state: 'ok', title: 'PROD01 is healthy', text: 'No alerts are firing. Lookout for i checks every rule on each collection.' });
  const w = overall(snap([alert('IBMiHighCPU', 'warning')]));
  assert.equal(w.state, 'warning');
  assert.equal(w.title, '1 warning on PROD01');
  const c = overall(snap([alert('IBMiHighCPU', 'warning'), alert('IBMiASPCritical', 'critical'), alert('IBMiDown', 'critical')]));
  assert.equal(c.state, 'critical');
  assert.equal(c.title, '2 critical alerts and 1 warning on PROD01');
  assert.equal(c.text, 'IBMiASPCritical summary'); // the first critical one leads
  const down = overall(snap([], { stale: true, health: { lastError: { message: 'Connection refused' } } }));
  assert.equal(down.state, 'critical');
  assert.match(down.title, /can’t reach PROD01/);
  assert.match(down.text, /Connection refused/);
});

test('systemHealth: pending before the first snapshot, critical when stale', () => {
  assert.deepEqual(systemHealth({ snapshot: null }), { state: 'pending', connected: false });
  assert.deepEqual(systemHealth({ snapshot: snap([], { stale: true }) }), { state: 'critical', connected: false });
  assert.deepEqual(systemHealth({ snapshot: snap([alert('IBMiHighCPU', 'warning')]) }), { state: 'warning', connected: true });
});

test('groupBlocked folds a job in MSGW into the inquiry it waits on', () => {
  const job = '123/QPGMR/NIGHTLY';
  const list = [
    alert('IBMiJobInMSGW', 'warning', { labels: { job } }),
    alert('IBMiInquiryWaiting', 'critical', { labels: { job } }),
    alert('IBMiJobInMSGW', 'warning', { labels: { job: '9/A/OTHER' } }),
    alert('IBMiHighCPU', 'warning'),
  ];
  const out = groupBlocked(list);
  assert.equal(out.length, 3);
  assert.equal(out[0].name, 'IBMiInquiryWaiting');
  assert.equal(out[0]._blocks.labels.job, job);
  assert.equal(out[1].labels.job, '9/A/OTHER');
});

test('groupBlocked folds a severe message into its own open inquiry, and only then', () => {
  const inquiry = alert('IBMiInquiryWaiting', 'critical', { key: 'q', labels: { job: '1/A/X', msgid: 'CPA5305' } });
  const severe = (msgid, extra) => alert('IBMiSevereMessage', 'warning', { labels: { msgid }, value: 1, ...extra });
  const job = alert('IBMiJobInMSGW', 'warning', { labels: { job: '1/A/X' } });
  const out = groupBlocked([inquiry, job, severe('CPA5305'), severe('CPF0907')]);
  assert.deepEqual(out.map((a) => a.name), ['IBMiInquiryWaiting', 'IBMiSevereMessage']);
  assert.deepEqual(out[0]._also.map((a) => a.name), ['IBMiJobInMSGW', 'IBMiSevereMessage']);
  assert.equal(out[1].labels.msgid, 'CPF0907', 'a severe message nobody is asked about stays');
  // Sent more often than it is waiting: the earlier ones are news of their own.
  assert.equal(groupBlocked([inquiry, severe('CPA5305', { value: 3 })]).length, 2);
  assert.equal(groupBlocked([inquiry, severe('CPA5305', { value: undefined, summary: 'x Sent 3 times in the last 2 hours.' })]).length, 2);
});

test('every alert opens the page where it is investigated', () => {
  assert.deepEqual(alertTarget({ name: 'IBMiJobInMSGW', labels: { job: '123/QPGMR/NIGHTLY' } }), { href: '#jobs?q=NIGHTLY', label: 'Open job' });
  assert.equal(alertTarget({ name: 'IBMiInquiryWaiting' }).href, '#messages');
  assert.equal(alertTarget({ name: 'IBMiASPCritical' }).href, '#capacity');
  assert.equal(alertTarget({ name: 'IBMiDiskUnitBusy' }).href, '#storage');
  assert.equal(alertTarget({ name: 'IBMiSubsystemDown' }).label, 'Subsystems');
  assert.equal(alertTarget({ name: 'Unknown' }).href, '#health');
  assert.equal(alertTitle({ name: 'IBMiHighCPU' }), 'High CPU');
  assert.equal(alertTitle({ name: 'SomethingNew' }), 'SomethingNew');
});

test('pages that share a sidebar entry keep their own addresses', () => {
  assert.equal(navKey('scheduled'), 'summary');
  assert.equal(navKey('storage'), 'capacity');
  assert.equal(navKey('jobs'), 'jobs');
  assert.equal(tabGroup('reports').title, 'Reports');
  const pages = new Set(NAV.flatMap(([, items]) => items.map(([k]) => k)));
  for (const g of TAB_GROUPS) assert.ok(pages.has(g.nav), `${g.nav} has a sidebar entry`);
});

test('a demo snapshot gives a sensible overall state', async () => {
  const d = createDemo('incident');
  const e = createEngine({ source: d.source, version: 'test' });
  e.seed(d.backfill());
  await e.collect();
  const o = overall(e.snapshot());
  assert.ok(['ok', 'warning', 'critical'].includes(o.state));
  assert.match(o.title, /PROD01|healthy|alert|warning/);
});
