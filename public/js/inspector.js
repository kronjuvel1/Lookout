// The detail inspector: a panel that slides in from the right when a message, job, subsystem, job
// queue or disk unit is opened. It shows everything Lookout for i knows about that row and the steps to
// deal with it. It is read-only like the rest of Lookout for i: the commands are for the operator to run.
// The panel follows live data: while it is open, each refresh redraws it from the newest snapshot.
import { $, esc, icon, n0, n1, pct, mb, gb, span, ago, cpuTime, THRESHOLDS, level, badge } from './util.js';
import { RUNBOOKS } from './rules.js';
import { JOB_TYPES } from './ibmi.js';
import { patch } from './dashboard/patch.js';


const fields = (rows) => `<dl class="insp-fields">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const mono = (v) => `<span class="chip">${esc(v)}</span>`;
const steps = (list) => (list?.length ? `<ol class="insp-steps">${list.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '');
const cmd = (c) => `<div class="insp-cmd"><pre><code>${esc(c)}</code></pre><button type="button" class="cmd-copy" data-cmd="${esc(c)}" aria-label="Copy command" title="Copy">${icon('copy', 14)}<svg class="tick" width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10.5 3.2 3.2L15 6.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`;
const section = (h, body) => (body ? `<section class="insp-sec"><h3>${esc(h)}</h3>${body}</section>` : '');

// Inquiry messages list their valid replies at the end of the text, like "(C I)" or "(H I G C)".
const replies = (text) => {
  const m = /\(([A-Z0-9](?: [A-Z0-9])*)\)\s*$/.exec(text || '');
  return m ? m[1].split(' ') : [];
};
const jobKey = (j) => `${j.number}/${j.user}/${j.name}`;

function message(d, key) {
  const m = d.messages.find((x) => String(x.key) === key);
  if (!m) return null;
  const st = m.needsReply ? 'critical' : m.severity >= 40 ? 'warning' : 'info';
  const job = d.jobs.find((j) => jobKey(j) === m.fromJob);
  const r = replies(m.text);
  const help = /^CP[A-Z]/.test(m.id) ? cmd(`DSPMSGD RANGE(${m.id}) MSGF(QCPFMSG)`) : '';
  return {
    kind: 'Operator message', title: m.id,
    html: `<p class="insp-lead">${esc(m.text)}</p>
      ${fields([
        ['Status', badge(st, m.needsReply ? 'Waiting for a reply' : m.severity >= 40 ? 'Needs attention' : 'Information')],
        ['Message ID', mono(m.id)],
        ['Type', esc((m.type || '').toLowerCase())],
        ['Severity', `<span class="num">${esc(m.severity)}</span>`],
        ['Queue', mono('QSYS/QSYSOPR')],
        ['Sent by', mono(m.fromJob || '—')],
        ['User', mono(m.fromUser || '—')],
        ['Sent', `<time class="num" datetime="${esc(new Date(m.time).toISOString())}">${esc(new Date(m.time).toLocaleString())}</time> <span class="dim">(${esc(ago(m.time))})</span>`],
        r.length && m.needsReply ? ['Valid replies', r.map(mono).join(' ')] : null,
        job ? ['Job status', `${job.status === 'MSGW' ? badge('critical', 'MSGW') : mono(job.status)} <button class="linkish" type="button" data-insp="job:${esc(jobKey(job))}">Open job</button>`] : null,
      ])}
      ${section('What to do', m.needsReply ? steps(RUNBOOKS.IBMiInquiryWaiting) + cmd('WRKMSG MSGQ(QSYSOPR)') : steps(['Read the second-level help for the cause and the recovery.', 'Nothing waits on this message; it is here for the record.']))}
      ${section('Second-level help', help)}`,
  };
}

function job(d, key) {
  const j = d.jobs.find((x) => jobKey(x) === key);
  if (!j) return null;
  const msg = d.messages.find((m) => m.fromJob === key && m.needsReply);
  const cpuL = level(j.cpuPct, THRESHOLDS.cpu);
  return {
    kind: 'Active job', title: j.name,
    html: `${fields([
        ['Status', j.status === 'MSGW' ? badge('critical', 'MSGW: waiting on a message') : mono(j.status)],
        ['Qualified name', mono(key)],
        ['Subsystem', j.subsystem ? `<button class="linkish mono" type="button" data-insp="sbs:${esc(d.subsystems.find((s) => s.name === j.subsystem)?.library || 'QSYS')}/${esc(j.subsystem)}">${esc(j.subsystem)}</button>` : '—'],
        ['Type', esc(JOB_TYPES[j.type] || j.type)],
        ['Function', mono(j.function || '—')],
        ['CPU', `<span class="num ${cpuL === 'ok' ? '' : cpuL}">${esc(n1(j.cpuPct))}%</span>`],
        ['CPU time', `<span class="num">${esc(cpuTime(j.cpuTimeMs))}</span>`],
        ['Running for', `<span class="num">${j.elapsedMs == null ? '—' : esc(span(j.elapsedMs))}</span>`],
        ['Disk I/O', `<span class="num">${esc(n0(j.diskIO))}</span>`],
        ['Threads', `<span class="num">${esc(n0(j.threads))}</span>`],
        ['Temporary storage', `<span class="num">${esc(mb(j.tempMB))}</span>`],
      ])}
      ${msg ? section('Waiting on', `<button class="insp-link" type="button" data-insp="msg:${esc(msg.key)}"><span class="chip">${esc(msg.id)}</span><span>${esc(msg.text)}</span></button>`) : ''}
      ${section('What to do', j.status === 'MSGW' ? steps(RUNBOOKS.IBMiJobInMSGW) : cpuL !== 'ok' ? steps(RUNBOOKS.IBMiHighCPU) : '')}
      ${section('Look at it on the IBM i', cmd(`WRKJOB JOB(${key})`))}`,
  };
}

