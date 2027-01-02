// Active jobs, Operator messages, Storage, and Subsystems and job queues.
import { $, THRESHOLDS, ago, badge, esc, gb, glyph, icon, level, n0, pct } from '../../util.js';
import { patch } from '../patch.js';
import { render } from '../../app.js';
import { empty, failedPart, jobInsights, jobTable, meter, noData, segmented } from '../shared.js';
import { JOB_STATUS_FILTERS, S, TYPE_FILTERS, remember } from '../state.js';

export const views = {
  jobs: {
    title: () => 'Active jobs',
    subtitle: (d) => `${d.jobs.length} of ${d.status?.activeJobs ?? d.jobs.length} active jobs shown, read from QSYS2.ACTIVE_JOB_INFO. CPU is the share of capacity used since the previous collection.`,
    mount(el) {
      el.innerHTML = `<div class="bar-row"><label class="search">${icon('search', 16)}<span class="sr">Search jobs</span><input id="job-q" type="search" placeholder="Search job, number, user or program" autocomplete="off" value="${esc(S.q)}"><kbd class="key-hint" aria-hidden="true">/</kbd></label><label class="popup"><span class="sr">Subsystem</span><select id="job-sbs"></select></label><div id="job-types"></div></div><div class="job-insights" id="job-insights"></div><p class="results" id="job-results" aria-live="polite"></p><section class="card"><div id="job-table"></div></section>`;
      $('#job-q').addEventListener('input', (e) => { S.q = e.target.value; render(); });
      $('#job-sbs').addEventListener('change', (e) => { S.jobSbs = e.target.value; render(); });
      el.addEventListener('click', (e) => { if (e.target.closest('[data-job-clear]')) { S.q = ''; S.jobSbs = ''; S.type = 'all'; remember('type', S.type); $('#job-q').value = ''; render(); } });
      el.addEventListener('click', (e) => {
        const t = e.target.closest('#job-seg [data-k]');
        if (t) { S.type = t.dataset.k; remember('type', S.type); render(); return; }
        const b = e.target.closest('[data-sort]'); if (!b) return;
        const k = b.dataset.sort;
        S.sort = S.sort.key === k ? { key: k, dir: -S.sort.dir } : { key: k, dir: ['name', 'subsystem', 'type', 'function', 'status'].includes(k) ? 1 : -1 };
        remember('sort', S.sort); render(); $(`[data-sort="${k}"]`)?.focus();
      });
    },
    update(d) {
      const count = (k) => (k === 'all' ? d.jobs.length : JOB_STATUS_FILTERS.has(k) ? d.jobs.filter((j) => j.status === k).length : d.jobs.filter((j) => j.type === k).length);
      patch($('#job-types'), segmented('job-seg', TYPE_FILTERS.map(([k, l]) => [k, `${l} ${count(k)}`]), S.type, 'Job type'));
      const q = S.q.trim().toLowerCase();
      const sbsList = [...new Set(d.jobs.map((j) => j.subsystem).filter(Boolean))].sort();
      if (S.jobSbs && !sbsList.includes(S.jobSbs)) S.jobSbs = '';
      const sbsHtml = `<option value="">All subsystems</option>${sbsList.map((x) => `<option value="${esc(x)}" ${x === S.jobSbs ? 'selected' : ''}>${esc(x)} (${d.jobs.filter((j) => j.subsystem === x).length})</option>`).join('')}`;
      if ($('#job-sbs').dataset.h !== sbsHtml) { $('#job-sbs').innerHTML = sbsHtml; $('#job-sbs').dataset.h = sbsHtml; }
      const jobs = d.jobs.filter((j) => {
        if (JOB_STATUS_FILTERS.has(S.type) ? j.status !== S.type : S.type !== 'all' && j.type !== S.type) return false;
        if (S.jobSbs && j.subsystem !== S.jobSbs) return false;
        return !q || [j.name, j.user, j.number, j.subsystem, j.function, j.status].some((v) => String(v || '').toLowerCase().includes(q));
      });
      const { key, dir } = S.sort;
      // Jobs stopped on a message need a person, so they stay on top whatever the sort.
      // A figure with no reading (null) sorts as the lowest.
      const isNum = (v) => typeof v === 'number' || v == null;
      jobs.sort((a, b) => (Number(b.status === 'MSGW') - Number(a.status === 'MSGW')) || (isNum(a[key]) && isNum(b[key]) ? (a[key] ?? -1) - (b[key] ?? -1) : String(a[key]).localeCompare(String(b[key]))) * dir);
      patch($('#job-insights'), jobInsights(d.jobs));
      const filtered = q || S.jobSbs || S.type !== 'all';
      patch($('#job-results'), filtered ? `Showing ${n0(jobs.length)} of ${n0(d.jobs.length)} <button type="button" class="linklike" data-job-clear>Clear filters</button>` : '');
      patch($('#job-table'), failedPart(d, 'jobs') ? noData(d, 'jobs') : jobTable(jobs));
    },
  },

  messages: {
    title: () => 'Operator messages',
    subtitle: () => 'QSYSOPR, read from QSYS2.MESSAGE_QUEUE_INFO. Lookout for i only reads messages; answer them with WRKMSG QSYSOPR or in Navigator for i.',
    mount(el) {
      el.innerHTML = `<div class="grid"><section class="card s12"><div class="card-head"><h2>Waiting for a reply</h2><p id="msg-w-n"></p></div><div id="msg-w"></div></section>
        <section class="card s12"><div class="card-head"><h2>Recent messages</h2><p id="msg-r-n"></p></div><div id="msg-r"></div></section></div>`;
    },
    update(d) {
      const row = (m) => {
        const st = m.needsReply ? 'critical' : m.severity >= 40 ? 'warning' : 'info';
        // The replies the message accepts, as IBM i prints them at the end of the text: (C I), (H I G C).
        const rep = m.needsReply ? /\(([A-Z0-9](?: [A-Z0-9])*)\)\s*$/.exec(m.text || '') : null;
        const replies = rep ? `<span class="replies" title="Valid replies">${rep[1].split(' ').map((r) => `<kbd>${esc(r)}</kbd>`).join('')}</span>` : '';
        const kind = m.needsReply ? `<span class="tag need">Reply needed</span>` : '';
        return `<div class="msg${m.needsReply ? ' inq' : ''}" data-insp="msg:${esc(m.key)}">${glyph(st)}<span class="id">${esc(m.id)}</span><p>${esc(m.text)}</p><time datetime="${esc(new Date(m.time).toISOString())}" title="${esc(new Date(m.time).toLocaleString())}">${esc(ago(m.time))}</time>
          <p class="meta">${kind}<span class="sev" title="Message severity">Sev ${esc(m.severity)}</span><span>${esc(m.type.toLowerCase())} from <span class="mono">${esc(m.fromJob)}</span></span>${replies}</p></div>`;
      };
      const w = d.messages.filter((m) => m.needsReply).sort((a, b) => b.time - a.time);
      const r = d.messages.filter((m) => !m.needsReply).sort((a, b) => b.time - a.time);
      const qn = d.messages[0]?.queue || 'QSYS/QSYSOPR';
      patch($('#msg-w-n'), `<span class="mono">${esc(qn)}</span>${w.length ? ` · ${w.length} ${w.length === 1 ? 'message' : 'messages'}` : ''}`);
      patch($('#msg-r-n'), `<span class="mono">${esc(qn)}</span> · ${r.length} ${r.length === 1 ? 'message' : 'messages'}`);
      if (failedPart(d, 'messages')) {
        // A refused query is not an empty queue: say so, rather than "No replies needed".
        patch($('#msg-w-n'), `<span class="mono">${esc(qn)}</span>`); patch($('#msg-r-n'), `<span class="mono">${esc(qn)}</span>`);
        patch($('#msg-w'), noData(d, 'messages')); patch($('#msg-r'), '');
        return;
      }
      patch($('#msg-w'), w.length ? w.map(row).join('') : empty('ok', 'No replies needed', 'No job is waiting on the operator.'));
      patch($('#msg-r'), r.length ? r.map(row).join('') : empty('info', 'The queue is empty', 'New messages in QSYSOPR show up here.'));
    },
  },

  storage: {
    title: () => 'Storage',
    subtitle: () => 'System ASP and disk units, read from QSYS2.SYSTEM_STATUS and QSYS2.SYSDISKSTAT.',
    mount(el) {
      el.innerHTML = `<div class="grid"><section class="card s12" id="st-asp"></section><section class="card s12"><div class="card-head"><h2>Disk units</h2><p id="st-n"></p></div><div id="st-units"></div></section></div>`;
    },
    update(d) {
      const s = d.status, l = level(s.aspUsedPct, THRESHOLDS.asp);
      patch($('#st-asp'), `<div class="card-head"><h2>System ASP</h2><p>Warning at ${THRESHOLDS.asp[0]}%, critical at ${THRESHOLDS.asp[1]}%</p></div>
        <div class="asp-row"><div class="figure"><b>${esc(pct(s.aspUsedPct))}</b><small>used</small></div>
          <dl class="asp-facts"><div><dt>Used</dt><dd>${esc(gb(s.aspTotalGB * s.aspUsedPct / 100))}</dd></div><div><dt>Free</dt><dd>${esc(gb(s.aspTotalGB * (1 - s.aspUsedPct / 100)))}</dd></div><div><dt>Total</dt><dd>${esc(gb(s.aspTotalGB))}</dd></div></dl></div>
        <div class="th-meter">${meter(s.aspUsedPct, l === 'ok' ? '' : l, true)}${THRESHOLDS.asp.map((t, k) => `<span class="th ${k ? 'crit' : 'warn'}" style="left:${t}%"><span>${t}%</span></span>`).join('')}</div>
        <p class="asp-verdict">${badge(l, l === 'ok' ? 'Under the threshold' : l === 'warning' ? 'Over the warning threshold' : 'Over the critical threshold')}<span>${l === 'ok' ? `${esc(pct(THRESHOLDS.asp[0] - s.aspUsedPct))} below the warning line.` : l === 'warning' ? `${esc(gb(s.aspTotalGB * (THRESHOLDS.asp[1] - s.aspUsedPct) / 100))} left before the critical line at ${THRESHOLDS.asp[1]}%.` : 'Free space now, before jobs fail to allocate storage.'} <a href="#capacity">See the forecast</a></span></p>`);
      const units = [...d.disks].sort((a, b) => a.asp - b.asp || a.unit - b.unit);
      const over = units.filter((u) => u.pctUsed >= THRESHOLDS.disk[0]).length;
      $('#st-n').textContent = `${units.length} units · ${over ? `${over} over ${THRESHOLDS.disk[0]}%` : `all under ${THRESHOLDS.disk[0]}%`}`;
      patch($('#st-units'), `<div class="scroll"><table class="stack"><thead><tr><th>Unit</th><th>ASP</th><th>Resource</th><th>Type</th><th class="num">Capacity</th><th>Used</th><th class="num">Busy</th></tr></thead><tbody>
        ${units.map((u) => { const ul = level(u.pctUsed, THRESHOLDS.disk); return `<tr data-insp="disk:${esc(u.unit)}"><td><button type="button" class="row-open" data-insp="disk:${esc(u.unit)}" aria-haspopup="dialog">${esc(u.unit)}</button></td><td>${esc(u.asp)}</td><td class="mono">${esc(u.resource)}</td><td class="mono">${esc(u.type)}</td><td class="num">${esc(gb(u.capacityGB))}</td>
        <td><div class="bar-cell">${meter(u.pctUsed, ul === 'ok' ? '' : ul)}<span class="num">${esc(pct(u.pctUsed))}</span></div></td><td class="num">${esc(pct(u.busyPct))}</td></tr>`; }).join('')}</tbody></table></div>`);
    },
  },

  work: {
    title: () => 'Subsystems and queues',
    subtitle: () => 'Read from QSYS2.SUBSYSTEM_INFO and QSYS2.JOB_QUEUE_INFO.',
    mount(el) {
      el.innerHTML = `<div class="grid"><section class="card s6"><div class="card-head"><h2>Subsystems</h2><div id="wk-s-f"></div></div><p class="card-note" id="wk-s-n"></p><div id="wk-s"></div></section>
        <section class="card s6"><div class="card-head"><h2>Job queues</h2><div id="wk-q-f"></div></div><p class="card-note">A held queue with jobs waiting raises an alert.</p><div id="wk-q"></div></section></div>`;
      S.wkF ??= { s: 'all', q: 'all' };
      el.addEventListener('click', (e) => {
        const b = e.target.closest('#wk-s-seg [data-k], #wk-q-seg [data-k]'); if (!b) return;
        S.wkF[b.closest('#wk-s-seg') ? 's' : 'q'] = b.dataset.k; render();
      });
    },
    update(d) {
      const F = S.wkF;
      const act = d.subsystems.filter((s) => s.status === 'ACTIVE').length, ina = d.subsystems.length - act;
      const held = d.jobQueues.filter((q) => q.status === 'HELD').length, wait = d.jobQueues.filter((q) => q.waiting > 0).length;
      patch($('#wk-s-f'), segmented('wk-s-seg', [['all', `All ${d.subsystems.length}`], ['active', `Active ${act}`], ['inactive', `Inactive ${ina}`]], F.s, 'Subsystem status'));
      patch($('#wk-q-f'), segmented('wk-q-seg', [['all', `All ${d.jobQueues.length}`], ['held', `Held ${held}`], ['waiting', `Jobs waiting ${wait}`]], F.q, 'Job queue status'));
      const ctl = d.system?.controllingSubsystem;
      $('#wk-s-n').textContent = `${act} of ${d.subsystems.length} active.${ctl ? ` Controlling subsystem ${ctl} (QCTLSBSD).` : ''} Each subsystem lists the job queues it serves.`;
      const sbs = d.subsystems.filter((s) => F.s === 'all' || (F.s === 'active') === (s.status === 'ACTIVE'));
      // The IBM i names a queue's subsystem only while that subsystem is active and serves it.
      const servedBy = (q, s) => q.subsystem === s.name && (!q.subsystemLibrary || q.subsystemLibrary === s.library);
      // A subsystem with the queues it takes work from, and any of them held: the relationship an operator
      // otherwise reads off WRKSBSD and WRKJOBQ separately.
      patch($('#wk-s'), sbs.length ? `<div class="list">${sbs.map((s) => {
        const qs = s.status === 'ACTIVE' ? d.jobQueues.filter((q) => servedBy(q, s)) : [];
        const qline = qs.length ? `<p class="sub rel">Queues ${qs.map((q) => `<span class="mono${q.status === 'HELD' ? ' held' : ''}">${esc(q.library)}/${esc(q.name)}${q.status === 'HELD' ? ' (held)' : ''}</span>`).join(', ')}</p>` : '';
        return `<div data-insp="sbs:${esc(s.library)}/${esc(s.name)}"><div class="grow"><p class="title mono">${esc(s.library)}/${esc(s.name)}</p><p class="sub">${s.status === 'ACTIVE' ? `${s.active} active ${s.active === 1 ? 'job' : 'jobs'}${s.max ? `, maximum ${s.max}` : ''}` : 'Not started'}</p>${qline}</div>${s.status === 'ACTIVE' ? badge('ok', 'Active') : badge('pending', 'Inactive')}</div>`;
      }).join('')}</div>` : empty('info', 'None in this filter', 'Choose All to see every subsystem.'));
      if (failedPart(d, 'subsystems')) { patch($('#wk-s'), noData(d, 'subsystems')); patch($('#wk-s-f'), ''); $('#wk-s-n').textContent = ''; }
      const jq = d.jobQueues.filter((q) => F.q === 'all' || (F.q === 'held' ? q.status === 'HELD' : q.waiting > 0));
      patch($('#wk-q'), jq.length ? `<div class="list">${jq.map((q) => {
        const srv = q.subsystem ? `, served by <span class="mono">${q.subsystemLibrary ? `${esc(q.subsystemLibrary)}/` : ''}${esc(q.subsystem)}</span>` : ', <span class="warn-text">no active subsystem serves it</span>';
        return `<div data-insp="jobq:${esc(q.library)}/${esc(q.name)}"><div class="grow"><p class="title mono">${esc(q.library)}/${esc(q.name)}</p><p class="sub">${esc(n0(q.waiting))} waiting${srv}</p></div>${q.status === 'HELD' ? badge(q.waiting ? 'warning' : 'pending', 'Held') : badge('ok', 'Released')}</div>`;
      }).join('')}</div>` : empty('ok', 'None in this filter', F.q === 'held' ? 'No job queue is held.' : 'No jobs are waiting in any queue.'));
      if (failedPart(d, 'jobQueues')) { patch($('#wk-q'), noData(d, 'jobQueues')); patch($('#wk-q-f'), ''); }
    },
  },
};
