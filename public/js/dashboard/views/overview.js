// Overview: the one page that says whether the IBM i is all right.
import { $, THRESHOLDS, ago, aspForecast, esc, gb, glyph, icon, level, n0, n1, pct, span } from '../../util.js';
import { patch } from '../patch.js';
import { sparkline } from '../../charts.js';
import { ENV_NAMES, alertRow, empty, envOf, failedPart, groupBlocked, jobId, levelColor, meter } from '../shared.js';
import { PART_LABELS } from '../../ibmi.js';
import { S } from '../state.js';
import { requiredSubsystems } from '../../rules.js';

export const views = {
  overview: {
    title: () => 'Overview',
    subtitle: (d) => [ENV_NAMES[envOf(d)] || envOf(d), d.system.name, d.system.release, d.system.model, d.system.cpus ? `${d.system.cpus} processors` : null, d.system.mainStorageGB ? `${gb(d.system.mainStorageGB)} memory` : null].filter(Boolean).join(' · '),
    mount(el) {
      // Two bands, then two columns. Top: how the machine is doing (resources) beside what is blocked on a
      // person (blockers). Below: the triage feed on the left, context for it on the right. The blockers and
      // tabs filter the feed in place; every row still links to the view where it is fixed.
      el.innerHTML = `<div class="grid ov">
        <section class="health s12" aria-labelledby="ov-h-health"><h2 class="group-label" id="ov-h-health">Resource health</h2><div class="health-cells" id="ov-health"></div></section>
        <section class="card feed s8" aria-labelledby="ov-h-feed">
          <div class="card-head"><h2 id="ov-h-feed">Needs attention</h2><div class="segmented sm" id="ov-sev" role="group" aria-label="Severity"></div></div>
          <div class="blocker-chips" id="ov-blockers" role="group" aria-label="Blocked on a person"></div>
          <div id="ov-filter"></div><div id="ov-alerts"></div>
          <div class="sub-head"><h3>Subsystems and job queues</h3><a href="#work">All${icon('chevron', 14)}</a></div><ul class="work-mini" id="ov-work"></ul>
        </section>
        <aside class="card context s4" aria-label="Context">
          <div class="card-head"><h2>Using the most CPU now</h2><a href="#jobs?type=all">All jobs${icon('chevron', 14)}</a></div><ul class="consumers" id="ov-top"></ul>
        </aside>
      </div>`;
      S.ovFilter ??= { sev: 'all', cat: null };
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ov-sev], [data-ov-cat], [data-ov-clear]');
        if (!b) return;
        if (b.dataset.ovSev) S.ovFilter.sev = b.dataset.ovSev;
        if (b.dataset.ovCat) S.ovFilter.cat = S.ovFilter.cat === b.dataset.ovCat ? null : b.dataset.ovCat;
        if (b.dataset.ovClear != null) S.ovFilter = { sev: 'all', cat: null };
        views.overview.update(S.data);
        if (b.dataset.ovCat) $('#ov-h-feed')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    },
    update(d) {
      const st = d.status, sys = d.system, F = S.ovFilter;
      const firing = d.alerts.firing, problems = groupBlocked(firing);
      const cpuL = level(st.cpuPct, THRESHOLDS.cpu), aspL = level(st.aspUsedPct, THRESHOLDS.asp);

      // ---- Resource health: CPU with its own 10-minute trace, ASP with its threshold, active jobs explained.
      const hist = d.cpuHistory, vs = hist.map((p) => p.v);
      const avg = vs.reduce((a, v) => a + v, 0) / (vs.length || 1), peak = Math.max(0, ...vs);
      const thTop = ((2 + (1 - THRESHOLDS.cpu[1] / 100) * 26) / 30) * 100; // where 85% sits in the sparkline's 30-unit box
      const free = st.aspTotalGB * (1 - st.aspUsedPct / 100);
      const other = Math.max(0, st.activeJobs - (st.batchRunning ?? 0) - (st.interactiveJobs ?? 0));
      // The ASP's last 24 hours, and a forecast only when the readings support one (same fit as Capacity).
      const aspPts = (S.ovHistory?.points || []).map((p) => ({ t: p.t, v: p.asp })).filter((p) => p.v != null);
      let aspTrend = '';
      if (aspPts.length >= 12) {
        const f = aspForecast(aspPts, [THRESHOLDS.asp[1]]);
        const r = f?.thresholds[THRESHOLDS.asp[1]];
        const lo = Math.floor(Math.min(...aspPts.map((p) => p.v)) - 0.5), hi = Math.ceil(Math.max(...aspPts.map((p) => p.v)) + 0.5);
        const note = !f ? '' : r?.reached ? `Over ${THRESHOLDS.asp[1]}%` : !Number.isFinite(r?.days) ? 'Holding steady' : r.days > 365 ? `${THRESHOLDS.asp[1]}% in over a year` : `${THRESHOLDS.asp[1]}% in about ${r.days < 2 ? `${Math.round(r.days * 24)} h` : `${Math.round(r.days)} days`}`;
        aspTrend = `<span class="asp-trend" role="img" aria-label="System ASP over the last 24 hours${note ? `. ${note}, from the last 24 hours` : ''}">${sparkline(aspPts, aspL === 'ok' ? 'var(--chart-1)' : levelColor(aspL), { min: lo, max: hi })}</span><span class="kpi-cap trend-note">24 h trend${note ? ` · ${esc(note)}` : ''}</span>`;
      }
      const bar = (v, tick, lvl) => `<span class="kpi-bar ${lvl}"><i style="width:${Math.max(0, Math.min(100, v)).toFixed(1)}%"></i><span class="kpi-tick" style="left:${tick}%"></span></span>`;
      patch($('#ov-health'), `
        <a class="kpi cpu ${cpuL}" href="#trends">
          <span class="kpi-label">CPU${cpuL !== 'ok' ? glyph(cpuL, 14) : ''}${hist.length > 1 ? `<span class="kpi-aside">last ${esc(span(hist.at(-1).t - hist[0].t))}</span>` : ''}</span>
          <span class="kpi-row"><b class="kpi-val">${esc(n1(st.cpuPct))}${st.cpuPct == null ? '' : '<small>%</small>'}</b><span class="kpi-cap">${st.cpuPct == null && !vs.length ? 'measuring the first interval' : `avg ${esc(pct(vs.length ? avg : null))} · peak ${esc(pct(vs.length ? peak : null))}`}</span></span>
          <span class="cpu-trace" role="img" aria-label="CPU over the last 10 minutes: average ${esc(pct(avg))}, peak ${esc(pct(peak))}, alert at ${THRESHOLDS.cpu[1]}%">${sparkline(hist, cpuL === 'ok' ? 'var(--chart-1)' : levelColor(cpuL), { min: 0, max: 100 })}<span class="trace-th" style="top:${thTop.toFixed(1)}%"><span>${THRESHOLDS.cpu[1]}%</span></span></span>
          <span class="kpi-cap">${esc(sys.cpus)} processors · alert at ${THRESHOLDS.cpu[1]}%</span>
        </a>
        <a class="kpi ${aspL}" href="#capacity">
          <span class="kpi-label">System ASP${aspL !== 'ok' ? glyph(aspL, 14) : ''}</span>
          <span class="kpi-row"><b class="kpi-val">${esc(n1(st.aspUsedPct))}<small>%</small></b></span>
          ${bar(st.aspUsedPct, THRESHOLDS.asp[0], aspL)}
          <span class="kpi-cap">${esc(gb(free))} free of ${esc(gb(st.aspTotalGB))}</span>
          <span class="kpi-cap">warn ${THRESHOLDS.asp[0]}% · critical ${THRESHOLDS.asp[1]}%</span>
          ${aspTrend}
        </a>
        <a class="kpi" href="#jobs?type=all">
          <span class="kpi-label">Active jobs</span>
          <span class="kpi-row"><b class="kpi-val">${esc(n0(st.activeJobs))}</b></span>
          <span class="jobs-mix" aria-hidden="true"><i class="b" style="flex:${st.batchRunning ?? 0}"></i><i class="n" style="flex:${st.interactiveJobs ?? 0}"></i><i class="o" style="flex:${other}"></i></span>
          <span class="kpi-cap"><i class="sw b"></i><b>${esc(n0(st.batchRunning))}</b> batch · <i class="sw n"></i><b>${esc(n0(st.interactiveJobs))}</b> interactive</span>
          <span class="kpi-cap"><i class="sw o"></i><b>${esc(n0(other))}</b> system and server</span>
        </a>`);

      // ---- Blockers: things only a person can clear. Each filters the feed below.
      const msgwJobs = d.jobs.filter((j) => j.status === 'MSGW');
      const waiting = d.messages.filter((m) => m.needsReply).sort((a, b) => a.time - b.time);
      const held = d.jobQueues.filter((q) => q.status === 'HELD' && q.waiting > 0);
      // A part whose query failed has no count (a dash), not 0: "Nothing to answer" would be a guess.
      const unread = (part) => (failedPart(d, part) ? `No data: ${PART_LABELS[part]} could not be read. See Collector health.` : null);
      const blockers = [
        { cat: 'replies', n: unread('messages') ? null : waiting.length, label: 'Replies waiting', lvl: 'critical', ctx: unread('messages') || (waiting.length ? `Oldest ${waiting[0].id}, ${ago(waiting[0].time).replace(/ ago$/, '')}` : 'Nothing to answer') },
        { cat: 'msgw', n: unread('jobs') ? null : msgwJobs.length, label: 'Jobs in MSGW', lvl: 'warning', ctx: unread('jobs') || (msgwJobs.length ? msgwJobs.slice(0, 2).map((j) => j.name).join(', ') + (msgwJobs.length > 2 ? ` +${msgwJobs.length - 2}` : '') : 'None stopped') },
        { cat: 'queues', n: unread('jobQueues') ? null : held.length, label: 'Held job queues', lvl: 'warning', ctx: unread('jobQueues') || (held.length ? `${held[0].name}, ${n0(held[0].waiting)} waiting` : 'All released') },
      ];
      // Shown as filters on the Needs attention list: the same items, counted, one tap to see only them.
      patch($('#ov-blockers'), `<span class="bc-label">Blocked on a person</span>` + blockers.map((b) => `<button type="button" class="bchip ${b.n ? b.lvl : b.n == null ? 'nodata' : 'ok'}" data-ov-cat="${b.cat}" aria-pressed="${F.cat === b.cat}" title="${esc(b.ctx)}" ${b.n ? '' : 'disabled'}><b>${esc(n0(b.n))}</b>${esc(b.label)}</button>`).join(''));

      // ---- Feed: severity tabs and the blocker filter.
      const CAT = { replies: ['IBMiInquiryWaiting'], msgw: ['IBMiJobInMSGW'], queues: ['IBMiJobQueueHeld'] };
      // Counts are of problems, as listed: an inquiry and the alerts it sets off are one.
      const nCrit = problems.filter((a) => a.severity === 'critical').length;
      $('#ov-sev').hidden = !firing.length; // nothing to filter when all is clear
      patch($('#ov-sev'), [['all', `All ${problems.length}`], ['critical', `Critical ${nCrit}`], ['warning', `Warnings ${problems.length - nCrit}`]]
        .map(([k, l]) => `<button type="button" data-ov-sev="${k}" aria-pressed="${F.sev === k}">${esc(l)}</button>`).join(''));
      // A blocker filter shows its own alerts, folded or not; otherwise one row per problem.
      const grouped = (F.cat ? firing.filter((a) => CAT[F.cat].includes(a.name)) : problems).filter((a) => F.sev === 'all' || a.severity === F.sev);
      const catLabel = blockers.find((b) => b.cat === F.cat)?.label;
      patch($('#ov-filter'), F.cat ? `<p class="filter-chip">Showing ${esc(catLabel)} <button type="button" class="linklike" data-ov-clear>Show all</button></p>` : '');
      patch($('#ov-alerts'), grouped.length
        ? `<ul class="list attention">${grouped.slice(0, 6).map((a) => alertRow(a, true)).join('')}</ul>${grouped.length > 6 ? `<p class="note"><a href="#alerts">${grouped.length - 6} more on the Alerts page</a></p>` : ''}`
        : firing.length ? `<p class="note feed-empty">Nothing in this filter. <button type="button" class="linklike" data-ov-clear>Show all ${problems.length}</button></p>`
          : empty('ok', 'All clear', `No alerts are firing on ${sys.name}.`));

      // ---- Subsystems and queues an operator watches, plus anything not in its normal state.
      // The subsystems this system needs (QBATCH and QINTER only when QCTL is the controller), the
      // controlling subsystem, and the shop's own subsystems (outside QSYS and QGPL) that are not
      // running. IBM ships many that are normally left inactive (QSNADS, QFNC ...), so those don't show.
      // Anything not running comes first.
      const need = new Set(requiredSubsystems(d));
      const ctl = d.system?.controllingSubsystem?.split('/').pop() || (d.subsystems.some((x) => x.name === 'QBASE' && x.status === 'ACTIVE') ? 'QBASE' : 'QCTL');
      const sbs = d.subsystems.filter((x) => need.has(x.name) || (x.name === ctl && x.library === 'QSYS')
        || (x.status !== 'ACTIVE' && !['QSYS', 'QGPL'].includes(x.library)))
        .sort((a, b) => Number(a.status === 'ACTIVE') - Number(b.status === 'ACTIVE'));
      const jq = d.jobQueues.filter((q) => q.status === 'HELD' || q.waiting > 0);
      patch($('#ov-work'), [
        ...jq.map((q) => ({ name: q.name, lib: q.library, kind: 'Job queue', ok: q.status !== 'HELD', st: q.status === 'HELD' ? 'Held' : 'Released', detail: `${n0(q.waiting)} waiting` })),
        ...sbs.map((x) => ({ name: x.name, lib: x.library, kind: 'Subsystem', ok: x.status === 'ACTIVE', st: x.status === 'ACTIVE' ? 'Active' : 'Inactive', detail: `${n0(x.active)} ${x.active === 1 ? 'job' : 'jobs'}` })),
      ].slice(0, 5).map((r) => `<li data-row="${esc(r.kind)} ${esc(r.lib)}/${esc(r.name)}"><a href="#work"><span class="mono">${esc(r.name)}</span><span class="wm-kind">${esc(r.kind)} · ${esc(r.lib)}</span><span class="wm-detail">${esc(r.detail)}</span>${r.ok ? `<span class="wm-st">${esc(r.st)}</span>` : `<span class="tag off">${esc(r.st)}</span>`}</a></li>`).join(''));

      // ---- Top CPU, rolled up: many copies of one server job read as one line with a count.
      const groups = new Map();
      for (const j of d.jobs) {
        const g = groups.get(j.name) || { name: j.name, jobs: [], cpu: 0 };
        g.jobs.push(j); if (j.cpuPct != null) g.cpu += j.cpuPct; else g.unread = (g.unread || 0) + 1; groups.set(j.name, g);
      }
      const top = [...groups.values()].sort((a, b) => b.cpu - a.cpu).slice(0, 5);
      const max = Math.max(1, top[0]?.cpu || 0);
      patch($('#ov-top'), top.map((g) => {
        const j = g.jobs[0], many = g.jobs.length > 1;
        const users = [...new Set(g.jobs.map((x) => x.user))];
        const meta = many ? `${j.subsystem || 'no subsystem'} · ${g.jobs.length} jobs · ${users.length === 1 ? users[0] : `${users.length} users`}`
          : `${j.subsystem || 'no subsystem'} · ${j.user}${j.number ? ` · ${j.number}` : ''}`;
        const insp = many ? '' : ` data-insp="job:${esc(jobId(j))}"`;
        return `<li data-row="${esc(g.name)}"><a href="#jobs?q=${encodeURIComponent(g.name)}"${insp} title="${many ? `Show the ${g.jobs.length} ${esc(g.name)} jobs` : 'Open this job'}"><span class="rank">${top.indexOf(g) + 1}</span>
          <span class="who"><b class="mono">${esc(g.name)}${many ? ` <span class="times">×${g.jobs.length}</span>` : ''}${!many && (j.status === 'MSGW' || j.status === 'LCKW') ? ` <span class="tag ${j.status === 'MSGW' ? 'crit' : 'warn'} st">${esc(j.status)}</span>` : ''}</b><span>${esc(meta)}</span></span>
          <span class="bar-cell">${meter((g.cpu / max) * 100)}<span class="num">${esc(pct(g.unread === g.jobs.length ? null : g.cpu))}</span></span></a></li>`;
      }).join(''));

    },
  },
};
