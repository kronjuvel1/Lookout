// Demo data source.
// Produces snapshots in exactly the same shape as a live IBM i collection, plus a day of
// back-filled history, so Lookout for i works on static hosting with no IBM i attached.
// The server uses it too when no IBM i is configured.
import { ALERT_LIMITS } from './thresholds.js';
import { MIN, HOUR } from './time.js';

const rand = (min, max) => min + Math.random() * (max - min);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const SYSTEM = {
  name: 'PROD01',
  model: 'Power10 S1014 (9105-41B)',
  release: 'V7R5M0',
  cpus: 4,
  mainStorageGB: 256,
};

// Each template expands into one or more active jobs.
// weight = relative share of CPU; status = list of statuses the job moves between.
const JOB_TEMPLATES = [
  { name: 'QZDASOINIT', user: 'QUSER', sbs: 'QUSRWRK', type: 'PJ', fn: 'PGM-QZDASOINIT', count: 12, weight: [0, 3], status: ['TIMW', 'RUN', 'TIMW', 'TIMW'] },
  { name: 'QZRCSRVS', user: 'QUSER', sbs: 'QUSRWRK', type: 'PJ', fn: 'PGM-QZRCSRVS', count: 3, weight: [0, 0.6], status: ['TIMW'] },
  { name: 'QSQSRVR', user: 'QUSER', sbs: 'QSYSWRK', type: 'PJ', fn: 'PGM-QSQSRVR', count: 3, weight: [0, 1], status: ['TIMW', 'RUN'] },
  { name: 'QPADEV0007', user: 'MSANTOS', sbs: 'QINTER', type: 'INT', fn: 'PGM-ORD100', count: 1, weight: [0, 2], status: ['DSPW', 'DSPW', 'RUN'] },
  { name: 'QPADEV0012', user: 'JREYES', sbs: 'QINTER', type: 'INT', fn: 'CMD-WRKACTJOB', count: 1, weight: [0, 1.5], status: ['DSPW', 'RUN'] },
  { name: 'QPADEV0015', user: 'ALIM', sbs: 'QINTER', type: 'INT', fn: 'PGM-INV300', count: 1, weight: [0, 1], status: ['DSPW'] },
  { name: 'ORDIMPORT', user: 'BATCHUSR', sbs: 'ORDERS', type: 'BCH', fn: 'PGM-ORDIMP', count: 1, weight: [10, 26], status: ['RUN', 'RUN', 'DEQW'] },
  { name: 'NIGHTLYGL', user: 'FINOPS', sbs: 'QBATCH', type: 'BCH', fn: 'PGM-GLPOST', count: 1, weight: [6, 16], status: ['RUN', 'RUN', 'LCKW'] },
  { name: 'INVSYNC', user: 'BATCHUSR', sbs: 'ORDERS', type: 'BCH', fn: 'PGM-INVSYN', count: 1, weight: [0, 0], status: ['MSGW'] },
  { name: 'EDIRECV', user: 'EDIUSR', sbs: 'ORDERS', type: 'BCH', fn: 'PGM-EDI850', count: 1, weight: [1, 6], status: ['DEQW', 'RUN'] },
  { name: 'ADMIN', user: 'QTMHHTTP', sbs: 'QHTTPSVR', type: 'BCH', fn: 'PGM-QZHBMAIN', count: 2, weight: [0, 1.5], status: ['SIGW', 'TIMW'] },
  { name: 'QTCPIP', user: 'QTCP', sbs: 'QSYSWRK', type: 'BCH', fn: '', count: 1, weight: [0, 0.4], status: ['DEQW'] },
  { name: 'QTSMTPSRVR', user: 'QTCP', sbs: 'QSYSWRK', type: 'BCH', fn: 'PGM-QTMSSRCP', count: 1, weight: [0, 0.2], status: ['SELW'] },
  { name: 'QSPLMAINT', user: 'QSYS', sbs: 'QSYSWRK', type: 'BCH', fn: '', count: 1, weight: [0, 0.2], status: ['DEQW'] },
  { name: 'QPRTJOB', user: 'MSANTOS', sbs: 'QSPL', type: 'WTR', fn: 'PRT01', count: 1, weight: [0, 0.3], status: ['MSGW', 'RUN'] },
  { name: 'QDBSRV01', user: 'QSYS', sbs: '', type: 'SYS', fn: '', count: 1, weight: [0, 2], status: ['EVTW', 'RUN'] },
  { name: 'QSYSARB', user: 'QSYS', sbs: '', type: 'SYS', fn: '', count: 1, weight: [0, 0.3], status: ['EVTW'] },
  { name: 'QBATCH', user: 'QSYS', sbs: 'QBATCH', type: 'SBS', fn: '', count: 1, weight: [0, 0.1], status: ['DEQW'] },
  { name: 'QINTER', user: 'QSYS', sbs: 'QINTER', type: 'SBS', fn: '', count: 1, weight: [0, 0.1], status: ['DEQW'] },
  { name: 'QUSRWRK', user: 'QSYS', sbs: 'QUSRWRK', type: 'SBS', fn: '', count: 1, weight: [0, 0.1], status: ['DEQW'] },
  { name: 'ORDERS', user: 'QSYS', sbs: 'ORDERS', type: 'SBS', fn: '', count: 1, weight: [0, 0.1], status: ['DEQW'] },
];

