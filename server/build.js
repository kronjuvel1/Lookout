// A fingerprint of the dashboard's files, sent with every snapshot. An open dashboard compares it
// with the one it was loaded with: when they differ, the server was upgraded and the page reloads
// itself (or asks to, if someone is typing), instead of running the old code against a new server.
// The version number alone can't tell: it often stays the same between two deployments.

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

/**
 * @param {string} root the public folder
 * @returns {Promise<string>} 12 hex characters
 */
export async function buildId(root) {
  const hash = createHash('sha256');
  const files = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name)).sort();
  for (const f of files) {
    hash.update(relative(root, f)).update('\0').update(await readFile(f)).update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}
