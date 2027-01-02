// Small pieces several pages use: status badges, meters, job and alert rows, fleet health.
import { ago, badge, cpuTime, dayTime, esc, glyph, hm, icon, mb, n0, pct, span } from '../util.js';
import { RUNBOOKS } from '../rules.js';
import { incidentInline } from './incident-ui.js';
export { overall, systemHealth, groupBlocked } from './model.js';
import { LONG_RUNNING_MS, S, alertTarget, alertTitle } from './state.js';
import { JOB_TYPES, jobId, PART_LABELS, FAILURE_WORDS, failureKind } from '../ibmi.js';

// Job status as IBM i prints it, coloured only when it needs a person: MSGW red, LCKW amber, RUN with a
// small green dot, every wait state plain with its meaning on hover.
const JOB_STATUS_HELP = { RUN: 'Running', MSGW: 'Waiting for a reply to a message', LCKW: 'Waiting for a lock', DEQW: 'Waiting on a data queue', TIMW: 'Waiting on a timer', DSPW: 'Waiting at a display', SIGW: 'Waiting on a signal', EVTW: 'Waiting on an event', SELW: 'Waiting on a socket select', ICFW: 'Waiting on ICF I/O', HLD: 'Held', MTXW: 'Waiting on a mutex', JVAW: 'Waiting on Java', THDW: 'Waiting on a thread', CNDW: 'Waiting on a condition', DLYW: 'Delayed (DLYJOB)', PSRW: 'Prestart job waiting for a request' };
const jobStatus = (st) => st === 'MSGW' ? badge('critical', 'MSGW') : st === 'LCKW' ? badge('warning', 'LCKW')
  : `<span class="jst${st === 'RUN' ? ' run' : ''}" title="${esc(JOB_STATUS_HELP[st] || st)}">${esc(st)}</span>`;
export const meter = (v, cls = '', big = false) => `<div class="meter ${cls} ${big ? 'lg' : ''}" role="img" aria-label="${esc(pct(v))}"><i style="width:${Math.max(0, Math.min(100, v)).toFixed(1)}%"></i></div>`;
export const segmented = (id, opts, cur, label) => `<div class="segmented" role="group" aria-label="${esc(label)}" id="${id}">${opts.map(([k, l]) => `<button type="button" data-k="${esc(k)}" aria-pressed="${k === cur}">${esc(l)}</button>`).join('')}</div>`;
/** The query error for one part of the reading, or null when it was read. */
export const failedPart = (d, part) => d?.health?.queryErrors?.[part] || null;
/** "No data" in place of an empty list, with the reason, when that part's query failed. */
export const noData = (d, part) => {
  const why = FAILURE_WORDS[failureKind(failedPart(d, part))];
  return `<div class="empty">${glyph('warning', 30)}<b>No data</b><span>${esc(`Lookout for i could not read ${PART_LABELS[part] || part}: ${why}.`)} <a href="#health">Collector health</a> has the full message.</span></div>`;
};
export const empty = (state, title, text) => `<div class="empty">${glyph(state, 30)}<b>${esc(title)}</b><span>${esc(text)}</span></div>`;
export const levelColor = (l) => ({ ok: 'var(--blue)', warning: 'var(--orange)', critical: 'var(--red)' }[l]);
const alertState = (a) => (a.state === 'firing' ? a.severity : a.state);
export { jobId };
// What an alert or incident is about, from its labels, in IBM i terms: a job, a queue, a subsystem, a message.
export const resourceOf = (l = {}) => l.job || l.queue || l.subsystem || l.jobq || l.disk || l.msgid || l.message_id || null;
export const ENV_NAMES = { PROD: 'Production', UAT: 'User acceptance testing', DR: 'Disaster recovery', DEV: 'Development', QA: 'Quality assurance' };
export const envTag = (env) => (env ? `<span class="env-tag env-${esc(String(env).toLowerCase())}" title="${esc(ENV_NAMES[String(env).toUpperCase()] || env)}">${esc(env)}</span>` : '');
export function envOf(d) {
  const cfg = S.provider?.systems?.find?.((x) => x.id === S.provider.activeSystem || x.name === d?.system?.name);
  return (cfg?.env || d?.system?.environment || d?.system?.env || '').toUpperCase() || null;
}

export function buildFleet() {
  if (S.provider?.fleet) return S.provider.fleet();
  if (S.data) { const sys = S.data.system; return [{ id: sys.name, name: sys.name, env: sys.environment || null, release: sys.release, model: sys.model, snapshot: S.data }]; }
  return [];
}