const SUBSYSTEMS = [
  { name: 'QBATCH', library: 'QSYS', status: 'ACTIVE', max: 4 },
  { name: 'QINTER', library: 'QSYS', status: 'ACTIVE', max: null },
  { name: 'QSPL', library: 'QSYS', status: 'ACTIVE', max: null },
  { name: 'QUSRWRK', library: 'QSYS', status: 'ACTIVE', max: null },
  { name: 'QSYSWRK', library: 'QSYS', status: 'ACTIVE', max: null },
  { name: 'QSERVER', library: 'QSYS', status: 'ACTIVE', max: null },
  { name: 'QHTTPSVR', library: 'QHTTPSVR', status: 'ACTIVE', max: null },
  { name: 'ORDERS', library: 'APPLIB', status: 'ACTIVE', max: 6 },
  { name: 'QCMN', library: 'QSYS', status: 'INACTIVE', max: null },
];

const JOB_QUEUES = [
  { name: 'QBATCH', library: 'QGPL', status: 'RELEASED', subsystem: 'QBATCH' },
  { name: 'QSYSNOMAX', library: 'QSYS', status: 'RELEASED', subsystem: 'QSYSWRK' },
  { name: 'QPGMR', library: 'QGPL', status: 'RELEASED', subsystem: 'QBATCH' },
  { name: 'ORDERSJQ', library: 'APPLIB', status: 'HELD', subsystem: 'ORDERS' },
  { name: 'QSPL', library: 'QSYS', status: 'RELEASED', subsystem: 'QSPL' },
];


// Demo scenarios. Each one adjusts the knobs that drive the dashboard — CPU baseline, how
// full the system ASP is and how fast it moves, and which operator conditions are live — so
// the same code tells a different, self-consistent story. "incident" is the default.
const SCENARIOS = {
  incident: { label: 'Incident', note: 'Inquiry messages and a job in MSGW are waiting on a reply.', cpuBase: 40, aspStart: 80.6, aspDrift: [-0.0004, 0.0006], batchPeak: 91, dayAspRise: 0.68, inquiries: true, msgw: true, queueHeld: true },
  healthy: { label: 'All clear', note: 'Every metric is inside its threshold.', cpuBase: 27, aspStart: 61, aspDrift: [-0.0003, 0.0004], batchPeak: 71, dayAspRise: 0.12, inquiries: false, msgw: false, queueHeld: false },
  batch: { label: 'Heavy batch', note: 'The nightly batch is running long and a job queue is held.', cpuBase: 57, aspStart: 74, aspDrift: [-0.0003, 0.0006], batchPeak: 96, dayAspRise: 0.3, inquiries: false, msgw: false, queueHeld: true },
  capacity: { label: 'Storage', note: 'System ASP is near its threshold and climbing.', cpuBase: 34, aspStart: 89.3, aspDrift: [0.0008, 0.0018], batchPeak: 86, dayAspRise: 1.5, inquiries: false, msgw: false, queueHeld: false },
};
export const DEMO_SCENARIOS = Object.entries(SCENARIOS).map(([key, v]) => ({ key, label: v.label, note: v.note }));

