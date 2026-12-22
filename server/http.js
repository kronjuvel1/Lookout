// HTTP building blocks: security headers, responses, request bodies, cookies and static files.
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join, normalize, sep } from 'node:path';

export const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.webp': 'image/webp', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

// Content-Security-Policy. The app is self-contained: no CDNs, fonts or third-party scripts, so
// everything is 'self'. script-src is hash-locked — the only inline scripts are the tiny theme/
// sidebar bootstraps in the HTML pages, pinned by sha256 so nothing else inline can run (no
// 'unsafe-inline', no 'unsafe-eval'). Inline style attributes are used throughout the rendered
// views, so style-src allows them; they can't execute script. The hashes are worked out at start-up
// from the inline <script> blocks in the pages themselves, so editing one never breaks the page.
export function contentSecurityPolicy(root, pages = ['app.html', 'login.html', 'index.html']) {
  const hashes = pages.flatMap((f) => {
    let html;
    try { html = readFileSync(join(root, f), 'utf8'); } catch { return []; }
    return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  });
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
    "manifest-src 'self'",
    `script-src 'self' ${[...new Set(hashes)].join(' ')}`,
  ].join('; ');
}

// Deny powerful browser features the dashboard never uses.
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=(), browsing-topics=()';

/** send(res, status, body, type, extraHeaders), json(res, status, value) and headers(type), with the security headers on every answer. */
export function responders(csp) {
  const security = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'content-security-policy': csp,
    'permissions-policy': PERMISSIONS_POLICY,
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
  };
  const send = (res, code, body, type, extra = {}) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...security, ...extra });
    res.end(body);
  };
  const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json');
  /** The headers send() would use, for an answer that is written in parts (the live stream). */
  const headers = (type, extra = {}) => ({ 'content-type': type, 'cache-control': 'no-store', ...security, ...extra });
  return { send, json, headers };
}

/** Read a JSON request body of at most `limit` bytes. Rejects with 'too large' or 'bad json'. */
export function readJson(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

/** Helpers that depend on whether Lookout sits behind a trusted reverse proxy. */
export function requestInfo({ trustProxy, cookieSecure, cookieName }) {
  const clientOf = (req) => (trustProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
  const secureReq = (req) => cookieSecure || (trustProxy && req.headers['x-forwarded-proto'] === 'https');
  const sessionCookie = (req, value, maxAgeS) => [
    `${cookieName}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeS}`, secureReq(req) ? 'Secure' : '',
  ].filter(Boolean).join('; ');
  // Browsers send Origin on POST; refuse a change posted from another site.
  const sameOrigin = (req) => {
    const o = req.headers.origin;
    if (!o) return true;
    try { return new URL(o).host === (trustProxy && req.headers['x-forwarded-host'] || req.headers.host); } catch { return false; }
  };
  return { clientOf, sessionCookie, sameOrigin };
}

// Pages and endpoints anyone may reach. /metrics, /healthz and /readyz stay open for Prometheus
// and probes; the office deployment keeps /metrics off the network at the proxy.
const OPEN = new Set(['/login', '/login.html', '/auth/login', '/auth/me', '/healthz', '/readyz', '/metrics', '/favicon.svg', '/manifest.webmanifest', '/css/base.css', '/css/tokens.css', '/css/lookout.css']);
// Images are public so the sign-in page can show the logo; none of them carry data.
const OPEN_PREFIX = ['/img/', '/fonts/'];
export const isOpen = (p) => OPEN.has(p) || OPEN_PREFIX.some((x) => p.startsWith(x));

/** Serve a file from root. Clean URLs, as on Vercel: /app serves app.html. */
export async function serveStatic(root, pathname, res, send) {
  const path = pathname === '/' ? '/index.html' : extname(pathname) ? pathname : `${pathname.replace(/\/$/, '')}.html`;
  let rel;
  try { rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''); } catch { return send(res, 400, 'Bad request', 'text/plain'); }
  const file = join(root, rel);
  if (!file.startsWith(root + sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    send(res, 200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream', { 'cache-control': 'no-cache' });
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}
