// Server-side persistence for incident state (acknowledgements, assignees, notes,
// resolutions, silences) and a capped archive of past incidents.
//
// This store only ever holds Lookout for i's own workflow data. It never connects to, or issues
// anything against, the IBM i — acknowledging an alert here is a note in a file, nothing more.
//
// The client does all the merge and action logic and saves the whole blob; the server keeps
// it so every signed-in user sees the same incident state. Persistence is best-effort: the
// production container runs with a read-only root filesystem, so a file is written only when
// LOOKOUT_INCIDENTS_FILE points somewhere writable (a mounted volume). Otherwise the state
// lives in memory for the life of the process, which is still shared across users.

import { readFileSync, writeFileSync } from 'node:fs';

const ARCHIVE_CAP = 500;
const empty = () => ({ overlay: {}, archive: [] });

function sanitize(input) {
  const out = empty();
  if (input && typeof input.overlay === 'object' && input.overlay) {
    for (const [k, v] of Object.entries(input.overlay)) {
      if (v && typeof v === 'object') out.overlay[String(k).slice(0, 256)] = v;
    }
  }
  if (Array.isArray(input?.archive)) out.archive = input.archive.filter((a) => a && typeof a === 'object').slice(0, ARCHIVE_CAP);
  return out;
}

/** @param {{ file?: string | null, log?: import('./log.js').Logger }} [o] */
export function createIncidentStore({ file = null, log = console } = {}) {
  let state = empty();
  if (file) {
    try { state = sanitize(JSON.parse(readFileSync(file, 'utf8'))); log.info?.('incidents loaded', { file }); }
    catch (e) { if (e.code !== 'ENOENT') log.warn?.('incidents load failed', { file, error: e.message }); }
  }

  return {
    get: () => state,
    set(next) {
      state = sanitize(next);
      if (file) {
        try { writeFileSync(file, JSON.stringify(state)); }
        catch (e) { log.warn?.('incidents save failed (kept in memory)', { file, error: e.message }); }
      }
      return state;
    },
  };
}
