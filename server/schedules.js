// Scheduled reports: the definitions ("a weekly infrastructure report, PROD only, as PDF") and
// the in-process generator that writes each due report to a directory.
//
// What this does and does not do, honestly: it stores schedules and, on a timer, generates the
// report and writes it to LOOKOUT_REPORT_DIR when that is set (a dry run that only stamps the
// run time otherwise). It does NOT send email — delivery (SMTP, a shared drive, a ticket) is the
// one integration a deployment adds; the recipients field is carried through for that step. Like
// the incident store, a schedule is persisted only when LOOKOUT_SCHEDULES_FILE points somewhere
// writable; otherwise it lives in memory for the life of the process.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const CAP = 50;
const TYPES = new Set(['daily', 'weekly', 'monthly']);
const FORMATS = new Set(['pdf', 'csv', 'json']);
const INTERVAL_MS = { daily: 864e5, weekly: 7 * 864e5, monthly: 30 * 864e5 };
const EXT = { pdf: 'html', csv: 'csv', json: 'json' }; // "pdf" is a print-ready HTML file

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const slug = (s) => clean(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report';

function sanitize(s) {
  if (!s || typeof s !== 'object') return null;
  const type = TYPES.has(s.type) ? s.type : 'weekly';
  const format = FORMATS.has(s.format) ? s.format : 'pdf';
  const recipients = Array.isArray(s.recipients) ? s.recipients.map((r) => clean(r, 120)).filter(Boolean).slice(0, 20) : [];
  return {
    id: clean(s.id, 40) || `sch_${Math.random().toString(36).slice(2, 10)}`,
    name: clean(s.name, 80) || 'Untitled report',
    type, format, recipients,
    env: clean(s.env, 12) || 'all',
    enabled: s.enabled !== false,
    createdBy: clean(s.createdBy, 64) || null,
    createdAt: Number.isFinite(s.createdAt) ? s.createdAt : Date.now(),
    lastRunAt: Number.isFinite(s.lastRunAt) ? s.lastRunAt : null,
    lastRunStatus: clean(s.lastRunStatus, 200) || null,
  };
}

/** @param {{ file?: string | null, log?: import('./log.js').Logger }} [o] */
export function createScheduleStore({ file = null, log = console } = {}) {
  let list = [];
  if (file) {
    try { list = (JSON.parse(readFileSync(file, 'utf8')) || []).map(sanitize).filter(Boolean).slice(0, CAP); log.info?.('schedules loaded', { file, n: list.length }); }
    catch (e) { if (e.code !== 'ENOENT') log.warn?.('schedules load failed', { file, error: e.message }); }
  }
  const persist = () => {
    if (!file) return;
    try { writeFileSync(file, JSON.stringify(list)); }
    catch (e) { log.warn?.('schedules save failed (kept in memory)', { file, error: e.message }); }
  };

  return {
    list: () => list,
    get: (id) => list.find((s) => s.id === id) || null,
    upsert(input) {
      const s = sanitize(input);
      if (!s) throw new RangeError('Bad schedule.');
      const i = list.findIndex((x) => x.id === s.id);
      if (i >= 0) list[i] = { ...list[i], ...s, createdAt: list[i].createdAt, createdBy: list[i].createdBy };
      else { if (list.length >= CAP) throw new RangeError(`At most ${CAP} schedules.`); list.push(s); }
      persist();
      return s;
    },
    remove(id) {
      const before = list.length;
      list = list.filter((s) => s.id !== id);
      if (list.length !== before) persist();
      return list.length !== before;
    },
    markRun(id, status) {
      const s = list.find((x) => x.id === id);
      if (s) { s.lastRunAt = Date.now(); s.lastRunStatus = clean(status, 200); persist(); }
      return s;
    },
  };
}

/** Is a schedule due to run at `now`? Due immediately if it has never run. */
export function isDue(s, now = Date.now()) {
  if (!s.enabled) return false;
  if (!s.lastRunAt) return true;
  return now - s.lastRunAt >= INTERVAL_MS[s.type];
}

/**
 * Run every due schedule once: generate the report and, when dir is set, write it to disk.
 * `generate(schedule)` must return { body, ext } for the schedule's format.
 * Returns the ids it ran, so the caller can log/audit.
 */
/** @param {{ store: any, generate: (s: any) => Promise<any>, dir?: string | null, now?: number, log?: import('./log.js').Logger }} o */
export async function runDue({ store, generate, dir = null, now = Date.now(), log = console }) {
  const ran = [];
  if (dir) { try { mkdirSync(dir, { recursive: true }); } catch { /* best effort */ } }
  for (const s of store.list()) {
    if (!isDue(s, now)) continue;
    try {
      const { body } = await generate(s);
      let detail = 'generated (no output directory set)';
      if (dir) {
        const name = `${slug(s.name)}-${new Date(now).toISOString().slice(0, 10)}.${EXT[s.format]}`;
        writeFileSync(join(dir, name), body);
        detail = `wrote ${name}`;
      }
      store.markRun(s.id, detail);
      ran.push({ id: s.id, detail });
      log.info?.('scheduled report ran', { id: s.id, name: s.name, detail });
    } catch (e) {
      store.markRun(s.id, `failed: ${e.message}`);
      log.warn?.('scheduled report failed', { id: s.id, error: e.message });
    }
  }
  return ran;
}