// A demo fleet of IBM i partitions across environments, each on its own scenario and with a
// small baseline shift so same-scenario systems still look distinct. The server, with a real
// IBM i, reports a fleet of one.
export const DEMO_SYSTEMS = [
  { id: 'PROD01', name: 'PROD01', env: 'PROD', release: 'V7R5M0', model: 'Power10 S1014 (9105-41B)', cpus: 4, mainStorageGB: 256, scenario: 'incident' },
  { id: 'PROD02', name: 'PROD02', env: 'PROD', release: 'V7R5M0', model: 'Power10 S1022 (9105-22A)', cpus: 8, mainStorageGB: 512, scenario: 'batch', cpuShift: 4 },
  { id: 'UAT01', name: 'UAT01', env: 'UAT', release: 'V7R4M0', model: 'Power9 S914 (9009-41A)', cpus: 2, mainStorageGB: 128, scenario: 'capacity', aspShift: -1.2 },
  { id: 'DEV01', name: 'DEV01', env: 'DEV', release: 'V7R5M0', model: 'Power9 S914 (9009-41A)', cpus: 2, mainStorageGB: 64, scenario: 'healthy', cpuShift: -6, aspShift: -9 },
  { id: 'DR01', name: 'DR01', env: 'DR', release: 'V7R5M0', model: 'Power10 S1014 (9105-41B)', cpus: 4, mainStorageGB: 256, scenario: 'healthy', cpuShift: -10, aspShift: 6 },
];
export const DEMO_ENVIRONMENTS = ['PROD', 'UAT', 'DEV', 'TEST', 'DR'];

const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const QUERY_SHARE = { system: 0.12, release: 0.03, jobs: 0.42, messages: 0.16, disks: 0.06, pools: 0.02, subsystems: 0.1, jobQueues: 0.09 };

/**
 * @param {string} [scenarioKey]
 * @param {object | null} [system]
 * @returns {{ source: () => Promise<any>, backfill: () => { points?: any[], runs?: any[], alerts?: any[], resolved?: any[] } }}
 */
