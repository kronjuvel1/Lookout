// A small security audit log: who signed in, who changed what, when, from where.
//
// Like the incident store, it keeps a capped ring in memory and, when LOOKOUT_AUDIT_FILE points
// at a writable path, persists there too (the production container is read-only, so a file is
// only written when one is configured). It never holds credentials — only the fact of an action.

import { readFileSync, writeFileSync } from 'node:fs';

const CAP = 1000;

/** @param {{ file?: string | null, log?: import('./log.js').Logger }} [o] */
export function createAuditLog({ file = null, log = console } = {}) {
  let entries = [];
  if (file) {
    try { const parsed = JSON.parse(readFileSync(file, 'utf8')); if (Array.isArray(parsed)) entries = parsed.slice(-CAP); }
    catch (e) { if (e.code !== 'ENOENT') log.warn?.('audit load failed', { file, error: e.message }); }
  }
  const persist = () => {
    if (!file) return;
    try { writeFileSync(file, JSON.stringify(entries)); }
    catch (e) { log.warn?.('audit save failed (kept in memory)', { file, error: e.message }); }
  };

  return {
    record({ user = null, role = null, client = null, action, detail = '' }) {
      if (!action) return;
      entries.push({ t: Date.now(), user, role, client, action: String(action).slice(0, 48), detail: String(detail).slice(0, 200) });
      if (entries.length > CAP) entries = entries.slice(-CAP);
      persist();
    },
    list(limit = 200) { return entries.slice(-limit).reverse(); },
  };
}
