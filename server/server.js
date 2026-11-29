// Lookout server: serves the dashboard and a read-only /api/snapshot endpoint.
// No framework. The only optional dependency is the `odbc` package (live mode).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemo } from '../public/demo.js';
import { QUERIES, mapSnapshot } from './queries.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.BIND || '127.0.0.1';
const MIN_INTERVAL_MS = Number(process.env.MIN_INTERVAL_MS || 2000);
const HISTORY_POINTS = 180;

const connectionString = process.env.IBMI_CONNECTION_STRING || (process.env.IBMI_HOST
  ? [
      'DRIVER=IBM i Access ODBC Driver',
      `SYSTEM=${process.env.IBMI_HOST}`,
      `UID=${process.env.IBMI_USER || ''}`,
      `PWD=${process.env.IBMI_PASSWORD || ''}`,
      'NAM=1', 'CCSID=1208', 'TRANSLATE=1',
    ].join(';')
  : null);
const LIVE = Boolean(connectionString) && process.env.DEMO !== '1';

// ---------- data sources ----------
let source;
if (LIVE) {
  let odbc;
  try { odbc = (await import('odbc')).default; } catch {
    console.error('Live mode needs the odbc package and the IBM i Access ODBC driver. Run: npm install odbc');
    process.exit(1);
  }
  let conn = null;
  const history = [];
  const run = async (sql) => conn.query(sql);
  source = async () => {
    if (!conn) conn = await odbc.connect(connectionString);
    try {
      const rows = {};
      for (const [k, sql] of Object.entries(QUERIES)) rows[k] = await run(sql);
      const snap = mapSnapshot(rows, history);
      history.push({ t: snap.timestamp, v: snap.status.cpuPct });
      while (history.length > HISTORY_POINTS) history.shift();
      snap.cpuHistory = [...history];
      return snap;
    } catch (e) {
      try { await conn.close(); } catch {}
      conn = null; // reconnect on the next request
      throw e;
    }
  };
} else {
  const demo = createDemo();
  source = async () => demo.snapshot();
}

// Many browser tabs share one IBM i query cycle.
let cached = null, cachedAt = 0, inFlight = null;
async function snapshot() {
  if (cached && Date.now() - cachedAt < MIN_INTERVAL_MS) return cached;
  inFlight ??= source().then((s) => { cached = s; cachedAt = Date.now(); return s; }).finally(() => { inFlight = null; });
  return inFlight;
}

// ---------- http ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const send = (res, code, body, type) => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
};

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');

  if (url.pathname === '/api/snapshot') {
    try {
      return send(res, 200, JSON.stringify(await snapshot()), 'application/json');
    } catch (e) {
      console.error(new Date().toISOString(), 'IBM i query failed:', e.odbcErrors?.[0]?.message || e.message);
      return send(res, 502, JSON.stringify({ error: `Could not read from IBM i: ${e.odbcErrors?.[0]?.message || e.message}.` }), 'application/json');
    }
  }
  if (url.pathname === '/api/health') return send(res, 200, JSON.stringify({ ok: true, mode: LIVE ? 'live' : 'demo' }), 'application/json');

  const rel = normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)).replace(/^([/\\])+/, '');
  const file = join(ROOT, rel);
  if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    send(res, 200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}).listen(PORT, HOST, () => {
  console.log(`Lookout on http://${HOST}:${PORT} (${LIVE ? `live: ${process.env.IBMI_HOST || 'connection string'}` : 'demo data'})`);
});
