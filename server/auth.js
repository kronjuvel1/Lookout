// Sign-in for Lookout for i: scrypt password hashes, HMAC-signed session cookies, a login rate limit.
// Users come from LOOKOUT_USERS:  name=s1.<salt>.<hash>,name2=s1.<salt>.<hash>
// Create a line with:  npm run add-user -- <name>
import { scrypt as scryptCb, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';

/** @type {(password: string, salt: Buffer, keylen: number, options: object) => Promise<Buffer>} */
const scrypt = promisify(scryptCb);
const KEYLEN = 32;
const PARAMS = { N: 16384, r: 8, p: 1 };
const b64 = (buf) => Buffer.from(buf).toString('base64url');
export const USERNAME = /^[A-Za-z0-9._-]{1,32}$/;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(String(password), salt, KEYLEN, PARAMS);
  return `s1.${b64(salt)}.${b64(key)}`;
}

export async function verifyPassword(password, stored) {
  const [v, salt, key] = String(stored || '').split('.');
  if (v !== 's1' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64url');
  const got = await scrypt(String(password), Buffer.from(salt, 'base64url'), want.length, PARAMS);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function parseUsers(spec = '') {
  const users = new Map();
  for (const part of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const i = part.indexOf('=');
    const name = part.slice(0, i), hash = part.slice(i + 1);
    if (i < 1 || !USERNAME.test(name) || !hash.startsWith('s1.')) throw new Error(`LOOKOUT_USERS has an entry that is not name=s1.<salt>.<hash>: "${part.slice(0, 40)}"`);
    users.set(name, hash);
  }
  return users;
}

// A hash to compare against when the user does not exist, so timing does not reveal who exists.
const DUMMY = 's1.AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export function createAuth({ users, secret, ttlMs = 12 * 3600e3, now = () => Date.now(), maxFailures = 10, windowMs = 15 * 60e3 }) {
  const key = Buffer.from(secret);
  const sign = (payload) => b64(createHmac('sha256', key).update(payload).digest());
  const failures = new Map(); // client -> [timestamps]

  function issue(user) {
    const payload = b64(JSON.stringify({ u: user, exp: now() + ttlMs }));
    return `${payload}.${sign(payload)}`;
  }

  function check(token) {
    const [payload, mac] = String(token || '').split('.');
    if (!payload || !mac) return null;
    const want = Buffer.from(sign(payload)), got = Buffer.from(mac);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    let data;
    try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
    if (!data || typeof data.u !== 'string' || !(data.exp > now()) || !users.has(data.u)) return null;
    return data.u;
  }

  function limited(client) {
    const list = (failures.get(client) || []).filter((t) => t > now() - windowMs);
    failures.set(client, list);
    return list.length >= maxFailures;
  }

  async function login(username, password, client) {
    if (limited(client)) return { ok: false, status: 429, error: 'Too many attempts. Wait 15 minutes and try again.' };
    const stored = users.get(String(username));
    const ok = await verifyPassword(String(password ?? ''), stored || DUMMY) && Boolean(stored);
    if (!ok) {
      failures.get(client).push(now());
      return { ok: false, status: 401, error: 'The user name or password is not right.' };
    }
    failures.delete(client);
    return { ok: true, user: String(username), token: issue(String(username)) };
  }

  return { issue, check, login, ttlMs };
}

export function readCookie(header = '', name) {
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
