// Starts the real Lookout for i server (node server/server.js) on a free port for a test, in demo
// mode unless the test passes other settings. The tests talk to it over HTTP, so they check the
// server as people and Prometheus use it, whatever the files inside server/ look like.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../../server/server.js', import.meta.url));

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = /** @type {import('node:net').AddressInfo} */ (s.address()); s.close(() => resolve(port)); });
});

export async function startServer(env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    env: {
      PATH: process.env.PATH, PORT: String(port), BIND: '127.0.0.1', LOG_LEVEL: 'warn', COLLECT_INTERVAL_MS: '500', ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (c) => { output += c; });
  child.stderr.on('data', (c) => { output += c; });
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  const base = `http://127.0.0.1:${port}`;
  const request = (path, opts = {}) => fetch(base + path, { redirect: 'manual', ...opts });

  // Ready once /healthz answers; give up if the process ends first.
  for (let i = 0; ; i++) {
    const code = await Promise.race([exited.then((c) => ({ exit: c })), new Promise((r) => setTimeout(r, 50))]);
    if (code && 'exit' in code) return { exitCode: code.exit, output: () => output, stop: async () => {} };
    try { if ((await request('/healthz')).ok) break; } catch {}
    if (i > 200) { child.kill(); throw new Error(`server did not start:\n${output}`); }
  }
  return {
    base, port, request, output: () => output,
    json: async (path, opts) => { const r = await request(path, opts); return { status: r.status, headers: r.headers, body: await r.json() }; },
    stop: async () => { child.kill('SIGTERM'); await exited; },
  };
}

// Waits until fn() returns something truthy, or fails after `ms`.
export async function eventually(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}
