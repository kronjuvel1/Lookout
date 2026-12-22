// Server-side persistence for incident state (acknowledgements, assignees, notes,
// resolutions, silences), a capped archive of past incidents, and the alert history.
//
// This store only ever holds Lookout for i's own workflow data. It never connects to, or issues
// anything against, the IBM i — acknowledging an alert here is a note in a file, nothing more.
//
// The overlay and archive: the client does all the merge and action logic and saves the whole
// blob; the server keeps it so every signed-in user sees the same incident state.
//
// The alert history ("episodes") is the server's own: after every collection it compares the
// alerts firing now with the ones firing before (observe) and records each one that ended, with
// when it started and stopped. Nobody has to open the dashboard or click anything for an alert to
// be remembered, and a client's save never overwrites it. Reports and the Incidents and Alerts
// pages read it. Alerts still firing are kept too ("open"), so a restart doesn't lose their start.
//
// Persistence is best-effort: the production container runs with a read-only root filesystem, so a
// file is written only when LOOKOUT_INCIDENTS_FILE points somewhere writable (a mounted volume).
// Otherwise the state lives in memory for the life of the process, which is still shared across users.

import { readFileSync, writeFileSync } from 'node:fs';
import { titleOf } from '../public/js/rules.js';

const ARCHIVE_CAP = 500;
const EPISODE_CAP = 2000;
const EPISODE_KEEP_MS = 400 * 24 * 3600e3; // a year and a bit, for a yearly review
const empty = () => ({ overlay: {}, archive: [] });
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function sanitize(input) {
  const out = empty();
  if (isObj(input?.overlay)) {
    for (const [k, v] of Object.entries(input.overlay)) {
      if (isObj(v)) out.overlay[String(k).slice(0, 256)] = v;
    }
  }
  if (Array.isArray(input?.archive)) out.archive = input.archive.filter(isObj).slice(0, ARCHIVE_CAP);
  return out;
}

// What an episode keeps of an alert: enough to show it and count it later.
const core = (a) => ({
  alertKey: String(a.key), name: String(a.name || ''), severity: String(a.severity || 'warning'),
  summary: String(a.summary || '').slice(0, 1000), labels: isObj(a.labels) ? a.labels : {},
  startsAt: Number(a.startsAt || a.since) || null,
});

/** @param {{ file?: string | null, log?: import('./log.js').Logger, now?: () => number }} [o] */
export function createIncidentStore({ file = null, log = console, now = () => Date.now() } = {}) {
  let state = empty();
  let episodes = [];  // ended alerts, newest first
  let open = {};      // alerts firing at the last observe, by key
  if (file) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      state = sanitize(saved);
      if (Array.isArray(saved.episodes)) episodes = saved.episodes.filter(isObj).slice(0, EPISODE_CAP);
      if (isObj(saved.open)) open = saved.open;
      log.info?.('incidents loaded', { file, episodes: episodes.length });
    } catch (e) { if (e.code !== 'ENOENT') log.warn?.('incidents load failed', { file, error: e.message }); }
  }

  function save() {
    if (!file) return;
    try { writeFileSync(file, JSON.stringify({ ...state, episodes, open })); }
    catch (e) { log.warn?.('incidents save failed (kept in memory)', { file, error: e.message }); }
  }

  return {
    /** What the dashboard reads: the shared incident state and the alert history. */
    get: () => ({ ...state, episodes }),
    /** A dashboard's save: the overlay and archive only. The alert history is the server's. */
    set(next) {
      state = sanitize(next);
      save();
      return { ...state, episodes };
    },
    /**
     * Record what is firing now. Alerts that were firing before and are not now have ended: each
     * becomes an episode. New ones are noted as open. Call it only with a complete list (not when
     * Alertmanager could not be read), or every alert would look ended.
     * @param {any[]} firing alerts with key, name, severity, summary, labels, startsAt or since
     * @returns {any[]} the episodes that ended now
     */
    observe(firing, t = now()) {
      const seen = new Set();
      let changed = false;
      for (const a of firing || []) {
        if (a?.key == null) continue;
        const k = String(a.key);
        seen.add(k);
        const c = core(a);
        if (!open[k]) { open[k] = { ...c, startsAt: c.startsAt ?? t }; changed = true; }
        else if (open[k].summary !== c.summary) { open[k].summary = c.summary; changed = true; } // keep the latest wording
      }
      const ended = [];
      for (const [k, a] of Object.entries(open)) {
        if (seen.has(k)) continue;
        ended.push({ ...a, key: `${k}@${a.startsAt}`, endsAt: t, kind: 'alert' });
        delete open[k];
      }
      if (ended.length) {
        episodes = [...ended, ...episodes].filter((e) => e.endsAt > t - EPISODE_KEEP_MS).slice(0, EPISODE_CAP);
        changed = true;
      }
      if (changed) save();
      return ended;
    },
    /** Ended alerts, newest first. */
    episodes: () => episodes,
    /**
     * Every alert in the history, ended or still firing, as the summary report counts them
     * (incidentsFromStore): when it started, ended and was acknowledged, from the shared overlay.
     */
    records() {
      const ackAt = (...keys) => keys.map((k) => state.overlay[k]?.ack?.at).find(Number.isFinite) ?? null;
      const rec = (a, key, endsAt) => ({
        key, system: a.labels?.system || null, severity: a.severity, title: titleOf(a.name),
        createdAt: a.startsAt, resolvedAt: endsAt, ackedAt: ackAt(key, a.alertKey),
      });
      return [
        ...Object.entries(open).map(([k, a]) => rec(a, k, null)),
        ...episodes.map((e) => rec(e, e.key, e.endsAt)),
      ];
    },
  };
}