function subsystem(d, key) {
  const s = d.subsystems.find((x) => `${x.library}/${x.name}` === key);
  if (!s) return null;
  const jobs = d.jobs.filter((j) => j.subsystem === s.name).sort((a, b) => Number(b.status === 'MSGW') - Number(a.status === 'MSGW') || b.cpuPct - a.cpuPct).slice(0, 8);
  const queues = d.jobQueues.filter((q) => q.subsystem === s.name);
  return {
    kind: 'Subsystem', title: s.name,
    html: `${fields([
        ['Status', s.status === 'ACTIVE' ? badge('ok', 'Active') : badge('critical', 'Not started')],
        ['Description', mono(key)],
        ['Active jobs', `<span class="num">${esc(n0(s.active))}${s.max ? ` of ${esc(n0(s.max))}` : ''}</span>`],
        queues.length ? ['Job queues', queues.map((q) => `<button class="linkish mono" type="button" data-insp="jobq:${esc(q.library)}/${esc(q.name)}">${esc(q.name)}</button>`).join(', ')] : null,
      ])}
      ${section(`Busiest jobs in ${s.name}`, jobs.length ? `<ul class="insp-rows">${jobs.map((j) => `<li><button type="button" data-insp="job:${esc(jobKey(j))}"><span class="mono">${esc(j.name)}</span><span class="mono dim">${esc(j.user)}</span>${j.status === 'MSGW' ? badge('critical', 'MSGW') : `<span class="mono dim">${esc(j.status)}</span>`}<span class="num">${esc(n1(j.cpuPct))}%</span></button></li>`).join('')}</ul>` : '<p class="dim">No jobs from this subsystem in the latest reading.</p>')}
      ${section('What to do', s.status === 'ACTIVE' ? '' : steps(RUNBOOKS.IBMiSubsystemDown) + cmd(`STRSBS SBSD(${key})`))}
      ${section('Look at it on the IBM i', cmd(`WRKSBSJOB SBS(${s.name})`))}`,
  };
}

function jobQueue(d, key) {
  const q = d.jobQueues.find((x) => `${x.library}/${x.name}` === key);
  if (!q) return null;
  const held = q.status === 'HELD';
  return {
    kind: 'Job queue', title: q.name,
    html: `${fields([
        ['Status', held ? badge(q.waiting ? 'warning' : 'pending', q.waiting ? `Held, ${q.waiting} waiting` : 'Held') : badge('ok', 'Released')],
        ['Queue', mono(key)],
        ['Jobs waiting', `<span class="num">${esc(n0(q.waiting))}</span>`],
        ['Served by', q.subsystem ? `<button class="linkish mono" type="button" data-insp="sbs:${esc(d.subsystems.find((s) => s.name === q.subsystem)?.library || 'QSYS')}/${esc(q.subsystem)}">${esc(q.subsystem)}</button>` : '—'],
      ])}
      ${section('What to do', held ? steps(RUNBOOKS.IBMiJobQueueHeld) + cmd(`RLSJOBQ JOBQ(${key})`) : '')}
      ${section('Look at it on the IBM i', cmd(`WRKJOBQ JOBQ(${key})`))}`,
  };
}