export function jobInsights(jobs) {
  if (!jobs.length) return '';
  const top = (key) => jobs.reduce((a, b) => ((b[key] || 0) > (a[key] || 0) ? b : a), jobs[0]);
  const topCpu = top('cpuPct');
  const withElapsed = jobs.filter((j) => j.elapsedMs != null && j.type !== 'SBS' && j.type !== 'SYS');
  const longest = withElapsed.length ? withElapsed.reduce((a, b) => (b.elapsedMs > a.elapsedMs ? b : a)) : null;
  const topTemp = top('tempMB');
  const waiting = jobs.filter((j) => j.status === 'MSGW' || j.status === 'LCKW').length;
  const longBatch = jobs.filter((j) => j.type === 'BCH' && j.elapsedMs != null && j.elapsedMs > LONG_RUNNING_MS).length;
  const card = (c, ic, label, big, sub) => `<div class="insight" style="--c:${c}"><span class="insight-h">${icon(ic, 15)}${esc(label)}</span><b>${big}</b><span class="insight-sub">${sub}</span></div>`;
  return [
    card('var(--blue)', 'cpu', 'Top CPU job', esc(pct(topCpu.cpuPct)), `<span class="mono">${esc(topCpu.name)}</span>`),
    longest ? card('var(--indigo)', 'trends', 'Longest-running', esc(span(longest.elapsedMs)), `<span class="mono">${esc(longest.name)}</span>${longBatch ? ` \u00b7 ${longBatch} long batch` : ''}`) : '',
    card('var(--pink)', 'storage', 'Most temp storage', esc(mb(topTemp.tempMB)), `<span class="mono">${esc(topTemp.name)}</span>`),
    card('var(--orange)', 'hourglass', 'Waiting on locks or messages', esc(n0(waiting)), waiting ? 'MSGW or LCKW' : 'none stuck'),
  ].join('');
}

