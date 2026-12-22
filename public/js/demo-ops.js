// Demo data for the IBM i-specific modules — system history, HA/MIMIX and backup.
//
// These are shapes an operator would recognise from QHST, PTF_INFO, a MIMIX status display and
// a BRMS log. The data is generated deterministically from each partition's id, so a system
// looks the same across reloads but different from its neighbours. On a real server these come
// from the IBM i (and, for HA and backup, from MIMIX and BRMS); see the views' live state and
// the README for what each needs.

import { MIN, HOUR, DAY } from './time.js';

// Small seeded PRNG so each partition's history is stable and distinct.
export function rng(seed) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const intp = (r, a, b) => Math.floor(a + r() * (b - a));

// ---------- system history & maintenance ----------
export function systemHistory(sys) {
  const r = rng(`${sys.id}:hist`);
  const now = Date.now();
  const uptimeDays = intp(r, 21, 180);
  const lastIpl = now - uptimeDays * DAY - intp(r, 0, 6) * HOUR;
  const tr = 2 + Math.floor(r() * 4); // Technology Refresh level
  const os = {
    release: sys.release, version: `${sys.release} TR${tr}`,
    lastIpl, iplType: r() > 0.9 ? 'Abnormal' : 'Normal', uptimeDays,
    cumLevel: `C${String(intp(r, 23100, 23320))}`,
  };
  const groups = [
    ['SF99705', 'Cumulative PTF Package'], ['SF99704', 'Group HIPER'], ['SF99668', 'Technology Refresh'],
    ['SF99667', 'Db2 for i'], ['SF99662', 'Java SE'], ['SF99716', 'HTTP Server'],
    ['SF99663', 'Backup Recovery (BRMS)'], ['SF99713', 'TCP/IP'], ['SF99722', 'Security'],
  ];
  const ptfGroups = groups.map(([id, title]) => {
    const current = r() > 0.25;
    return { id, title, level: intp(r, 8, 24000), status: current ? 'Installed' : 'Superseded', behind: current ? 0 : intp(r, 1, 4), updated: now - intp(r, 3, 120) * DAY };
  });

  // A maintenance timeline over the last ~45 days.
  const events = [];
  events.push({ t: lastIpl, type: 'IPL', cat: os.iplType === 'Abnormal' ? 'warn' : 'ok', title: `${os.iplType} IPL`, detail: `System started on ${sys.release}, cumulative ${os.cumLevel}.` });
  const kinds = [
    ['SBS_START', 'ok', (rr) => [`Subsystem ${pick(rr, ['QBATCH', 'QINTER', 'ORDERS', 'QSERVER', 'QHTTPSVR'])} started`, 'Started by the autostart job entry.']],
    ['SBS_END', 'info', (rr) => [`Subsystem ${pick(rr, ['ORDERS', 'QBATCH', 'QHTTPSVR'])} ended`, 'Ended *CNTRLD by the night-shift operator.']],
    ['PTF_APPLY', 'ok', (rr) => [`PTF group ${pick(rr, ['SF99705', 'SF99667', 'SF99716'])} applied`, `Applied at level ${intp(rr, 20000, 23400)}, delayed to next IPL.`]],
    ['SAVE', 'ok', () => ['SAVLIB *ALLUSR completed', 'Nightly save to BRMS control group ran clean.']],
    ['SYSVAL', 'info', (rr) => [`System value ${pick(rr, ['QMAXSIGN', 'QPWDEXPITV', 'QACTJOB'])} changed`, 'Changed under change ticket, reviewed in audit journal.']],
    ['RESTART', 'warn', () => ['TCP/IP server restarted', '*HTTP restarted after a configuration change.']],
  ];
  let t = now - intp(r, 1, 8) * HOUR;
  for (let i = 0; i < 22; i += 1) {
    const [type, cat, make] = pick(r, kinds);
    const [title, detail] = make(r);
    events.push({ t, type, cat, title, detail });
    t -= intp(r, 6, 54) * HOUR;
    if (t < lastIpl) break;
  }
  events.sort((a, b) => b.t - a.t);
  return { os, ptfGroups, events };
}

// ---------- HA / MIMIX replication ----------
export function haStatus(sys) {
  // DEV and TEST partitions aren't replicated in this demo fleet.
  if (sys.env === 'DEV' || sys.env === 'TEST') return { enabled: false, reason: `${sys.env} partitions aren't under HA replication.` };
  const r = rng(`${sys.id}:ha`);
  const isDr = sys.env === 'DR';
  const partner = isDr ? 'PROD01' : 'DR01';
  const names = [['APPDTA', 'Database'], ['APPOBJ', 'Object'], ['IFSDTA', 'IFS'], ['SYSOBJ', 'Object']];
  let behind = false, held = false;
  const groups = names.map(([name, type]) => {
    const roll = r();
    const status = roll > 0.88 ? 'Held' : 'Active';
    const lagSec = status === 'Held' ? intp(r, 400, 1800) : intp(r, 0, 45);
    const backlog = status === 'Held' ? intp(r, 1200, 9000) : intp(r, 0, 60);
    if (status === 'Held') held = true;
    if (lagSec > 30) behind = true;
    return { name: `${name}${isDr ? '_DR' : ''}`, type, source: isDr ? partner : sys.id, target: isDr ? sys.id : partner, status, lagSec, backlog, lastUpdate: Date.now() - (status === 'Held' ? lagSec * 1000 : intp(r, 1, 20) * 1000) };
  });
  const health = held ? 'Attention' : behind ? 'Behind' : 'Healthy';
  return {
    enabled: true, product: 'MIMIX', role: isDr ? 'Target (DR)' : 'Source (Production)', partner,
    health, switchable: health === 'Healthy', groups,
    lastSwitchTest: Date.now() - intp(r, 20, 95) * DAY,
  };
}

