import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync, deflateRawSync } from 'node:zlib';
import { intervals, byDay, periodRange, wall, demoSamples, rawStep, MIN, HOUR, DAY } from '../public/js/report/series.js';
import { zip, crc32, colName, Workbook } from '../public/js/report/xlsx.js';
import { makeReport, buildCsv } from '../public/js/report/build.js';
import { createReports } from '../server/report.js';
import { trendStep, bucket } from '../public/js/trend.js';

const TZ = 'Asia/Manila';
const deflate = async (b) => deflateRawSync(b);

/** Read a zip back: { name: text } for every entry. */
function unzip(bytes) {
  const buf = Buffer.from(bytes), out = {};
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    assert.equal(crc32(data), crc, `CRC of ${name}`);
    out[name] = data.toString('utf8');
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

test('intervals average, take peaks, weight Prometheus counts and keep gaps', () => {
  const t0 = Date.UTC(2026, 10, 30, 0, 0) - 8 * HOUR; // local midnight in Manila
  const s = [
    { t: t0 + 1 * MIN, cpu: 10, msgw: 0 }, { t: t0 + 2 * MIN, cpu: 30, msgw: 2 },
    // second hour empty, third hour: one Prometheus sample standing for 4 collections
    { t: t0 + 2 * HOUR, cpu: 50, cpuMax: 80, n: 4 },
  ];
  const rows = intervals(s, { from: t0, to: t0 + 3 * HOUR, stepMs: HOUR, tz: TZ });
  assert.equal(rows.length, 3);
  assert.deepEqual([rows[0].cpu, rows[0].cpuPeak, rows[0].msgw, rows[0].n], [20, 30, 2, 2]);
  assert.equal(rows[1].n, 0);
  assert.equal(rows[1].cpu, null);
  assert.deepEqual([rows[2].cpu, rows[2].cpuPeak, rows[2].n], [50, 80, 4]);
});

test('periods are whole local days, also across a daylight saving change', () => {
  const tz = 'America/New_York';
  const r = periodRange('custom', { tz, now: Date.UTC(2026, 11, 1), fromDate: '2026-10-31', toDate: '2026-11-02' });
  assert.equal(wall(r.from, tz).h, 0);
  assert.equal((r.to - r.from) / HOUR, 73); // 1 November has 25 hours
  const days = byDay(intervals([], { ...r, stepMs: HOUR, tz }), tz);
  assert.deepEqual(days.map((d) => d.rows.length), [24, 25, 24]);
  assert.throws(() => periodRange('custom', { tz, fromDate: '2026-11-05', toDate: '2026-11-01' }), /before the start/);
});

test('demo history is deterministic', () => {
  const t = Date.UTC(2026, 10, 1);
  const a = demoSamples(t, t + 6 * HOUR, { tz: TZ }), b = demoSamples(t, t + 6 * HOUR, { tz: TZ });
  assert.deepEqual(a, b);
  assert.ok(a.every((x) => x.cpu >= 3 && x.cpu <= 99 && x.asp > 40));
});

test('zip round-trips, stored or deflated', async () => {
  const files = [{ name: 'a.txt', data: new TextEncoder().encode('hello '.repeat(100)) }, { name: 'b/c.xml', data: new TextEncoder().encode('<x/>') }];
  for (const opts of [{ deflate }, { deflate: async () => null }]) {
    const out = unzip(await zip(files, opts));
    assert.equal(out['a.txt'], 'hello '.repeat(100));
    assert.equal(out['b/c.xml'], '<x/>');
  }
  assert.equal(colName(1), 'A');
  assert.equal(colName(27), 'AA');
  assert.equal(colName(703), 'AAA');
});

test('a week report has a summary and CPU, Memory and Disk sheets with one chart each', async () => {
  const tz = TZ, now = Date.UTC(2026, 10, 30, 6);
  const { from, to } = periodRange('7d', { tz, now });
  const samples = demoSamples(from, to, { stepMs: rawStep(HOUR), tz });
  const r = await makeReport({ samples, from, to, stepMs: HOUR, tz, system: { name: 'PROD01' }, source: 'demo', zipOptions: { deflate } });
  assert.match(r.name, /^lookout-for-i-PROD01-2026-11-24-to-2026-11-30-1h\.xlsx$/);
  const parts = unzip(r.bytes);
  const wbXml = parts['xl/workbook.xml'];
  const names = [...wbXml.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ['Summary', 'CPU', 'Memory', 'Disk']);
  assert.equal(Object.keys(parts).filter((n) => n.startsWith('xl/charts/')).length, 3 + 3);
  // Day 1 is rows 5-28 of the CPU sheet: average, the self-weighted average, and peak.
  assert.match(parts['xl/worksheets/sheet1.xml'], /AVERAGE\('CPU'!\$C\$5:\$C\$28\)/);
  assert.match(parts['xl/worksheets/sheet1.xml'], /SUMPRODUCT\('CPU'!\$C\$5:\$C\$28,'CPU'!\$C\$5:\$C\$28\)\/SUM\('CPU'!\$C\$5:\$C\$28\)/);
  assert.match(parts['xl/worksheets/sheet1.xml'], /COUNTIF\('Memory'!\$C\$5:\$C\$28,&quot;&lt;10&quot;\)/);
  assert.match(parts['xl/worksheets/sheet2.xml'], /<pane xSplit="2" ySplit="4" topLeftCell="C5"/);
  assert.match(parts['xl/charts/chart4.xml'], /<c:valAx><c:axId val="500000004"\/>.*<c:axPos val="r"\/>/);
  for (const [name, text] of Object.entries(parts)) assert.ok(!/[\u0000-\u0008]/.test(text), `control characters in ${name}`);
  assert.ok(parts['[Content_Types].xml'].includes('/xl/charts/chart1.xml'));
});

test('csv has a BOM, local and UTC times and one row per interval', () => {
  const t0 = Date.UTC(2026, 10, 29, 16);
  const rows = intervals([{ t: t0 + MIN, cpu: 12.34, asp: 80 }], { from: t0, to: t0 + 2 * HOUR, stepMs: HOUR, tz: TZ });
  const csv = buildCsv({ rows, tz: TZ });
  const lines = csv.trim().split('\r\n');
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Interval start,Day,Interval start \(UTC\),CPU average \(%\)/);
  assert.match(lines[1], /^2026-11-30 00:00,Mon,2026-11-29T16:00:00Z,12.3,12.3,80,/);
});