export function jobTable(jobs, compact = false) {
  if (!jobs.length) return empty('info', 'No jobs match', 'Clear the search or choose another job type.');
  const cols = compact
    ? [['name', 'Job'], ['subsystem', 'Subsystem', false, 'hide-sm'], ['status', 'Status'], ['cpuPct', 'CPU', true]]
    : [['name', 'Job'], ['subsystem', 'Subsystem'], ['type', 'Type', false, 'hide-sm'], ['function', 'Function', false, 'hide-sm'], ['status', 'Status'], ['cpuPct', 'CPU', true], ['elapsedMs', 'Running for', true], ['cpuTimeMs', 'CPU time', true, 'hide-sm'], ['diskIO', 'Disk I/O', true, 'hide-sm hide-md'], ['threads', 'Threads', true, 'hide-sm hide-md'], ['tempMB', 'Temp storage', true]];
  const head = cols.map(([k, label, num, extra = '']) => {
    if (compact) return `<th class="${num ? 'num' : ''} ${extra}">${label}</th>`;
    const sorted = S.sort.key === k;
    return `<th class="${num ? 'num' : ''} ${extra}" ${sorted ? `aria-sort="${S.sort.dir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${k}">${label}${sorted ? (S.sort.dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>`;
  }).join('');
  const max = Math.max(1, ...jobs.map((j) => j.cpuPct || 0));
  const rows = jobs.map((j) => {
    const cell = {
      name: `<button type="button" class="row-open jobname" data-insp="job:${esc(jobId(j))}" aria-haspopup="dialog"><span class="mono">${esc(j.name)}</span><span class="mono">${esc(j.number)}/${esc(j.user)}</span></button>`,
      subsystem: esc(j.subsystem || '—'),
      type: esc(JOB_TYPES[j.type] || j.type),
      function: `<span class="mono">${esc(j.function || '—')}</span>`,
      status: jobStatus(j.status),
      cpuPct: j.cpuPct == null ? '<span class="dim" title="No reading yet: the first interval is still being measured">\u2013</span>' : `<div class="bar-cell">${meter((j.cpuPct / max) * 100)}<span class="num">${esc(pct(j.cpuPct))}</span></div>`,
      elapsedMs: j.elapsedMs == null ? '<span class="dim">\u2014</span>' : (j.type === 'BCH' && j.elapsedMs > LONG_RUNNING_MS ? `<span class="long" title="Long-running batch job">${esc(span(j.elapsedMs))}</span>` : esc(span(j.elapsedMs))),
      cpuTimeMs: esc(cpuTime(j.cpuTimeMs)), diskIO: esc(n0(j.diskIO)), threads: esc(n0(j.threads)), tempMB: esc(mb(j.tempMB)),
    };
    return `<tr class="${j.status === 'MSGW' ? 'msgw' : j.status === 'LCKW' ? 'lckw' : ''}" data-insp="job:${esc(`${j.number}/${j.user}/${j.name}`)}">${cols.map(([k, , num, extra = '']) => `<td class="${num ? 'num' : ''} ${extra}">${cell[k]}</td>`).join('')}</tr>`;
  }).join('');
  return `<div class="scroll"><table class="${compact ? '' : 'stack'}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function alertRow(a, compact = false) {
  const st = alertState(a);
  const when = a.state === 'firing' ? `for ${span(Date.now() - a.since)}`
    : a.state === 'pending' ? `pending ${span(Date.now() - a.since)}`
      : `ended ${ago(a.endsAt)}`;
  if (compact) {
    const go = alertTarget(a);
    // Lead with the message ID when the summary starts with one (CPA5305: ...), so it scans like WRKMSG.
    const m = /^([A-Z]{3}[0-9A-F]{4}):\s*(.*)$/.exec(a.summary || '');
    const sub = m ? `<span class="msgid">${esc(m[1])}</span> ${esc(m[2])}` : esc(a.summary);
    const blocked = a._blocks ? `<p class="blocked">${icon('chevron', 12)}Blocks <span class="mono">${esc(a._blocks.labels.job)}</span>, in MSGW ${esc(span(Date.now() - a._blocks.since))}</p>` : '';
    // Status from the incident log: acknowledged by whom, otherwise still firing.
    const inc = S.incById?.get(a.key);
    const status = inc?.acknowledged ? `<span class="tag ack" title="Acknowledged by ${esc(inc.ack?.by || 'someone')}, ${esc(ago(inc.ack?.at))}">Acknowledged</span>` : '';
    const since = a.state === 'firing' && (a.startsAt || a.since) ? `<span class="since" title="Condition first seen ${esc(dayTime(a.since))}">since ${esc(hm(a.startsAt || a.since))}</span>` : '';
    return `<li class="sev-${esc(a.severity)}" data-row="${esc(a.key)}">${glyph(st)}<div class="grow"><p class="title"><a href="#alerts?open=${encodeURIComponent(a.key)}">${esc(alertTitle(a))}</a>${status}</p><p class="sub">${sub}</p>${blocked}</div><div class="end"><span class="dur">${esc(when.replace(/^for /, 'Firing for ')).replace(/^\w/, (c) => c.toUpperCase())}</span>${since}<a class="next" href="${go.href}">${esc(go.label)}${icon('chevron', 14)}</a></div></li>`;
  }
  const labels = Object.entries(a.labels || {}).map(([k, v]) => `<span class="chip">${esc(k)}=${esc(v)}</span>`).join('');
  const steps = RUNBOOKS[a.name];
  const rows = [
    ['Severity', a.severity === 'critical' ? 'Critical' : 'Warning'],
    ['Condition first seen', dayTime(a.since)],
    a.startsAt ? ['Started firing', dayTime(a.startsAt)] : ['Fires after', span(a.forMs || 0)],
    a._also?.length ? ['Also firing', a._also.map((x) => alertTitle(x)).join(', ')] : null,
    a.endsAt ? ['Resolved', `${dayTime(a.endsAt)}, after ${span(a.endsAt - (a.startsAt || a.since))}`] : null,
  ].filter(Boolean);
  return `<li data-row="${esc(a.key)}"><details data-key="${esc(a.key)}" ${S.openAlerts.has(a.key) ? 'open' : ''}>
    <summary>${glyph(st)}<div><p class="alert-name">${esc(alertTitle(a))}${resourceOf(a.labels) ? `<span class="res mono">${esc(resourceOf(a.labels))}</span>` : ''}${S.incById?.get(a.key)?.acknowledged ? '<span class="tag ack">Acknowledged</span>' : ''}</p><p class="alert-sum">${esc(a.summary)}</p></div><span class="alert-when">${esc(when)}${a.state === 'firing' ? `<small>since ${esc(hm(a.startsAt || a.since))}</small>` : ''}</span><span class="chev">${icon('chevron', 16)}</span></summary>
    <div class="alert-body">
      ${steps ? `<div><h3>What to do</h3><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>` : ''}
      <div><a class="btn sm" href="${alertTarget(a).href}">${esc(alertTarget(a).label)}${icon('chevron', 14)}</a></div>
      <ul class="list kv">${rows.map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join('')}<li><span>Rule</span><span class="mono">${esc(a.name)}</span></li></ul>
      ${labels ? `<div><h3>Labels</h3><div class="chips">${labels}</div></div>` : ''}
      ${a.expr ? `<div><h3>Prometheus expression</h3><code>${esc(a.expr)}</code></div>` : ''}
      ${incidentInline(a)}
    </div></details></li>`;
}
