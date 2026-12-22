// Who may sign in, and what they may do. Builds on auth.js (hashes, cookies, rate limit).
import { randomBytes } from 'node:crypto';
import { createAuth, parseUsers } from './auth.js';

export class AccessError extends Error {
  constructor(message, hint) { super(message); this.hint = hint; }
}

/**
 * Set up sign-in from the settings. With no users, sign-in is off (auth is null) and everyone is an admin.
 * Throws AccessError when the settings cannot work, so the server can refuse to start.
 */
export function createAccess({ users: spec, admins: adminList = [], sessionSecret, sessionHours = 12, authRequired = false }, log) {
  let users;
  try { users = parseUsers(spec || ''); } catch (e) { throw new AccessError(`could not read LOOKOUT_USERS: ${e.message}`); }
  let auth = null;
  if (users.size) {
    let secret = sessionSecret;
    if (!secret || secret.length < 32) {
      secret = randomBytes(32).toString('hex');
      log.warn('SESSION_SECRET is not set (or shorter than 32 characters); everyone is signed out when Lookout for i restarts');
    }
    auth = createAuth({ users, secret, ttlMs: sessionHours * 3600e3 });
  }
  if (!auth && authRequired) throw new AccessError('AUTH_REQUIRED is set but LOOKOUT_USERS is empty', 'Create a user with npm run add-user -- <name>');
  const admins = new Set(adminList);
  // With no admin list every signed-in user is an admin (nothing changes for existing setups);
  // once LOOKOUT_ADMINS is set, everyone else is a read-only viewer.
  /** @param {string | null} u */
  const roleOf = (u) => (!u ? null : (!admins.size || admins.has(u)) ? 'admin' : 'viewer');
  /** True when this user may change things. Everyone may when sign-in is off. */
  const canChange = (u) => !auth || roleOf(u) === 'admin';
  return { auth, users, roleOf, canChange };
}
