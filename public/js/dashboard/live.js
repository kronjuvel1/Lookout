// The live stream (GET /api/live, server-sent events) for a dashboard served by a Lookout server.
// - "collected": the server finished a collection, so the page fetches it now instead of polling.
// - "reading": a fast reading (CPU, jobs, system ASP, temporary storage) about every second, laid
//   over the last full snapshot until the next one arrives.
// The stream is open only while "Live" is chosen, updates are not paused and the tab is visible:
// the server's fast lane runs only while some dashboard has it open.
import { MIN } from '../time.js';
import { S } from './state.js';

let es = null;
/** Fast CPU readings of the last 10 minutes, for the Overview's trace. */
let cpu = [];
let lastStatus = null, lastAt = 0;

/** @param {{ onCollected: () => void, onReading: () => void }} h */
export function syncStream(h) {
  const want = S.provider?.kind === 'live' && S.interval === 0 && !S.paused && document.visibilityState === 'visible' && S.data?.integrations?.live !== undefined;
  if (want && !es) open(h);
  else if (!want && es) close();
}

function open(h) {
  es = new EventSource('api/live');
  const parse = (e) => { try { return JSON.parse(e.data); } catch { return null; } };
  es.addEventListener('hello', (e) => { S.streamUp = true; S.lane = parse(e)?.lane ?? S.lane; h.onCollected(); });
  es.addEventListener('collected', () => h.onCollected());
  es.addEventListener('lane', (e) => { S.lane = parse(e) ?? S.lane; });
  es.addEventListener('reading', (e) => {
    const r = parse(e);
    if (!r) return;
    S.lane = r.lane ?? S.lane;
    lastStatus = r.status; lastAt = r.t;
    if (r.status.cpuPct != null) {
      cpu.push({ t: r.t, v: r.status.cpuPct });
      while (cpu.length && cpu[0].t < r.t - 10 * MIN) cpu.shift();
    }
    if (S.data && !S.error) { overlay(S.data); h.onReading(); }
  });
  // EventSource reconnects by itself (the server asks for 5 s). Until then the page polls.
  es.onerror = () => { S.streamUp = false; };
}

function close() {
  es?.close(); es = null; S.streamUp = false;
  // A gap in fast readings would draw as a straight line in the trace, so start again next time.
  cpu = []; lastStatus = null;
}

/**
 * Lay the newest fast reading over a snapshot, when it is newer than the snapshot. Called on every
 * snapshot fetch and on every reading, so a slower full snapshot never moves the figures back.
 * @param {any} d
 */
export function overlay(d) {
  if (!d || d.stale || !lastStatus || lastAt <= d.timestamp) return d;
  const st = { ...lastStatus };
  if (st.cpuPct == null) { delete st.cpuPct; delete st.cpuSpanSec; } // no CPU reading yet: keep the collection's
  Object.assign(d.status, st);
  d.liveAt = lastAt;
  if (cpu.length) d.cpuHistory = [...(d.cpuHistory || []).filter((p) => p.t < cpu[0].t), ...cpu];
  return d;
}

export const streaming = () => Boolean(es) && S.streamUp;
