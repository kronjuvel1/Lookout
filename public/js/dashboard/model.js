// What the dashboard concludes from a snapshot, with no DOM: the overall state, a partition's health,
// and how alerts are grouped. Unit-tested in test/dashboard.test.js.
import { clock } from '../util.js';

export function overall(d) {
  const f = d.alerts.firing;
  const crit = f.filter((a) => a.severity === 'critical'), warn = f.filter((a) => a.severity !== 'critical');
  if (d.stale) return { state: 'critical', title: `Lookout for i can’t reach ${d.system.name}`, text: `Showing the last good data from ${clock(d.timestamp)}. ${d.health.lastError?.message || ''}` };
  if (!f.length) return { state: 'ok', title: `${d.system.name} is healthy`, text: 'No alerts are firing. Lookout for i checks every rule on each collection.' };
  const parts = [];
  if (crit.length) parts.push(`${crit.length} critical ${crit.length === 1 ? 'alert' : 'alerts'}`);
  if (warn.length) parts.push(`${warn.length} ${warn.length === 1 ? 'warning' : 'warnings'}`);
  const first = crit[0] || warn[0];
  return { state: crit.length ? 'critical' : 'warning', title: `${parts.join(' and ')} on ${d.system.name}`, text: first.summary };
}

// Health of one fleet member, from its snapshot.
export function systemHealth(sys) {
  const s = sys.snapshot;
  if (!s) return { state: 'pending', connected: false };
  if (s.stale) return { state: 'critical', connected: false };
  const o = overall(s);
  return { state: o.state, connected: true };
}

// How many times a message alert saw its message: its value, or the count in its text (from Alertmanager).
const timesSent = (a) => a.value ?? Number(/Sent (\d+) times/.exec(a.summary || '')?.[1] || 1);

// One row per problem. An inquiry also sets off "job in MSGW" for the job that waits on it, and "severe
// operator message" for its own text; both fold into the inquiry, which keeps them in _also (and the job
// in _blocks). A severe message sent more often than it is waiting for a reply stays its own row.
export function groupBlocked(list) {
  const inquiries = list.filter((a) => a.name === 'IBMiInquiryWaiting');
  const hostOf = (a) => {
    if (a.name === 'IBMiJobInMSGW') return a.labels?.job && inquiries.find((i) => i.labels?.job === a.labels.job);
    if (a.name !== 'IBMiSevereMessage' || !a.labels?.msgid) return null;
    const same = inquiries.filter((i) => i.labels?.msgid === a.labels.msgid);
    return same.length >= timesSent(a) ? same[0] : null;
  };
  const folded = new Map();
  for (const a of list) { const h = hostOf(a); if (h) folded.set(h, [...(folded.get(h) || []), a]); }
  return list.filter((a) => !hostOf(a)).map((a) => {
    const also = folded.get(a);
    if (!also) return a;
    const job = also.find((x) => x.name === 'IBMiJobInMSGW');
    return { ...a, _also: also, ...(job ? { _blocks: job } : {}) };
  });
}
