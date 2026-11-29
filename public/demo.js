// Demo data generator.
// Produces snapshots in exactly the same shape as the server's /api/snapshot,
// so the dashboard works on static hosting (e.g. GitHub Pages) with no IBM i attached.
// The server also imports this file when it runs in demo mode.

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

export function createDemo() {
  let jobNumber = 418200;
  const nextNumber = () => String(jobNumber += Math.floor(rand(1, 40))).padStart(6, '0');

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
      });
    }
  }
  const msgwJob = jobs.find((j) => j.name === 'INVSYNC');
  const writerJob = jobs.find((j) => j.name === 'QPRTJOB');

  const now = Date.now();
  const messages = [
    { key: 'A1', id: 'CPA5305', type: 'INQUIRY', severity: 99, needsReply: true,
      text: 'Record not added. Member INVTRN is full. (C I)',
      time: now - 23 * 60e3, fromUser: msgwJob.user, fromJob: `${msgwJob.number}/${msgwJob.user}/${msgwJob.name}` },
    { key: 'A2', id: 'CPA3394', type: 'INQUIRY', severity: 99, needsReply: true,
      text: 'Load form type *STD device PRT01 writer PRT01. (H I G C)',
      time: now - 7 * 60e3, fromUser: 'MSANTOS', fromJob: `${writerJob.number}/QSPLJOB/PRT01` },
    { key: 'A3', id: 'CPI0953', type: 'INFORMATIONAL', severity: 80, needsReply: false,
      text: 'ASP storage threshold reached. ASP 1 is 80% full.',
      time: now - 64 * 60e3, fromUser: 'QSYS', fromJob: '000000/QSYS/QSYSARB' },
    { key: 'A4', id: 'CPF1124', type: 'INFORMATIONAL', severity: 0, needsReply: false,
      text: 'Job ORDIMPORT started in subsystem ORDERS in APPLIB.',
      time: now - 41 * 60e3, fromUser: 'BATCHUSR', fromJob: 'ORDERS' },
    { key: 'A5', id: 'CPF1164', type: 'COMPLETION', severity: 0, needsReply: false,
      text: 'Job PURGEHIST completed normally.',
      time: now - 95 * 60e3, fromUser: 'FINOPS', fromJob: 'QBATCH' },
    { key: 'A6', id: 'TCP2617', type: 'INFORMATIONAL', severity: 10, needsReply: false,
      text: 'TCP/IP connection to remote system 10.20.4.18 closed, reason code 2.',
      time: now - 12 * 60e3, fromUser: 'QTCP', fromJob: 'QSYSWRK' },
  ];

  const disks = Array.from({ length: 8 }, (_, i) => ({
    asp: 1, unit: i + 1, type: i < 6 ? '59E0' : '59E1', resource: `DMP${String(i * 2 + 1).padStart(3, '0')}`,
    capacityGB: i < 6 ? 1920 : 3840, pctUsed: rand(72, 79), busyPct: rand(2, 12),
  }));

  // CPU walks around a slowly moving baseline with occasional bursts.
  let cpu = 38, base = 38, burst = 0;
  const history = [];
  const stepCpu = () => {
    base = clamp(base + rand(-1.2, 1.2), 22, 62);
    if (burst <= 0 && Math.random() < 0.03) burst = Math.floor(rand(4, 10));
    const target = burst > 0 ? base + rand(25, 40) : base;
    burst--;
    cpu = clamp(cpu + (target - cpu) * 0.45 + rand(-3, 3), 3, 99);
    return cpu;
  };
  // Pre-fill ten minutes of history at 5-second spacing so the chart opens mid-use.
  for (let i = 120; i > 0; i--) history.push({ t: now - i * 5000, v: stepCpu() });

  let aspUsed = 80.6;

  function snapshot() {
    const t = Date.now();
    const v = stepCpu();
    history.push({ t, v });
    while (history.length > 180) history.shift();

    // Move jobs between statuses and spread system CPU across them.
    for (const j of jobs) {
      if (Math.random() < 0.15) j.status = pick(j._t.status);
      j._w = j.status === 'RUN' || j._t.weight[1] === 0 ? rand(...j._t.weight) : rand(0, j._t.weight[0] * 0.2 + 0.05);
    }
    const totalW = jobs.reduce((s, j) => s + j._w, 0) || 1;
    for (const j of jobs) {
      j.cpuPct = +(v * 0.94 * (j._w / totalW)).toFixed(2);
      j.cpuTimeMs += Math.floor(j.cpuPct * 50 * SYSTEM.cpus);
      j.diskIO += Math.floor(j.cpuPct * rand(5, 40));
    }
    msgwJob.status = 'MSGW'; msgwJob.cpuPct = 0;

    aspUsed = clamp(aspUsed + rand(-0.01, 0.025), 60, 98);
    for (const d of disks) {
      d.pctUsed = clamp(d.pctUsed + rand(-0.02, 0.03), 40, 99);
      d.busyPct = clamp(d.busyPct + rand(-3, 3) + (v > 70 ? 2 : 0), 0.5, 60);
    }

    const activeBySbs = {};
    for (const j of jobs) if (j.subsystem && j.type !== 'SBS') activeBySbs[j.subsystem] = (activeBySbs[j.subsystem] || 0) + 1;

    const waitingJobs = { ORDERSJQ: 3, QBATCH: Math.random() < 0.3 ? 1 : 0 };
    const interactive = jobs.filter((j) => j.type === 'INT').length;

    return {
      source: 'demo',
      timestamp: t,
      system: { ...SYSTEM },
      status: {
        cpuPct: +v.toFixed(1),
        totalJobs: 2184 + Math.floor(rand(-6, 6)),
        activeJobs: jobs.length + 214,
        interactiveJobs: interactive,
        batchRunning: jobs.filter((j) => j.type === 'BCH' && j.status === 'RUN').length,
        activeThreads: 1890 + Math.floor(rand(-20, 20)),
        aspUsedPct: +aspUsed.toFixed(2),
        aspTotalGB: disks.reduce((s, d) => s + d.capacityGB, 0),
        tempStorageMB: Math.round(jobs.reduce((s, j) => s + j.tempMB, 0) + 14_200),
      },
      cpuHistory: history.map((p) => ({ t: p.t, v: +p.v.toFixed(1) })),
      jobs: jobs.map(({ _t, _w, ...j }) => ({ ...j })),
      messages: messages.map((m) => ({ ...m })),
      disks: disks.map((d) => ({ ...d, pctUsed: +d.pctUsed.toFixed(2), busyPct: +d.busyPct.toFixed(1) })),
      subsystems: SUBSYSTEMS.map((s) => ({ ...s, active: s.status === 'ACTIVE' ? (activeBySbs[s.name] || 0) : 0 })),
      jobQueues: JOB_QUEUES.map((q) => ({ ...q, waiting: waitingJobs[q.name] || 0 })),
    };
  }

  return { snapshot };
}
