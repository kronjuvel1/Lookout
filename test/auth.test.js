import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, parseUsers, createAuth, readCookie } from '../server/auth.js';

test('passwords hash and verify, and wrong ones fail', async () => {
  const h = await hashPassword('correct horse battery');
  assert.match(h, /^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(await verifyPassword('correct horse battery', h), true);
  assert.equal(await verifyPassword('Correct horse battery', h), false);
  assert.equal(await verifyPassword('x', 'not-a-hash'), false);
});

test('LOOKOUT_USERS parses and rejects bad entries', async () => {
  const a = await hashPassword('aaaaaaaaaa'), b = await hashPassword('bbbbbbbbbb');
  const users = parseUsers(`roberto=${a}, boss=${b}`);
  assert.deepEqual([...users.keys()], ['roberto', 'boss']);
  assert.throws(() => parseUsers('roberto:plaintext'));
  assert.throws(() => parseUsers('bad name=s1.x.y'));
});

test('sessions are signed, expire and end when the user is removed', async () => {
  let t = 1_000_000;
  const users = parseUsers(`roberto=${await hashPassword('secret-pass-1')}`);
  const auth = createAuth({ users, secret: 'x'.repeat(32), ttlMs: 60e3, now: () => t });
  const r = await auth.login('roberto', 'secret-pass-1', '10.0.0.5');
  assert.equal(r.ok, true);
  assert.equal(auth.check(r.token), 'roberto');
  const [payload, mac] = r.token.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'roberto', exp: t + 9e9 })).toString('base64url');
  assert.equal(auth.check(`${forged}.${mac}`), null);
  assert.equal(auth.check(`${payload}.AAAA`), null);
  t += 61e3;
  assert.equal(auth.check(r.token), null);
  const other = createAuth({ users: new Map(), secret: 'x'.repeat(32), now: () => t });
  assert.equal(other.check(auth.issue('roberto')), null);
});

test('repeated failures are rate limited per client', async () => {
  const users = parseUsers(`roberto=${await hashPassword('secret-pass-1')}`);
  const auth = createAuth({ users, secret: 'x'.repeat(32), maxFailures: 3 });
  for (let i = 0; i < 3; i++) assert.equal((await auth.login('roberto', 'nope', '10.0.0.9')).status, 401);
  assert.equal((await auth.login('roberto', 'secret-pass-1', '10.0.0.9')).status, 429);
  assert.equal((await auth.login('roberto', 'secret-pass-1', '10.0.0.10')).ok, true);
  assert.equal((await auth.login('nobody', 'x', '10.0.0.10')).status, 401);
});

test('cookies are read by name', () => {
  assert.equal(readCookie('a=1; lookout_session=abc.def; b=2', 'lookout_session'), 'abc.def');
  assert.equal(readCookie('', 'lookout_session'), null);
});
