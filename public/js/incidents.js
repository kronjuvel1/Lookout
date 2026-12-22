// Incident management, kept entirely separate from the IBM i connection.
//
// Lookout for i's rule engine decides when a condition is *firing*; this layer tracks what a
// person does about it — acknowledge, assign, add notes, resolve, or silence for a
// maintenance window. None of it ever runs a command against the IBM i: acknowledging an
// alert only writes to Lookout for i's own store.
//
// The firing/resolved facts come from each snapshot. The human state (the "overlay") and a
// capped archive of past incidents are what we persist, so history survives a reload even
// though the engine only keeps a rolling day. Two backends persist that state: the browser's
// localStorage on the static demo, and the Lookout for i server's API in a real deployment.
import { titleOf } from './rules.js';

const ARCHIVE_CAP = 300;
const now = () => Date.now();

export const incidentTitle = titleOf;

// Informational operator messages become informational incidents, so the history shows all
// three severities the way an operator would see them on QSYSOPR. Messages with the same ID are one
// incident: the IBM i repeats some every hour (CPF9E7C, CPF9E7F), and one incident per repeat
// buried everything else. It spans the first to the latest copy and says how many there are.
const msgKey = (id) => `msgs:${id}`;
function infoFromMessages(list) {
  const first = list.reduce((a, m) => (m.time < a.time ? m : a)), last = list.reduce((a, m) => (m.time > a.time ? m : a));
  const n = list.length;
  return {
    key: msgKey(last.id), name: last.id, title: `${last.id} message`, severity: 'informational',
    summary: n > 1 ? `${last.text} Sent ${n} times.` : last.text,
    labels: { msgid: last.id, from: last.fromUser || '' }, count: n,
    // Sorted by the latest copy, so a message that keeps coming back stays near the top.
    firstSeen: first.time, startedFiring: last.time, endsAt: last.time, live: false, kind: 'message',
  };
}