function disk(d, key) {
  const u = d.disks.find((x) => String(x.unit) === key);
  if (!u) return null;
  const l = level(u.pctUsed, THRESHOLDS.disk);
  return {
    kind: 'Disk unit', title: `Unit ${u.unit}`,
    html: `${fields([
        ['Used', `${l === 'ok' ? '' : badge(l, l === 'warning' ? 'Over the threshold' : 'Critically full')} <span class="num">${esc(pct(u.pctUsed))}</span>`],
        ['ASP', `<span class="num">${esc(u.asp)}</span>`],
        ['Resource', mono(u.resource)],
        ['Type', mono(u.type)],
        ['Capacity', `<span class="num">${esc(gb(u.capacityGB))}</span>`],
        ['Free', `<span class="num">${esc(gb(u.capacityGB * (1 - u.pctUsed / 100)))}</span>`],
        ['Busy', `<span class="num">${esc(pct(u.busyPct))}</span>`],
      ])}
      ${section('What to do', l !== 'ok' ? steps(RUNBOOKS.IBMiDiskUnitFull) : u.busyPct >= 60 ? steps(RUNBOOKS.IBMiDiskUnitBusy) : '')}
      ${section('Look at it on the IBM i', cmd('WRKDSKSTS'))}`,
  };
}

const KINDS = { msg: message, job, sbs: subsystem, jobq: jobQueue, disk };

/**
 * Wire up the inspector. Rows opt in with data-insp="kind:key" and become keyboard-reachable.
 * getData returns the newest snapshot. Returns { refresh(d), close() }.
 */
export function createInspector(getData) {
  const panel = $('#inspector'), body = $('#insp-body');
  let open = null, opener = null;
  const draw = (d) => {
    const [kind, ...rest] = open.split(':');
    const out = d && KINDS[kind]?.(d, rest.join(':'));
    if (!out) { patch(body, '<p class="dim">This item is no longer in the latest reading.</p>'); return; }
    $('#insp-kind').textContent = out.kind;
    $('#insp-title').textContent = out.title;
    patch(body, out.html);
  };
  const show = (key, from) => {
    open = key;
    if (from) opener = from;
    body.replaceChildren(); // another item: start clean rather than morph one into the other
    draw(getData());
    const was = panel.hidden;
    panel.hidden = false;
    document.documentElement.classList.add('insp-open');
    for (const el of document.querySelectorAll('[data-insp].on')) el.classList.remove('on');
    for (const el of document.querySelectorAll(`#content [data-insp="${CSS.escape(key)}"]`)) el.classList.add('on');
    if (was) { requestAnimationFrame(() => panel.classList.add('in')); $('#insp-close').focus({ preventScroll: true }); }
    else if (!from) $('#insp-close').focus({ preventScroll: true }); // opened from a link inside the panel, which is gone now
    body.scrollTop = 0;
  };
  const close = () => {
    if (panel.hidden) return;
    const key = open;
    open = null;
    panel.classList.remove('in');
    document.documentElement.classList.remove('insp-open');
    for (const el of document.querySelectorAll('[data-insp].on')) el.classList.remove('on');
    setTimeout(() => { if (!open) panel.hidden = true; }, 200);
    // Back to the row it was opened from, or to that item's row if the list was rebuilt meanwhile.
    const row = opener?.isConnected ? opener : document.querySelector(`#content [data-insp="${CSS.escape(key)}"]`);
    const back = row?.matches('tr') ? row.querySelector('.row-open') : row;
    /** @type {HTMLElement | null} */ (back)?.focus({ preventScroll: true });
  };
  const trigger = (e) => {
    // The nearest control wins: a link or button inside a row keeps its own job.
    const hit = e.target.closest('a, button, input, select, label, [data-insp]');
    if (!hit || !hit.matches('[data-insp]')) return;
    e.preventDefault();
    show(hit.dataset.insp, panel.contains(hit) ? null : hit);
  };
  document.addEventListener('click', (e) => { if (e.target.closest('#content, #inspector')) trigger(e); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open && !document.querySelector('dialog[open]')) { close(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('#content [data-insp]:not(button)')) trigger(e);
  });
  $('#insp-close').addEventListener('click', close);
  // One-click copy for the CL commands, so nobody has to drag-select them.
  $('#inspector').addEventListener('click', async (e) => {
    const b = e.target.closest('.cmd-copy');
    if (!b) return;
    e.stopPropagation();
    let ok = true;
    try { await navigator.clipboard.writeText(b.dataset.cmd); } catch { ok = false; }
    b.classList.toggle('done', ok);
    b.setAttribute('aria-label', ok ? 'Copied' : 'Copy failed'); b.title = ok ? 'Copied' : 'Copy failed';
    setTimeout(() => { b.classList.remove('done'); b.setAttribute('aria-label', 'Copy command'); b.title = 'Copy'; }, 1500);
  });
  // Rows that open the inspector are reachable with Tab.
  new MutationObserver(() => {
    for (const el of document.querySelectorAll('#content [data-insp]:not(button):not([tabindex])')) {
      // A table row is opened from the keyboard by the button in its first cell; a click works anywhere on it.
      if (el.tagName === 'TR') continue;
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
    }
    if (open) for (const el of document.querySelectorAll(`#content [data-insp="${CSS.escape(open)}"]`)) el.classList.add('on');
  }).observe(document.getElementById('content'), { childList: true, subtree: true });
  return { refresh(d) { if (open) draw(d); }, close };
}
