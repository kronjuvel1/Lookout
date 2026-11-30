// Write sample reports from demo data, without a browser or a server.
//   npm run sample-report                 -> last 7 days, hourly, Excel and CSV, in ./reports
//   npm run sample-report -- 30d 15 America/New_York
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { demoSamples, rawStep, periodRange } from '../public/js/report/series.js';
import { makeReport } from '../public/js/report/build.js';

const [period = '7d', minutes = '60', tz = Intl.DateTimeFormat().resolvedOptions().timeZone, dir = 'reports'] = process.argv.slice(2);
const stepMs = Number(minutes) * 60e3;
const { from, to } = periodRange(period, { tz });
const samples = demoSamples(from, to, { stepMs: rawStep(stepMs), tz });
const system = { name: 'PROD01', model: 'Power10 S1014 (9105-41B)', release: 'V7R5M0', cpus: 4 };
mkdirSync(dir, { recursive: true });
for (const format of ['xlsx', 'csv']) {
  const r = await makeReport({ samples, from, to, stepMs, tz, format, system, source: 'demo', zipOptions: { deflate: async (b) => deflateRawSync(b) } });
  writeFileSync(`${dir}/${r.name}`, r.bytes);
  console.log(`${dir}/${r.name}  ${(r.bytes.length / 1024).toFixed(0)} KB, ${r.rows.length} rows`);
}
