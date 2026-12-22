// Alert rules. The same rules exist as Prometheus rules in ops/prometheus/rules/lookout.rules.yml,
// so Lookout for i can alert on its own (standalone or demo) and Prometheus can alert in the full stack.
// Each rule returns zero or more matches; a match that holds for `forMs` starts firing.

import { ALERT_LIMITS as L } from './thresholds.js';
import { MIN, HOUR } from './time.js';
import { jobId } from './ibmi.js';

const one = (cond, m) => (cond ? [{ id: '', ...m }] : []);

export const CRITICAL_SUBSYSTEMS = ['QBATCH', 'QINTER', 'QUSRWRK', 'QSYSWRK', 'QSERVER'];

/**
 * Which of CRITICAL_SUBSYSTEMS this system needs running now. QUSRWRK, QSYSWRK and QSERVER always.
 * QBATCH and QINTER only when QCTL is the controlling subsystem: with QBASE as the controller
 * (QCTLSBSD, or QSYS/QBASE simply active), QBASE runs batch and interactive work itself and the
 * QBATCH and QINTER descriptions are never started. QBATCH is also not needed while another
 * active subsystem serves the QGPL/QBATCH job queue.
 * @param {any} s snapshot
 * @returns {string[]}
 */
export function requiredSubsystems(s) {
  const sbs = s.subsystems || [];
  const ctl = s.system?.controllingSubsystem || '';
  const qbase = /(^|\/)QBASE$/.test(ctl) || sbs.some((x) => x.name === 'QBASE' && x.library === 'QSYS' && x.status === 'ACTIVE');
  const batchServed = (s.jobQueues || []).some((q) => q.library === 'QGPL' && q.name === 'QBATCH' && q.subsystem && q.subsystem !== 'QBATCH');
  return CRITICAL_SUBSYSTEMS.filter((name) => {
    if (name === 'QINTER') return !qbase;
    if (name === 'QBATCH') return !qbase && !batchServed;
    return true;
  });
}

/** How long a severe operator message keeps its alert firing after it arrives. */
export const SEVERE_MESSAGE_WINDOW_MS = 2 * HOUR;

/**
 * Severe QSYSOPR messages (severity ALERT_LIMITS.messageSeverity or more) that arrived in the last
 * SEVERE_MESSAGE_WINDOW_MS, one entry per message ID. A message the IBM i repeats every hour, such
 * as CPF9E7C "grace period expired", is one entry with a count, so it is one alert, not one an hour.
 * @param {any} s snapshot
 * @returns {{ id: string, count: number, latest: any }[]}
 */
export function severeMessages(s) {
  const since = (s.timestamp || Date.now()) - SEVERE_MESSAGE_WINDOW_MS;
  const byId = new Map();
  for (const m of s.messages || []) {
    if (m.severity < L.messageSeverity || m.time < since) continue;
    const g = byId.get(m.id) || { id: m.id, count: 0, latest: m };
    g.count++; if (m.time > g.latest.time) g.latest = m;
    byId.set(m.id, g);
  }
  return [...byId.values()];
}

/**
 * @typedef {{ up?: boolean, s?: any }} RuleInput
 * @type {{ name: string, severity: string, forMs: number, when?: string, needs?: string | string[], expr: string, match: (input: RuleInput) => any[] }[]}
 */