// ---------- backup (BRMS-style) ----------
export function backupStatus(sys) {
  const r = rng(`${sys.id}:bkp`);
  const now = Date.now();
  const history = [];
  for (let d = 1; d <= 14; d += 1) {
    const day = new Date(now - d * DAY);
    const weekly = day.getDay() === 0; // Sunday full save
    const failed = r() > 0.92;
    const longRun = r() > 0.85;
    history.push({
      t: now - d * DAY - intp(r, 0, 2) * HOUR,
      type: weekly ? 'Full (*ALLUSR + *IBM)' : 'Incremental (changed objects)',
      status: failed ? 'Failed' : 'Completed',
      durationMin: (weekly ? intp(r, 90, 160) : intp(r, 18, 45)) * (longRun ? 2 : 1),
      sizeGB: weekly ? intp(r, 420, 900) : intp(r, 8, 60),
      control: weekly ? 'FULLSAVE' : 'DAILYSAVE',
    });
  }
  history.sort((a, b) => b.t - a.t);
  const last = history[0];
  const missed = r() > 0.8;
  const coverage = [
    { name: 'User libraries (*ALLUSR)', lastSaved: last.t, status: 'Covered' },
    { name: 'IFS — /home, /www', lastSaved: now - intp(r, 1, 2) * DAY, status: 'Covered' },
    { name: 'Security data (*SECDTA)', lastSaved: now - intp(r, 1, 7) * DAY, status: 'Covered' },
    { name: 'Spooled files', lastSaved: now - intp(r, 2, 20) * DAY, status: r() > 0.6 ? 'Covered' : 'Not in any control group' },
  ];
  const nextFull = new Date(now); nextFull.setHours(22, 0, 0, 0);
  while (nextFull.getDay() !== 0) nextFull.setTime(nextFull.getTime() + DAY);
  return {
    product: 'BRMS', last, history, missed,
    coverage,
    schedule: [
      { name: 'DAILYSAVE', when: 'Nightly 22:00', type: 'Incremental' },
      { name: 'FULLSAVE', when: `Sundays 22:00 (next ${nextFull.toLocaleDateString([], { month: 'short', day: 'numeric' })})`, type: 'Full' },
    ],
  };
}

// ---------- access & audit (demo) ----------
export function demoUsers() {
  return [
    { name: 'rsantos', role: 'admin', note: 'You' },
    { name: 'opsteam', role: 'admin', note: 'Night-shift operations' },
    { name: 'dba_mike', role: 'viewer', note: 'Database team, read-only' },
    { name: 'auditor', role: 'viewer', note: 'Compliance, read-only' },
  ];
}

export function demoAudit() {
  const now = Date.now();
  const admins = ['rsantos', 'opsteam'], viewers = ['dba_mike', 'auditor'];
  const r = rng('audit');
  // Actions only an administrator can take, and ones anyone signed in can.
  const adminKinds = [
    ['incidents.update', 'Acknowledged an alert', 'ok'], ['incidents.update', 'Resolved an incident', 'ok'],
    ['incidents.update', 'Silenced an alert for 4h', 'info'], ['report.export', 'Exported a 7-day report', 'ok'],
  ];
  const anyKinds = [
    ['auth.login', 'Signed in', 'ok'], ['auth.logout', 'Signed out', 'info'],
    ['system.switch', 'Viewed partition UAT01', 'info'], ['report.export', 'Exported a 7-day report', 'ok'],
  ];
  const out = [];
  let t = now - intp(r, 1, 20) * MIN;
  for (let i = 0; i < 30; i += 1) {
    if (r() > 0.9) { out.push({ t, user: pick(r, ['unknown', 'svc_batch']), role: null, client: `10.0.${intp(r, 1, 40)}.${intp(r, 2, 254)}`, action: 'auth.login_failed', detail: 'Failed sign-in (status 401)', cat: 'warn' }); }
    else {
      const admin = r() > 0.4;
      const user = admin ? pick(r, admins) : pick(r, viewers);
      const [action, detail, cat] = pick(r, admin ? adminKinds : anyKinds);
      out.push({ t, user, role: admin ? 'admin' : 'viewer', client: `10.0.${intp(r, 1, 40)}.${intp(r, 2, 254)}`, action, detail, cat });
    }
    t -= intp(r, 4, 180) * MIN;
  }
  return out;
}
