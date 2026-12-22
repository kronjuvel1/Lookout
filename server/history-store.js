// Keeps the engine's history on disk, so the Trends page and reports still have the last
// 24 hours after the Lookout for i server restarts (an upgrade, a reboot, docker compose up).
//
// One JSON line per reading, appended as it is taken: {"p":{...}} for a history point and
// {"r":{...}} for a collection run. Appending a line is cheap and a crash loses at most the
// line being written; a broken last line is skipped on load. Lines older than the history
// window are dropped when the server starts and about once an hour after that, by writing
// the lines still kept to a new file and renaming it over the old one.
//
// Like the incident store, a file is written only when LOOKOUT_HISTORY_FILE points somewhere
// writable (the production container's root filesystem is read-only). Without one, history
// lives in memory and starts empty on every restart, unless Prometheus can fill it back in.
//
// Nothing can fill in the time when the server itself was not running: no readings were taken.
//
// Points carry "v": FORMAT. Points without it were written by earlier versions, and the elapsed
// figures in them (CPU, disk busy, page faults, interactive CPU and response) came from queries that
// reset their statistics before reading, so they read about 0 whatever the system did. They are
// loaded as "no data" rather than shown as a flat 0%. (That also drops the few correct readings
// taken by the version just before this one; there is no way to tell them apart.)
const FORMAT = 2;
const ELAPSED = ['cpu', 'diskBusy', 'diskHigh', 'cpuInt', 'rsp', 'mchFaults', 'userFaults'];

import { readFileSync, writeFileSync, appendFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { HOUR } from '../public/js/time.js';

/**
 * @param {object} o
 * @param {string | null} [o.file]
 * @param {number} [o.keepMs] how far back to keep, the engine's history window
 * @param {() => number} [o.now]
 * @param {import('./log.js').Logger | Console} [o.log]
 */
export function createHistoryStore({ file = null, keepMs = 24 * HOUR, now = () => Date.now(), log = console } = {}) {
  let failed = false, lastCompact = 0;

  /** The lines still inside the window, oldest first. */
  function read() {
    if (!file) return [];
    let text;
    try { text = readFileSync(file, 'utf8'); } catch (e) {
      if (e.code !== 'ENOENT') log.warn?.('history load failed', { file, error: e.message });
      return [];
    }
    const cut = now() - keepMs, kept = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; } // a line cut short by a crash
      const v = row?.p || row?.r;
      if (v && Number.isFinite(v.t) && v.t >= cut) kept.push(row);
    }
    return kept;
  }

  function compact(rows) {
    if (!file) return;
    lastCompact = now();
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
      renameSync(tmp, file);
    } catch (e) { warn('history compact failed', e); }
  }

  function warn(what, e) {
    if (failed) return; // say it once, not on every collection
    failed = true;
    log.warn?.(`${what} (history is kept in memory only)`, { file, error: e.message });
  }

  return {
    /** Read the file, drop what is too old, and return what is left for engine.restore(). */
    load() {
      const rows = read();
      compact(rows);
      const points = rows.filter((r) => r.p).map((r) => (r.v >= FORMAT ? r.p : { ...r.p, ...Object.fromEntries(ELAPSED.filter((k) => k in r.p).map((k) => [k, null])) }));
      const runs = rows.filter((r) => r.r).map((r) => r.r);
      if (file) log.info?.('history loaded', { file, points: points.length, from: points[0] ? new Date(points[0].t).toISOString() : null });
      return { points, runs };
    },
    /** engine onRecord: append one reading. */
    add(kind, row) {
      if (!file) return;
      try {
        appendFileSync(file, `${JSON.stringify(kind === 'point' ? { p: row, v: FORMAT } : { r: row })}\n`);
        failed = false;
      } catch (e) { warn('history save failed', e); return; }
      if (now() - lastCompact > HOUR) compact(read());
    },
  };
}