export const RULES = [
  {
    name: 'IBMiDown', severity: 'critical', forMs: 30e3, when: 'down',
    expr: 'ibmi_up == 0',
    match: ({ up }) => one(!up, { summary: 'Lookout for i cannot read from the IBM i. Everything on screen is the last good data.' }),
  },
  {
    name: 'IBMiInquiryWaiting', severity: 'critical', forMs: 2 * MIN, needs: 'messages',
    expr: 'ibmi_message_waiting_reply > 0',
    match: ({ s }) => s.messages.filter((m) => m.needsReply).map((m) => ({
      id: m.key, labels: { msgid: m.id, job: m.fromJob }, value: 1, summary: `${m.id}: ${m.text}`,
    })),
  },
  {
    name: 'IBMiSevereMessage', severity: 'warning', forMs: 0, needs: 'messages',
    expr: 'ibmi_message_severe_recent > 0',
    match: ({ s }) => severeMessages(s).map((g) => ({
      id: g.id, labels: { msgid: g.id }, value: g.count,
      summary: `${g.id} (severity ${g.latest.severity}): ${g.latest.text}${g.count > 1 ? ` Sent ${g.count} times in the last ${SEVERE_MESSAGE_WINDOW_MS / HOUR} hours.` : ''}`,
    })),
  },
  {
    name: 'IBMiJobInMSGW', severity: 'warning', forMs: 5 * MIN, needs: 'jobs',
    expr: 'ibmi_job_msgw > 0',
    match: ({ s }) => s.jobs.filter((j) => j.status === 'MSGW').map((j) => ({
      id: jobId(j), labels: { job: jobId(j), subsystem: j.subsystem || 'none' }, value: 1,
      summary: `${j.name} is stopped and waiting on a message.`,
    })),
  },
  {
    name: 'IBMiHighCPU', severity: 'warning', forMs: 10 * MIN, needs: 'cpu',
    expr: `ibmi_cpu_utilization_percent > ${L.cpuPct}`,
    match: ({ s }) => one(s.status.cpuPct > L.cpuPct, { value: s.status.cpuPct, summary: `CPU has been above ${L.cpuPct}% (now ${s.status.cpuPct.toFixed(1)}%).` }),
  },
  {
    name: 'IBMiASPWarning', severity: 'warning', forMs: 15 * MIN,
    expr: `ibmi_system_asp_used_percent > ${L.aspWarnPct} and ibmi_system_asp_used_percent <= ${L.aspCriticalPct}`,
    match: ({ s }) => one(s.status.aspUsedPct > L.aspWarnPct && s.status.aspUsedPct <= L.aspCriticalPct, { value: s.status.aspUsedPct, summary: `System ASP is ${s.status.aspUsedPct.toFixed(1)}% full, over the ${L.aspWarnPct}% threshold.` }),
  },
  {
    name: 'IBMiASPCritical', severity: 'critical', forMs: 5 * MIN,
    expr: `ibmi_system_asp_used_percent > ${L.aspCriticalPct}`,
    match: ({ s }) => one(s.status.aspUsedPct > L.aspCriticalPct, { value: s.status.aspUsedPct, summary: `System ASP is ${s.status.aspUsedPct.toFixed(1)}% full.` }),
  },
  {
    name: 'IBMiDiskUnitFull', severity: 'warning', forMs: 15 * MIN, needs: 'disks',
    expr: `ibmi_disk_used_percent > ${L.diskFullPct}`,
    match: ({ s }) => s.disks.filter((d) => d.pctUsed > L.diskFullPct).map((d) => ({
      id: `${d.asp}/${d.unit}`, labels: { asp: String(d.asp), unit: String(d.unit), resource: d.resource }, value: d.pctUsed,
      summary: `Disk unit ${d.unit} (${d.resource}) is ${d.pctUsed.toFixed(1)}% full.`,
    })),
  },
  {
    name: 'IBMiDiskUnitBusy', severity: 'warning', forMs: 15 * MIN, needs: ['disks', 'diskBusy'],
    expr: `ibmi_disk_busy_percent > ${L.diskBusyPct}`,
    match: ({ s }) => s.disks.filter((d) => d.busyPct > L.diskBusyPct).map((d) => ({
      id: `${d.asp}/${d.unit}`, labels: { asp: String(d.asp), unit: String(d.unit), resource: d.resource }, value: d.busyPct,
      summary: `Disk unit ${d.unit} (${d.resource}) is ${d.busyPct.toFixed(0)}% busy.`,
    })),
  },
  {
    name: 'IBMiJobQueueHeld', severity: 'warning', forMs: 15 * MIN, needs: 'jobQueues',
    expr: 'ibmi_job_queue_held == 1 and ibmi_job_queue_waiting > 0',
    match: ({ s }) => s.jobQueues.filter((q) => q.status === 'HELD' && q.waiting > 0).map((q) => ({
      id: `${q.library}/${q.name}`, labels: { queue: `${q.library}/${q.name}` }, value: q.waiting,
      summary: `${q.library}/${q.name} is held with ${q.waiting} ${q.waiting === 1 ? 'job' : 'jobs'} waiting.`,
    })),
  },
  {
    name: 'IBMiSubsystemDown', severity: 'critical', forMs: 2 * MIN, needs: 'subsystems',
    // A name can exist in several libraries, so a subsystem is down only when no description of that
    // name is active. ibmi_subsystem_required says whether this system needs it (requiredSubsystems).
    expr: `max without (library) (ibmi_subsystem_active{subsystem=~"${CRITICAL_SUBSYSTEMS.join('|')}"}) == 0 and on (system, subsystem) ibmi_subsystem_required == 1`,
    match: ({ s }) => requiredSubsystems(s).flatMap((name) => {
      const all = s.subsystems.filter((x) => x.name === name);
      if (!all.length || all.some((x) => x.status === 'ACTIVE')) return [];
      const x = all.find((y) => y.library === 'QSYS') || all[0];
      return [{ id: name, labels: { subsystem: `${x.library}/${x.name}` }, value: 0, summary: `Subsystem ${x.library}/${x.name} is not active.` }];
    }),
  },
];

// Plain-language names for alerts, ours and the Prometheus-only ones (SLO and scrape alerts).
export const ALERT_TITLES = {
  IBMiDown: 'IBM i unreachable', LookoutNotScraped: 'Lookout for i not scraped', IBMiInquiryWaiting: 'Inquiry message waiting',
  IBMiSevereMessage: 'Severe operator message', IBMiJobInMSGW: 'Job stopped on a message', IBMiHighCPU: 'High CPU', IBMiASPWarning: 'System ASP over threshold',
  IBMiASPCritical: 'System ASP critically full', IBMiASPFillingFast: 'System ASP filling fast', IBMiDiskUnitFull: 'Disk unit filling up',
  IBMiDiskUnitBusy: 'Disk unit busy', IBMiJobQueueHeld: 'Job queue held', IBMiSubsystemDown: 'Subsystem down',
  LookoutErrorBudgetFastBurn: 'Error budget burning fast', LookoutErrorBudgetSlowBurn: 'Error budget burning', LookoutSlowCollections: 'Slow collections',
  LookoutEmailFailing: 'Alert emails failing',
};
/** An alert's plain-language name, or its rule name when it has none. */
export const titleOf = (name) => ALERT_TITLES[name] || name;