test('sheet names that Excel refuses are rejected', () => {
  const wb = new Workbook();
  assert.throws(() => wb.addSheet('a/b'), /Invalid sheet name/);
  wb.addSheet('Data');
  assert.throws(() => wb.addSheet('data'), /Duplicate/);
});

test('reports read Prometheus history at the report interval', async () => {
  const calls = [];
  const step = HOUR, end = Date.UTC(2026, 10, 30, 3);
  const fakeFetch = async (url) => {
    const u = new URL(url);
    calls.push(u.searchParams.get('query'));
    const q = u.searchParams.get('query');
    const v = q.includes('count_over_time') ? '240' : q.includes('max_over_time(ibmi_cpu') ? '91' : '42';
    return { ok: true, json: async () => ({ status: 'success', data: { result: [{ values: [[end / 1000, v]] }] } }) };
  };
  const engine = { snapshot: () => ({ system: { name: 'PROD01' } }), samples: () => [], oldest: () => null };
  const reports = createReports({ engine, live: true, prometheusUrl: 'http://prom:9090/', version: 't', log: { info() {}, warn() {} }, fetchImpl: fakeFetch });
  const { source, samples } = await reports.samples({ from: end - 2 * HOUR, to: end, stepMs: step, tz: 'UTC' });
  assert.equal(source, 'prometheus');
  assert.ok(calls.some((q) => q === 'max(avg_over_time(ibmi_cpu_utilization_percent[3600s]))'));
  // The value stamped at the end of a window belongs to the row that starts one interval earlier.
  assert.deepEqual(samples.map((s) => [s.t, s.cpu, s.cpuMax, s.n]), [[end - HOUR, 42, 91, 240]]);
  const rows = intervals(samples, { from: end - 2 * HOUR, to: end, stepMs: step, tz: 'UTC' });
  assert.deepEqual([rows[1].cpu, rows[1].cpuPeak, rows[1].n], [42, 91, 240]);
});

test('without Prometheus, live reports use the last day in memory', async () => {
  const engine = { snapshot: () => null, samples: (a, b) => [{ t: a + 1, cpu: 5 }], oldest: () => 123 };
  const reports = createReports({ engine, live: true, prometheusUrl: null, version: 't', log: { info() {}, warn() {} } });
  const r = await reports.samples({ from: 0, to: DAY, stepMs: HOUR, tz: 'UTC' });
  assert.equal(r.source, 'memory');
  assert.equal(r.oldest, 123);
});

