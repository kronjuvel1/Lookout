// Checks the IBM i connection and every query Lookout for i uses, then exits.
//   npm run check-ibmi
// Reads IBMI_HOST, IBMI_USER and IBMI_PASSWORD (or IBMI_CONNECTION_STRING) from .env.
import { QUERIES, OPTIONAL, FALLBACKS } from '../server/queries.js';
import { connectionStringFrom } from '../server/config.js';
import { fullError, explainQueryError } from '../server/collector.js';

const env = process.env;
const cs = connectionStringFrom(env);

const ok = (s) => console.log(`  ✓ ${s}`);
const bad = (s) => console.log(`  ✗ ${s}`);
const warn = (s) => console.log(`  ! ${s}`);
// Every message the driver gave, and what an SQL0666 or authority error means.
const why = (e) => explainQueryError(fullError(e));

if (!cs) {
  console.log('No IBM i settings found. Copy .env.example to .env and fill in IBMI_HOST, IBMI_USER and IBMI_PASSWORD.');
  process.exit(1);
}

let odbc;
try { odbc = (await import('odbc')).default; } catch {
  bad('The odbc package is not installed. Run: npm install odbc');
  process.exit(1);
}

console.log(`Connecting to ${env.IBMI_HOST || 'the connection string'} as ${env.IBMI_USER || '(from connection string)'}...`);
let conn;
const t0 = performance.now();
try {
  conn = await odbc.connect(cs);
  ok(`Connected in ${Math.round(performance.now() - t0)} ms`);
} catch (e) {
  bad(`Could not connect: ${why(e)}`);
  console.log('\nCheck that the IBM i Access ODBC driver is installed (odbcinst -q -d should list it),');
  console.log('that ports 449, 8470, 8471 and 8476 are reachable, and that the user and password are right.');
  process.exit(1);
}

let required = 0, optional = 0;
console.log('\nQueries:');
for (const [name, sql] of Object.entries(QUERIES)) {
  const t = performance.now();
  try {
    const rows = await conn.query(sql);
    ok(`${name.padEnd(11)} ${String(rows.length).padStart(4)} rows  ${Math.round(performance.now() - t)} ms`);
  } catch (err) {
    let e = err;
    let used = null, lastErr = e;
    for (const [label, alt] of FALLBACKS[name] || []) {
      try { const rows = await conn.query(alt); used = `${label}, ${rows.length} rows`; break; } catch (e2) { lastErr = e2; }
    }
    if (used) { warn(`${name.padEnd(11)} using ${used} (${why(e)})`); continue; }
    e = lastErr;
    if (OPTIONAL.has(name)) { warn(`${name.padEnd(11)} ${why(e)}`); optional++; } else { bad(`${name.padEnd(11)} ${why(e)}`); required++; }
  }
}
await conn.close();

console.log('');
if (required) {
  console.log('Lookout for i cannot run against this system until the failed system query works.');
  process.exit(1);
}
console.log(optional
  ? `Ready. ${optional} optional ${optional === 1 ? 'query' : 'queries'} failed, so those parts of the dashboard will be empty.`
  : 'Ready. Every query works. Start Lookout for i with npm run live.');