// Short runbooks shown when an alert is opened. The README has the long versions.
export const RUNBOOKS = {
  IBMiDown: ['Check that the IBM i is up and reachable from the Lookout for i host (ping; ports 449, 8476 and 8471, or 9476 and 9471 with TLS).', 'Check that the host servers are running (STRHOSTSVR *ALL, and subsystem QUSRWRK for the database jobs).', 'Check the monitor user profile is enabled and its password has not expired.', 'Read the Lookout for i log for the ODBC error text.'],
  IBMiInquiryWaiting: ['Open the message with WRKMSG QSYSOPR, or in Navigator for i.', 'Read the second-level help (F1) before you answer.', 'If the reply is routine, consider a reply list entry (WRKRPYLE).'],
  IBMiSevereMessage: ['Open the message with WRKMSG QSYSOPR (or DSPMSG QSYSOPR) and press F1 for its second-level help.', 'Licence messages (CPF9E7x, such as "grace period expired" or "usage limit exceeded") mean a product is used beyond its licence: check WRKLICINF and add the licence key (ADDLICKEY) or call IBM.', 'The alert ends two hours after the last such message.'],
  IBMiJobInMSGW: ['Find the job with WRKACTJOB and press 7 to see the message.', 'Answer the message, or end the job if it cannot recover.', 'Fix the cause in the program so the next run does not stop.'],
  IBMiHighCPU: ['Sort Active jobs by CPU and find the jobs at the top.', 'Check whether a batch window or a runaway query explains it.', 'Lower the job priority (CHGJOB RUNPTY) or hold the job if it is hurting users.'],
  IBMiASPWarning: ['Look at Storage and capacity to see how fast the ASP is filling.', 'Clean up old spooled files, save files, detached journal receivers and logs (GO CLEANUP sets the automatic cleanup).', 'Plan more disk if growth is steady.'],
  IBMiASPCritical: ['Act now. Below the QSTGLOWLMT free-space limit the system takes the QSTGLOWACN action, and a full system ASP stops the system.', 'Find the largest objects (RTVDSKINF, then PRTDSKINF) and save off or delete what is not needed.', 'Save, then delete, journal receivers that are detached and no longer needed (WRKJRNRCV).'],
  IBMiDiskUnitFull: ['Compare the units in that ASP with WRKDSKSTS. If one is much fuller than the rest, balance them (STRASPBAL TYPE(*CAPACITY)).', 'If they are all full, plan to add units to that ASP.'],
  IBMiDiskUnitBusy: ['Find the jobs doing the most disk I/O in Active jobs (or WRKSYSACT).', 'Check for missing indexes behind heavy SQL (the Index Advisor in Navigator for i).'],
  IBMiJobQueueHeld: ['Ask the team why the queue was held: it is often held on purpose for a backup or a change window.', 'Release it with RLSJOBQ when it is safe.'],
  IBMiSubsystemDown: ['Check QSYSOPR and the history log (DSPLOG) for the reason it ended.', 'Start it with STRSBS SBSD(library/name).'],
  IBMiASPFillingFast: ['Look at Storage and capacity to see what has been growing over the last days.', 'Clean up old spooled files, save files, detached journal receivers and logs before the system ASP reaches 95%.', 'Plan more disk if the growth is expected to continue.'],
  LookoutNotScraped: ['On the Lookout for i server, run: docker compose -f compose.office.yml ps', 'If the lookout container is not running, start it: docker compose -f compose.office.yml up -d', 'Read its log for the reason it stopped: docker compose -f compose.office.yml logs --tail 100 lookout'],
  LookoutErrorBudgetFastBurn: ['Open Collector health in Lookout for i and read the last error.', 'Check that the IBM i, its host servers and the monitor profile are working (see the steps for IBM i unreachable).'],
  LookoutErrorBudgetSlowBurn: ['Open Collector health in Lookout for i and look for queries that fail or time out.', 'Some failed readings each hour usually point to network drops or a busy QUSRWRK subsystem.'],
  LookoutEmailFailing: ['On the Alerts page, press Send test email: it says which step fails (connection, encryption, sign-in or a refused address).', 'A changed or expired password for SMTP_USER is the usual cause. Update SMTP_PASSWORD in .env, then run: docker compose -f compose.office.yml up -d', 'Alertmanager\u2019s log has the mail server\u2019s answer: docker compose -f compose.office.yml logs --tail 30 alertmanager'],
  LookoutSlowCollections: ['Open Collector health in Lookout for i to see which query is slow.', 'A slow query on an idle system can mean the database server jobs are short of memory or the network is slow.'],
};