test('7, 14 and 30 day trends come from Prometheus, with gaps and where the readings begin', async () => {
  const now = Date.UTC(2026, 11, 22, 6);
  const range = 14 * DAY, step = trendStep(range);
  assert.equal(step, 168 * 60e3); // 120 points
  const to = Math.floor(now / step) * step;
  // Readings for the last 40 windows (under 5 days) only, with one window missing.
  const ends = [];
  for (let t = to - 39 * step; t <= to; t += step) if (t !== to - 10 * step) ends.push(t);
  const asked = [];
  const fakeFetch = async (url) => {
    const q = new URL(url).searchParams.get('query');
    asked.push(q);
    // Replies were never read (the query was refused): Prometheus has no series for them.
    const result = q.includes('messages_waiting_reply') ? [] : [{ values: ends.map((t) => [t / 1000, q.includes('count_over_time') ? '10' : q.includes('max_over_time(ibmi_cpu') ? '60' : '20']) }];
    return { ok: true, json: async () => ({ status: 'success', data: { result } }) };
  };
  const engine = { snapshot: () => null, samples: () => [], oldest: () => null };
  const reports = createReports({ engine, live: true, prometheusUrl: 'http://prom:9090', version: 't', log: { info() {}, warn() {} }, fetchImpl: fakeFetch });
  const h = await reports.trend(range, now);
  assert.equal(h.source, 'prometheus');
  assert.equal(asked.length, 7); // only what the Trends page draws
  assert.equal(h.points.length, ends.length);
  assert.equal(h.points.at(-1).t, to);
  assert.deepEqual([h.points[0].cpu, h.points[0].cpuMax, h.points[0].replies], [20, 60, null]);
  assert.equal(h.oldest, ends[0] - step);
  assert.equal(h.gaps.length, 1);
  assert.equal(h.gaps[0].why, 'none');
  const none = createReports({ engine, live: true, prometheusUrl: null, version: 't', log: { info() {}, warn() {} } });
  assert.equal(await none.trend(range), null);
});

test('bucket keeps a figure with no readings as null, never 0', () => {
  const rows = bucket([{ t: 0, cpu: null, asp: 1, active: 5, msgw: null, replies: null }, { t: 10, cpu: 40, asp: 1, active: 7, msgw: 1, replies: null }], 0, 60e3);
  assert.deepEqual(rows, [{ t: 0, n: 2, cpu: 40, cpuMax: 40, asp: 1, active: 6, msgw: 1, replies: null }]);
});

test('a live summary reports only what was measured, and counts firing alerts', async () => {
  const engine = { snapshot: () => ({ system: { name: 'S784C92X', release: 'V7R4' } }), samples: (a) => [{ t: a + 1, cpu: 0.2, asp: 40, active: 180, msgw: 0 }], oldest: () => 0 };
  const firing = [{ key: 'fp2', name: 'IBMiSevereMessage', severity: 'warning', summary: 'CPF9E7C: grace period expired' }];
  const reports = createReports({ engine, live: true, prometheusUrl: null, version: 't', log: { info() {}, warn() {} }, alertHistory: () => ({ firing }) });
  const { to } = (await reports.digest({ type: 'weekly', tz: 'UTC', incidents: [] })).period;
  const records = [
    { key: 'fp1@1', system: 'S784C92X', severity: 'critical', title: 'Subsystem down', createdAt: to - 3 * HOUR, resolvedAt: to - 2 * HOUR, ackedAt: null },
    { key: 'fp2', system: 'S784C92X', severity: 'warning', title: 'Severe operator message', createdAt: to - HOUR, resolvedAt: null, ackedAt: null },
  ];
  const d = await reports.digest({ type: 'weekly', tz: 'UTC', incidents: records });
  const r = d.systems[0];
  assert.equal(r.id, 'S784C92X');
  assert.equal(r.env, null, 'no environment is claimed unless LOOKOUT_ENVIRONMENT is set');
  assert.equal(r.status, 'warning');
  assert.equal(d.verdict.level, 'warning');
  assert.ok(d.attention.some((a) => a.what === 'Severe operator message'));
  assert.deepEqual([r.ha, r.bkp, r.maint.ptfBehind], [null, null, null]);
  assert.deepEqual([d.incidents.opened, d.incidents.resolved, d.incidents.open], [2, 1, 1]);
  const html = reports.render(d, 'html').body;
  assert.ok(html.includes('Not measured'));
  assert.ok(!html.includes('Not replicated'));
  assert.ok(reports.render(d, 'csv').body.includes('not measured'));
});
