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

// Pairs each IBMiJobInMSGW alert with the inquiry its job is waiting on, if that inquiry is in the list.
export function groupBlocked(list) {
  const inq = new Map(list.filter((a) => a.name === 'IBMiInquiryWaiting' && a.labels?.job).map((a) => [a.labels.job, a]));
  const out = [];
  for (const a of list) {
    const host = a.name === 'IBMiJobInMSGW' && inq.get(a.labels?.job);
    if (host) continue;
    if (a.name === 'IBMiInquiryWaiting') {
      const m = list.find((x) => x.name === 'IBMiJobInMSGW' && x.labels?.job === a.labels?.job);
      out.push(m ? { ...a, _blocks: m } : a);
    } else out.push(a);
  }
  return out;
}