export function createDemo(scenarioKey = 'incident', system = null) {
  const sc = SCENARIOS[scenarioKey] || SCENARIOS.incident;
  const sys = { ...SYSTEM, ...(system || {}) };
  const cpuBase = clamp(sc.cpuBase + (sys.cpuShift || 0), 8, 80);
  const aspStart = clamp(sc.aspStart + (sys.aspShift || 0), 40, 97);
  let jobNumber = 418200;
  // Job numbers step the same way every load, so a job keeps its number between visits (and in screenshots).
  const nextNumber = () => String(jobNumber += 1 + ((jobNumber * 7) % 23)).padStart(6, '0');

  /** @type {any[]} */
  const jobs = [];
  for (const t of JOB_TEMPLATES) {
    for (let i = 0; i < t.count; i++) {
      jobs.push({
        name: t.name, user: t.user, number: nextNumber(), subsystem: t.sbs, type: t.type,
        function: t.fn, status: pick(t.status), _t: t,
        cpuTimeMs: Math.floor(rand(200, 4_000_000)),
        diskIO: Math.floor(rand(10, 90_000)),
        threads: t.type === 'PJ' ? 1 : Math.floor(rand(1, 6)),
        tempMB: Math.round(rand(1, t.type === 'BCH' ? 900 : 80)),
        // When the job became active. Batch and system jobs have run for a while; interactive
        // and prestart jobs come and go, so they are younger.
        activeSince: Date.now() - (t.type === 'BCH' ? rand(20 * MIN, 5 * HOUR) : t.type === 'SYS' || t.type === 'SBS' ? rand(6 * HOUR, 72 * HOUR) : t.type === 'INT' ? rand(1 * MIN, 90 * MIN) : rand(30 * MIN, 24 * HOUR)),
      });
    }
  }
  const msgwJob = jobs.find((j) => j.name === 'INVSYNC');
  const writerJob = jobs.find((j) => j.name === 'QPRTJOB');
  const sbsJob = (n) => { const j = jobs.find((x) => x.type === 'SBS' && x.name === n); return j ? `${j.number}/${j.user}/${j.name}` : `000000/QSYS/${n}`; };
  const sysJob = (n) => { const j = jobs.find((x) => x.name === n); return j ? `${j.number}/${j.user}/${j.name}` : `000000/QSYS/${n}`; };
  writerJob.status = 'RUN';
  if (!sc.msgw) msgwJob.status = 'DEQW';

  const now = Date.now();
  const messages = [
    { key: 'A1', id: 'CPA5305', type: 'INQUIRY', severity: 99, needsReply: sc.inquiries,
      text: 'Record not added. Member INVTRN is full. (C I)',
      time: now - 23 * MIN, fromUser: msgwJob.user, fromJob: `${msgwJob.number}/${msgwJob.user}/${msgwJob.name}` },
    { key: 'A2', id: 'CPA3394', type: 'INQUIRY', severity: 99, needsReply: sc.inquiries,
      text: 'Load form type *STD device PRT01 writer PRT01. (H I G C)',
      time: now - 7 * MIN, fromUser: 'MSANTOS', fromJob: `${writerJob.number}/${writerJob.user}/${writerJob.name}` },
    { key: 'A3', id: 'CPI0953', type: 'INFORMATIONAL', severity: 80, needsReply: false,
      text: 'ASP storage threshold reached. ASP 1 is 80% full.',
      time: now - 64 * MIN, fromUser: 'QSYS', fromJob: sysJob('QSYSARB') },
    { key: 'A4', id: 'CPF1124', type: 'INFORMATIONAL', severity: 0, needsReply: false,
      text: 'Job ORDIMPORT started in subsystem ORDERS in APPLIB.',
      time: now - 41 * MIN, fromUser: 'QSYS', fromJob: sbsJob('ORDERS') },
    { key: 'A5', id: 'CPF1164', type: 'COMPLETION', severity: 0, needsReply: false,
      text: 'Job PURGEHIST completed normally.',
      time: now - 95 * MIN, fromUser: 'QSYS', fromJob: sbsJob('QBATCH') },
    { key: 'A6', id: 'TCP2617', type: 'INFORMATIONAL', severity: 10, needsReply: false,
      text: 'TCP/IP connection to remote system 10.20.4.18 closed, reason code 2.',
      time: now - 12 * MIN, fromUser: 'QTCP', fromJob: sysJob('QTCPIP') },
  ];

  const disks = Array.from({ length: 8 }, (_, i) => ({
    asp: 1, unit: i + 1, type: i < 6 ? '59E0' : '59E1', resource: `DMP${String(i * 2 + 1).padStart(3, '0')}`,
    capacityGB: i < 6 ? 1920 : 3840, pctUsed: rand(72, 79), busyPct: rand(2, 12),
  }));

  // CPU walks around a slowly moving baseline with occasional bursts.
  let cpu = cpuBase, base = cpuBase, burst = 0;
  const stepCpu = () => {
    base = clamp(base + rand(-1.2, 1.2), cpuBase - 16, cpuBase + 20);
    if (burst <= 0 && Math.random() < 0.03) burst = Math.floor(rand(4, 10));
    const target = burst > 0 ? base + rand(25, 40) : base;
    burst--;
    cpu = clamp(cpu + (target - cpu) * 0.45 + rand(-3, 3), 3, 99);
    return cpu;
  };
  let aspUsed = aspStart;

  function build(t, v) {
    for (const j of jobs) {
      if (j !== msgwJob && Math.random() < 0.15) j.status = pick(j._t.status);
      j._w = j.status === 'RUN' || j._t.weight[1] === 0 ? rand(...j._t.weight) : rand(0, j._t.weight[0] * 0.2 + 0.05);
    }
    // The writer is stopped while its forms message is unanswered (incident scenario only).
    if (sc.msgw) writerJob.status = 'MSGW';
    else if (writerJob.status === 'MSGW') writerJob.status = 'RUN';
    const totalW = jobs.reduce((s, j) => s + j._w, 0) || 1;
    for (const j of jobs) {
      j.cpuPct = +(v * 0.94 * (j._w / totalW)).toFixed(2);
      j.cpuTimeMs += Math.floor(j.cpuPct * 50 * sys.cpus);
      j.diskIO += Math.floor(j.cpuPct * rand(5, 40));
    }
    if (sc.msgw) { msgwJob.status = 'MSGW'; msgwJob.cpuPct = 0; writerJob.cpuPct = 0; }
    else if (msgwJob.status === 'MSGW') msgwJob.status = 'DEQW';

    aspUsed = clamp(aspUsed + rand(...sc.aspDrift), 55, 98);
    for (const d of disks) {
      d.pctUsed = clamp(d.pctUsed + rand(-0.02, 0.03), 40, 99);
      d.busyPct = clamp(d.busyPct + rand(-3, 3) + (v > 70 ? 2 : 0), 0.5, 55);
    }
    const activeBySbs = {};
    for (const j of jobs) if (j.subsystem && j.type !== 'SBS') activeBySbs[j.subsystem] = (activeBySbs[j.subsystem] || 0) + 1;
    const waitingJobs = { ORDERSJQ: 3, QBATCH: Math.random() < 0.3 ? 1 : 0 };

    return {
      source: 'demo',
      timestamp: t,
      system: { ...sys },
      status: {
        cpuPct: +v.toFixed(1),
        totalJobs: Math.round((1400 + sys.cpus * 200) + rand(-6, 6)),
        // Steady, like the history below: a jittering count reads as a different number on every page.
        activeJobs: jobs.length + 78 + sys.cpus * 34,
        interactiveJobs: jobs.filter((j) => j.type === 'INT').length,
        batchRunning: jobs.filter((j) => j.type === 'BCH' && j.status === 'RUN').length,
        activeThreads: Math.round((1100 + sys.cpus * 200) + rand(-20, 20)),
        aspUsedPct: +aspUsed.toFixed(2),
        aspTotalGB: disks.reduce((s, d) => s + d.capacityGB, 0),
        tempStorageMB: Math.round(jobs.reduce((s, j) => s + j.tempMB, 0) + 14_200),
        interactiveCpuPct: +jobs.filter((j) => j.type === 'INT').reduce((s, j) => s + j.cpuPct, 0).toFixed(2),
        responseSec: +clamp(0.12 + v * 0.0035 + rand(-0.03, 0.05), 0.05, 5).toFixed(3),
      },
      jobs: jobs.map(({ _t, _w, activeSince, ...j }) => ({ ...j, elapsedMs: Math.max(0, t - activeSince) })),
      messages: messages.filter((m) => sc.inquiries || (m.id !== 'CPA5305' && m.id !== 'CPA3394')).map((m) => ({ ...m })),
      disks: disks.map((d) => ({ ...d, pctUsed: +d.pctUsed.toFixed(2), busyPct: +d.busyPct.toFixed(1) })),
      pools: [
        { id: 1, name: '*MACHINE', sizeMB: 4096, faults: +clamp(1 + v * 0.03 + rand(-0.5, 0.8), 0.1, 30).toFixed(1) },
        { id: 2, name: '*BASE', sizeMB: 40960, faults: +clamp(10 + v * 0.9 + rand(-4, 6), 1, 600).toFixed(1) },
        { id: 3, name: '*INTERACT', sizeMB: 12288, faults: +clamp(4 + v * 0.3 + rand(-2, 3), 0.5, 300).toFixed(1) },
        { id: 4, name: '*SPOOL', sizeMB: 1024, faults: +rand(0, 1.5).toFixed(1) },
      ],
      subsystems: SUBSYSTEMS.map((s) => ({ ...s, active: s.status === 'ACTIVE' ? (activeBySbs[s.name] || 0) : 0 })),
      jobQueues: JOB_QUEUES.map((q) => ({ ...q, status: q.name === 'ORDERSJQ' ? (sc.queueHeld ? 'HELD' : 'RELEASED') : q.status, waiting: waitingJobs[q.name] || 0 })),
    };
  }

  // One collection, as the engine expects it: a snapshot plus how long the queries took.
  async function source() {
    const v = stepCpu();
    const durationMs = 360 * Math.exp(gauss() * 0.3) + (v > 70 ? 400 : 0);
    const timings = Object.fromEntries(Object.entries(QUERY_SHARE).map(([k, f]) => [k, +(durationMs * f).toFixed(1)]));
    return { snapshot: build(Date.now(), v), durationMs, timings };
  }

  // A day of history so charts, SLOs and resolved alerts have something to show on first load.
  function backfill() {
    const end = Date.now(), start = end - 24 * HOUR;
    const points = [], runs = [];
    const hourOf = (t) => { const d = new Date(t); return d.getHours() + d.getMinutes() / 60; };
    const outageAt = end - 15 * HOUR, msgwFrom = end - 9 * HOUR, msgwTo = msgwFrom + 35 * MIN;
    let walk = 0;
    const cpuAt = (t) => {
      const h = hourOf(t);
      walk = clamp(walk + gauss() * 1.2, -8, 8);
      let v = (cpuBase - 13) + walk;
      if (h >= 8 && h < 18) v += 12 + 6 * Math.sin(((h - 8) / 10) * Math.PI);
      if (h >= 1 && h < 2.4) v = sc.batchPeak + gauss() * 1.6; // nightly batch window
      if (h >= 11.5 && h < 11.8) v += 28;
      return clamp(v, 4, 99);
    };
    const total = 24 * 60;
    for (let i = 0; i < total; i++) {
      const t = start + i * MIN;
      if (t > end - 10 * MIN) break;
      const h = hourOf(t);
      points.push({
        t, cpu: +cpuAt(t).toFixed(1),
        asp: +((aspStart - 0.83) + 0.15 * (i / total) + sc.dayAspRise * Math.max(0, (t - (end - 80 * MIN)) / (80 * MIN)) + gauss() * 0.01).toFixed(2),
        active: Math.round(236 + (h >= 8 && h < 18 ? 22 : 0) + (h >= 1 && h < 2.4 ? 9 : 0) + gauss() * 3),
        msgw: sc.msgw && t >= msgwFrom && t < msgwTo ? 1 : 0, replies: sc.msgw && t >= msgwFrom && t < msgwTo ? 1 : 0,
      });
    }
    // Last ten minutes at the live refresh rate, easing into the live CPU walk.
    const join = points.at(-1).cpu;
    for (let t = end - 10 * MIN; t < end; t += 5000) {
      const f = (t - (end - 10 * MIN)) / (10 * MIN);
      const msgw = t >= end - 24 * MIN ? 1 : 0;
      const liveMsgw = sc.msgw ? msgw + (t >= end - 7 * MIN ? 1 : 0) : 0;
      const liveReplies = sc.msgw ? (t >= end - 23 * MIN ? 1 : 0) + (t >= end - 7 * MIN ? 1 : 0) : 0;
      points.push({ t, cpu: +clamp(join + (cpu - join) * f + gauss() * 3, 3, 99).toFixed(1), asp: +(aspStart + 0.05).toFixed(2), active: 251, msgw: liveMsgw, replies: liveReplies });
    }
    for (let t = start; t < end; t += 30e3) {
      const outage = t >= outageAt && t < outageAt + 3 * MIN;
      const batch = (() => { const h = hourOf(t); return h >= 1 && h < 2.4; })();
      runs.push({ t, ok: !outage, ms: outage ? 10_000 : 400 * Math.exp(gauss() * 0.38) * (batch ? 2.6 : 1) });
    }

    // Resolved alerts that match the history above.
    const resolved = [];
    let hiStart = null;
    for (const p of points) {
      if (p.cpu > ALERT_LIMITS.cpuPct) hiStart ??= p.t;
      else if (hiStart) {
        if (p.t - hiStart >= 10 * MIN) resolved.push({ key: `IBMiHighCPU|${hiStart}`, name: 'IBMiHighCPU', severity: 'warning', labels: {}, summary: `CPU stayed above ${ALERT_LIMITS.cpuPct}% during the nightly batch window.`, since: hiStart, startsAt: hiStart + 10 * MIN, endsAt: p.t, state: 'resolved' });
        hiStart = null;
      }
    }
    resolved.push({ key: 'IBMiDown|o', name: 'IBMiDown', severity: 'critical', labels: {}, summary: 'Lookout for i could not read from the IBM i for 3 minutes.', since: outageAt, startsAt: outageAt + 30e3, endsAt: outageAt + 3 * MIN, state: 'resolved' });
    resolved.push({ key: 'IBMiJobInMSGW|r', name: 'IBMiJobInMSGW', severity: 'warning', labels: { job: '417903/FINOPS/APCHECKS', subsystem: 'QBATCH' }, summary: 'APCHECKS was stopped and waiting on a message.', since: msgwFrom, startsAt: msgwFrom + 5 * MIN, endsAt: msgwTo, state: 'resolved' });
    resolved.sort((a, b) => b.endsAt - a.endsAt);

    const firing = (name, severity, id, labels, summary, since, forMs) => ({ key: `${name}|${id}`, name, severity, labels, summary, since, startsAt: since + forMs, state: 'firing', forMs });
    const mj = `${msgwJob.number}/${msgwJob.user}/${msgwJob.name}`;
    const wj = `${writerJob.number}/${writerJob.user}/${writerJob.name}`;
    const aspCross = points.find((p) => p.asp > 80)?.t ?? end - 64 * MIN;
    // Seed exactly the alerts this scenario's live data will keep firing, so nothing flickers.
    const alerts = [];
    if (sc.inquiries) {
      alerts.push(firing('IBMiInquiryWaiting', 'critical', 'A1', { msgid: 'CPA5305', job: mj }, `CPA5305: ${messages[0].text}`, end - 23 * MIN, 2 * MIN));
      alerts.push(firing('IBMiInquiryWaiting', 'critical', 'A2', { msgid: 'CPA3394', job: messages[1].fromJob }, `CPA3394: ${messages[1].text}`, end - 7 * MIN, 2 * MIN));
    }
    if (sc.msgw) {
      alerts.push(firing('IBMiJobInMSGW', 'warning', mj, { job: mj, subsystem: 'ORDERS' }, `${msgwJob.name} is stopped and waiting on a message.`, end - 24 * MIN, 5 * MIN));
      alerts.push(firing('IBMiJobInMSGW', 'warning', wj, { job: wj, subsystem: 'QSPL' }, `${writerJob.name} is stopped and waiting on a message.`, end - 7 * MIN, 5 * MIN));
    }
    if (aspStart > ALERT_LIMITS.aspCriticalPct) alerts.push(firing('IBMiASPCritical', 'critical', '', {}, `System ASP is ${aspStart.toFixed(1)}% full.`, end - 30 * MIN, 5 * MIN));
    else if (aspStart > 80) alerts.push(firing('IBMiASPWarning', 'warning', '', {}, `System ASP is ${aspStart.toFixed(1)}% full, over the 80% threshold.`, aspCross, 15 * MIN));
    if (sc.queueHeld) alerts.push(firing('IBMiJobQueueHeld', 'warning', 'APPLIB/ORDERSJQ', { queue: 'APPLIB/ORDERSJQ' }, 'APPLIB/ORDERSJQ is held with 3 jobs waiting.', end - 2 * HOUR, 15 * MIN));
    return { points, runs, alerts, resolved };
  }

  return { source, backfill };
}