/** localStorage persistence for the static demo. One blob per browser. */
function localBackend(storageKey = 'lookout:incidents') {
  const read = () => { try { return JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { return {}; } };
  const write = (s) => { try { localStorage.setItem(storageKey, JSON.stringify(s)); } catch { /* private mode */ } };
  return {
    async load() { const s = read(); return { overlay: s.overlay || {}, archive: s.archive || [] }; },
    async save(state) { write(state); },
  };
}

/** Server persistence: the overlay and archive live in a file behind the Lookout for i API. */
function apiBackend(get, post) {
  return {
    // episodes: the alert history the server keeps by itself (server/incidents.js), read-only here.
    async load() { const r = await get('api/incidents').catch(() => null); return { overlay: r?.overlay || {}, archive: r?.archive || [], episodes: r?.episodes || [] }; },
    async save(state) {
      const r = await post('api/incidents', state);
      if (!r.ok) throw new Error(r.status === 403 ? 'Read-only access: incident changes need an administrator.' : `The server did not save it (HTTP ${r.status}).`);
    },
    shared: true,
  };
}

/** @param {{ backend?: 'local' | 'api', get?: () => Promise<any>, post?: (state: any) => Promise<any>, storageKey?: string, actor?: () => string }} [o] */
export function createIncidentStore({ backend = 'local', get, post, storageKey, actor = () => 'operator' } = {}) {
  const io = backend === 'api' ? apiBackend(get, post) : localBackend(storageKey);
  let overlay = {};       // key -> { ack, assignee, notes[], resolution, silencedUntil }
  let archive = [];       // resolved incidents we've seen, newest first
  let episodes = [];      // alerts that ended, as the server recorded them (never saved from here)
  let loaded = false, loadedAt = 0;

  const meta = (key) => (overlay[key] ||= { notes: [] });
  const persist = () => io.save({ overlay, archive });

  // On a server the state is shared, so it is read again every half minute (to see what others
  // did) and always just before a change (so a change is made to the latest state, not to an old
  // copy that would overwrite someone else's work).
  async function load(force = false) {
    if (loaded && !(io.shared && (force || now() - loadedAt > 30e3))) return;
    const s = await io.load();
    overlay = s.overlay || {}; archive = s.archive || []; episodes = s.episodes || []; loaded = true; loadedAt = now();
  }

  // Fold the overlay onto one alert to produce a full incident record.
  function hydrate(base) {
    // An alert that ended is recorded under its own key plus when it started; notes made while it
    // fired were kept under the alert's key.
    const m = overlay[base.key] || (base.alertKey && overlay[base.alertKey]) || {};
    const silenced = m.silencedUntil && m.silencedUntil > now();
    let status = 'firing';
    if (m.resolution || !base.live) status = 'resolved';
    else if (m.ack) status = 'acknowledged';
    return {
      ...base,
      status,
      acknowledged: Boolean(m.ack),
      ack: m.ack || null,
      assignee: m.assignee || null,
      notes: m.notes || [],
      resolution: m.resolution || null,
      silencedUntil: silenced ? m.silencedUntil : null,
      silenced,
    };
  }

  // Push a resolved incident into the archive (deduped by key, newest wins).
  function archiveIncident(inc) {
    const core = {
      key: inc.key, name: inc.name, title: inc.title, severity: inc.severity, summary: inc.summary,
      labels: inc.labels, firstSeen: inc.firstSeen, startedFiring: inc.startedFiring, endsAt: inc.endsAt || now(),
      kind: inc.kind || 'alert', ...(inc.count ? { count: inc.count } : {}), ...(inc.alertKey ? { alertKey: inc.alertKey } : {}),
    };
    archive = [core, ...archive.filter((a) => a.key !== inc.key)].slice(0, ARCHIVE_CAP);
  }

  /** Merge the current snapshot's alerts and messages into incident records. */
  function sync(snapshot) {
    const alerts = snapshot?.alerts || { firing: [], resolved: [] };
    const base = (a, live) => ({
      key: a.key, name: a.name, title: incidentTitle(a.name), severity: a.severity,
      summary: a.summary, labels: a.labels || {}, forMs: a.forMs, expr: a.expr,
      firstSeen: a.since, startedFiring: a.startsAt || null, endsAt: a.endsAt || null, live, kind: 'alert',
      ...(a.alertKey ? { alertKey: a.alertKey } : {}),
    });
    const firing = (alerts.firing || []).map((a) => base(a, true));
    const resolved = (alerts.resolved || []).map((a) => base(a, false));
    const byId = new Map();
    for (const m of snapshot?.messages || []) {
      if (m.needsReply || !(m.type === 'INFORMATIONAL' || m.type === 'COMPLETION')) continue;
      byId.set(m.id, [...(byId.get(m.id) || []), m]);
    }
    const infos = [...byId.values()].map(infoFromMessages);
    // Fold older records of the same message ID (one per copy, as earlier versions kept them, or
    // copies since cleared from QSYSOPR) into the one incident: its first time and its count.
    for (const i of infos) {
      const old = archive.filter((a) => a.kind === 'message' && a.name === i.name && (a.key === i.key || a.key.startsWith('msg:')));
      if (!old.length) continue;
      i.firstSeen = Math.min(i.firstSeen, ...old.map((a) => a.firstSeen ?? Infinity));
      const prev = old.find((a) => a.key === i.key);
      if (prev?.count > i.count) { i.count = prev.count; i.summary = `${i.summary.replace(/ Sent \d+ times\.$/, '')} Sent ${i.count} times.`; }
      archive = archive.filter((a) => !old.includes(a) || a.key === i.key);
    }

    // Anything no longer firing that we have a record of gets archived, so history persists.
    for (const r of [...resolved, ...infos]) archiveIncident({ ...r, title: r.title || incidentTitle(r.name) });

    // Current (firing) incidents, then the archive for everything else — firing wins on key.
    const live = firing.map(hydrate);
    const liveKeys = new Set(live.map((i) => i.key));
    // The server's alert history covers alerts that ended while no dashboard was open.
    const seen = new Set([...liveKeys, ...archive.map((a) => a.key)]);
    const recorded = episodes.filter((e) => !seen.has(e.key)).map((e) => ({
      key: e.key, alertKey: e.alertKey, name: e.name, title: incidentTitle(e.name), severity: e.severity, summary: e.summary,
      labels: e.labels || {}, firstSeen: e.startsAt, startedFiring: e.startsAt, endsAt: e.endsAt, kind: 'alert',
    }));
    const past = [...archive.filter((a) => !liveKeys.has(a.key)), ...recorded].map((a) => hydrate({ ...a, live: false }));
    return [...live, ...past].sort((a, b) => (b.startedFiring || b.firstSeen) - (a.startedFiring || a.firstSeen));
  }

  // ---- actions (each persists; none touches the IBM i) ----
  async function act(fn) { await load(true); fn(); await persist(); }
  const note = (text, by) => ({ text, by: by || actor(), at: now() });

  return {
    load,
    sync,
    counts(incidents) {
      const open = incidents.filter((i) => i.status === 'firing' && !i.silenced).length;
      const crit = incidents.filter((i) => i.status === 'firing' && !i.silenced && i.severity === 'critical').length;
      return { open, crit, acknowledged: incidents.filter((i) => i.status === 'acknowledged').length };
    },
    acknowledge: (key, by) => act(() => { const m = meta(key); m.ack = { by: by || actor(), at: now() }; }),
    unacknowledge: (key) => act(() => { const m = meta(key); delete m.ack; }),
    assign: (key, who, by) => act(() => { const m = meta(key); m.assignee = who || null; if (who) m.notes = [...(m.notes || []), note(`Assigned to ${who}`, by)]; }),
    addNote: (key, text, by) => act(() => { const m = meta(key); m.notes = [...(m.notes || []), note(text, by)]; }),
    resolve: (key, resolution, by) => act(() => {
      const m = meta(key); m.resolution = { by: by || actor(), at: now(), note: resolution || '' };
      if (resolution) m.notes = [...(m.notes || []), note(resolution, by)];
    }),
    reopen: (key) => act(() => { const m = meta(key); delete m.resolution; }),
    silence: (key, untilMs, by) => act(() => { const m = meta(key); m.silencedUntil = untilMs; m.notes = [...(m.notes || []), note(`Silenced until ${new Date(untilMs).toLocaleString()}`, by)]; }),
    unsilence: (key) => act(() => { const m = meta(key); delete m.silencedUntil; }),
    clearArchive: () => act(() => { archive = []; }),
  };
}
