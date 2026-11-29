import { createDemo } from './demo.js';

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const n1 = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (v) => `${n1.format(v ?? 0)}%`;
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const mb = (v) => (v >= 1024 ? `${n1.format(v / 1024)} GB` : `${n0.format(v)} MB`);
const gb = (v) => (v >= 1024 ? `${n1.format(v / 1024)} TB` : `${n0.format(v)} GB`);
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} min ago` : new Date(t).toLocaleString();
};
const cpuTime = (ms) => {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${n1.format(ms / 1000)} s`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} m` : `${m} m ${String(s % 60).padStart(2, '0')} s`;
};

const THRESHOLDS = { cpu: [70, 85], asp: [80, 90], disk: [85, 92] };
const level = (v, [w, c]) => (v >= c ? 'crit' : v >= w ? 'warn' : 'good');

const ICONS = {
  good: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M4.8 8.2l2.1 2.1 4.3-4.5" fill="none" stroke="var(--panel)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warn: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.2l7 13H1z" fill="currentColor"/><path d="M8 6v3.6" stroke="var(--panel)" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="11.8" r="1" fill="var(--panel)"/></svg>',
  crit: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.1 1h5.8L15 5.1v5.8L10.9 15H5.1L1 10.9V5.1z" fill="currentColor"/><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" stroke="var(--panel)" stroke-width="1.8" stroke-linecap="round"/></svg>',
  muted: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
};
const state_ = (lvl, label) => `<span class="state ic-${lvl}">${ICONS[lvl]}<span style="color:var(--ink)">${esc(label)}</span></span>`;
const LEVEL_WORD = { good: 'Normal', warn: 'Elevated', crit: 'High' };

const JOB_TYPES = {
  BCH: 'Batch', BCI: 'Batch immediate', INT: 'Interactive', PJ: 'Prestart', ASJ: 'Autostart',
  SBS: 'Subsystem monitor', SYS: 'System', RDR: 'Spool reader', WTR: 'Spool writer', PDJ: 'Print driver',
};
const TYPE_FILTERS = [
  ['all', 'All'], ['BCH', 'Batch'], ['INT', 'Interactive'], ['PJ', 'Prestart'], ['SYS', 'System'], ['MSGW', 'Waiting on a message'],
];
const VIEW_TITLES = { overview: 'Overview', jobs: 'Active jobs', messages: 'Operator messages', storage: 'Storage', work: 'Subsystems and queues' };

// ---------- state ----------
const store = (() => { try { return window.localStorage; } catch { return null; } })();
const remember = (k, v) => { try { store?.setItem(`lookout:${k}`, JSON.stringify(v)); } catch {} };
const recall = (k, d) => { try { const v = store?.getItem(`lookout:${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } };

const S = {
  view: 'overview',
  data: null,
  liveAvailable: true,
  everLive: false,
  error: null,
  paused: false,
  interval: recall('interval', 5000),
  timer: null,
  sort: recall('sort', { key: 'cpuPct', dir: -1 }),
  q: '',
  type: recall('type', 'all'),
  hoverIndex: null,
};
const demo = createDemo();

// ---------- data ----------
async function getSnapshot() {
  if (S.liveAvailable) {
    let res = null;
    try { res = await fetch('api/snapshot', { cache: 'no-store', headers: { accept: 'application/json' } }); } catch { res = null; }
    const isJson = res && (res.headers.get('content-type') || '').includes('application/json');
    // A 404 means there is no Lookout server here (static hosting), even if the host answers in JSON.
    if (isJson && res.status !== 404) {
      const body = await res.json().catch(() => ({}));
      if (res.ok) { S.everLive = true; return body; }
      if (typeof body.error === 'string') throw new Error(body.error);
      if (S.everLive) throw new Error(`The monitor server answered ${res.status}.`);
    }
    if (S.everLive) throw new Error('The monitor server is not responding. Check that it is still running.');
    S.liveAvailable = false; // static hosting: no API, fall back to demo data
  }
  return demo.snapshot();
}

async function tick() {
  clearTimeout(S.timer);
  try {
    S.data = await getSnapshot();
    S.error = null;
  } catch (e) {
    S.error = e.message;
  }
  render();
  if (!S.paused) S.timer = setTimeout(tick, S.interval);
}

// ---------- derived ----------
function attention(d) {
  const items = [];
  const replyJobs = new Set();
  for (const m of d.messages.filter((m) => m.needsReply)) {
    replyJobs.add(m.fromJob);
    items.push({ lvl: 'crit', title: `${m.id} is waiting for a reply`, detail: `${m.text} — from ${m.fromJob}`, view: 'messages' });
  }
  for (const j of d.jobs.filter((j) => j.status === 'MSGW')) {
    const id = `${j.number}/${j.user}/${j.name}`;
    if (!replyJobs.has(id)) items.push({ lvl: 'warn', title: `${j.name} is stopped on a message`, detail: `${id} in ${j.subsystem || 'no subsystem'}`, view: 'jobs' });
  }
  const s = d.status;
  const cpuL = level(s.cpuPct, THRESHOLDS.cpu);
  if (cpuL !== 'good') items.push({ lvl: cpuL, title: `CPU is at ${pct(s.cpuPct)}`, detail: `Above the ${THRESHOLDS.cpu[cpuL === 'crit' ? 1 : 0]}% threshold.`, view: 'jobs' });
  const aspL = level(s.aspUsedPct, THRESHOLDS.asp);
  if (aspL !== 'good') items.push({ lvl: aspL, title: `System ASP is ${pct(s.aspUsedPct)} full`, detail: `${gb(s.aspTotalGB * (1 - s.aspUsedPct / 100))} free of ${gb(s.aspTotalGB)}.`, view: 'storage' });
  for (const u of d.disks.filter((u) => level(u.pctUsed, THRESHOLDS.disk) !== 'good')) {
    items.push({ lvl: level(u.pctUsed, THRESHOLDS.disk), title: `Disk unit ${u.unit} is ${pct(u.pctUsed)} full`, detail: `${u.resource} in ASP ${u.asp}.`, view: 'storage' });
  }
  for (const q of d.jobQueues.filter((q) => q.status === 'HELD' && q.waiting > 0)) {
    items.push({ lvl: 'warn', title: `Job queue ${q.name} is held`, detail: `${q.waiting} ${q.waiting === 1 ? 'job is' : 'jobs are'} waiting in ${q.library}/${q.name}.`, view: 'work' });
  }
  const rank = { crit: 0, warn: 1 };
  return items.sort((a, b) => rank[a.lvl] - rank[b.lvl]);
}

// ---------- chart ----------
function drawTrace(fig) {
  const d = S.data;
  if (!fig || !d) return;
  const pts = d.cpuHistory;
  const W = fig.clientWidth, H = fig.clientHeight;
  if (!W || !H || pts.length < 2) return;
  const narrow = W < 520;
  const m = { l: 0, r: narrow ? 30 : 40, t: 10, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = (t) => m.l + ((t - t0) / (t1 - t0 || 1)) * iw;
  const y = (v) => m.t + ih - (Math.min(v, 100) / 100) * ih;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = `${line}L${x(t1).toFixed(1)},${y(0)}L${x(t0).toFixed(1)},${y(0)}Z`;
  const grid = [0, 25, 50, 75, 100].map((v) =>
    `<line class="gridline" x1="${m.l}" x2="${m.l + iw}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${W}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('');
  const nTicks = narrow ? 2 : 4;
  const ticks = Array.from({ length: nTicks + 1 }, (_, i) => t0 + ((t1 - t0) * i) / nTicks).map((t, i) =>
    `<text class="axis" x="${x(t)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === nTicks ? 'end' : 'middle'}">${i === nTicks ? 'Now' : hm(t)}</text>`).join('');
  const thr = THRESHOLDS.cpu[1];
  const hi = S.hoverIndex == null ? pts.length - 1 : Math.min(S.hoverIndex, pts.length - 1);
  const hp = pts[hi];
  const cross = S.hoverIndex == null ? '' : `<line class="cross" x1="${x(hp.t)}" x2="${x(hp.t)}" y1="${m.t}" y2="${m.t + ih}"/>`;
  fig.querySelector('svg').innerHTML = `${grid}
    <line class="threshold" x1="${m.l}" x2="${m.l + iw}" y1="${y(thr)}" y2="${y(thr)}"/>
    <text class="axis thr-label" x="${m.l + 4}" y="${y(thr) - 6}">High above ${thr}%</text>
    <path class="area" d="${area}"/><path class="series" d="${line}"/>
    ${cross}<circle class="marker" cx="${x(hp.t)}" cy="${y(hp.v)}" r="4.5"/>${ticks}`;
  fig._geom = { x, y, m, iw, pts };
  const tip = $('#tip');
  if (S.hoverIndex != null) {
    const r = fig.getBoundingClientRect();
    tip.hidden = false;
    tip.innerHTML = `CPU <b>${esc(pct(hp.v))}</b> at ${esc(clock(hp.t))}`;
    tip.style.left = `${r.left + x(hp.t)}px`;
    tip.style.top = `${r.top + y(hp.v)}px`;
  } else tip.hidden = true;
}

function bindTrace(fig) {
  const setFromX = (clientX) => {
    const g = fig._geom; if (!g) return;
    const px = clientX - fig.getBoundingClientRect().left;
    const t = g.pts[0].t + ((px - g.m.l) / g.iw) * (g.pts[g.pts.length - 1].t - g.pts[0].t);
    let best = 0;
    g.pts.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(g.pts[best].t - t)) best = i; });
    S.hoverIndex = best; drawTrace(fig);
  };
  fig.addEventListener('pointermove', (e) => setFromX(e.clientX));
  fig.addEventListener('pointerleave', () => { S.hoverIndex = null; drawTrace(fig); });
  fig.addEventListener('blur', () => { S.hoverIndex = null; drawTrace(fig); });
  fig.addEventListener('keydown', (e) => {
    const len = S.data.cpuHistory.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const cur = S.hoverIndex ?? len - 1;
      S.hoverIndex = Math.max(0, Math.min(len - 1, cur + (e.key === 'ArrowLeft' ? -1 : 1)));
      drawTrace(fig);
    } else if (e.key === 'Escape') { S.hoverIndex = null; drawTrace(fig); }
  });
}

// ---------- views ----------
const meter = (v, thr, big = false) => `<div class="meter ${big ? 'big' : ''} ${thr ? level(v, thr) : ''}" role="img" aria-label="${esc(pct(v))}"><i style="width:${Math.max(0, Math.min(100, v)).toFixed(1)}%"></i></div>`;

function jobTable(jobs, { compact = false } = {}) {
  if (!jobs.length) return '<p class="empty">No active jobs match. Clear the search or pick another job type.</p>';
  const cols = compact
    ? [['name', 'Job'], ['subsystem', 'Subsystem', false, 'hide-sm'], ['status', 'Status'], ['cpuPct', 'CPU', true]]
    : [['name', 'Job'], ['subsystem', 'Subsystem'], ['type', 'Type'], ['function', 'Function'], ['status', 'Status'], ['cpuPct', 'CPU', true], ['cpuTimeMs', 'CPU time', true], ['diskIO', 'Disk I/O', true], ['threads', 'Threads', true], ['tempMB', 'Temp storage', true]];
  const head = cols.map(([k, label, num, extra = '']) => {
    if (compact) return `<th class="${num ? 'num' : ''} ${extra}">${label}</th>`;
    const sorted = S.sort.key === k;
    return `<th class="${num ? 'num' : ''}" ${sorted ? `aria-sort="${S.sort.dir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${k}">${label}${sorted ? (S.sort.dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>`;
  }).join('');
  const maxCpu = Math.max(1, ...jobs.map((j) => j.cpuPct));
  const rows = jobs.map((j) => {
    const cells = {
      name: `<div class="jobname"><span class="mono">${esc(j.name)}</span><span class="mono">${esc(j.number)}/${esc(j.user)}</span></div>`,
      subsystem: esc(j.subsystem || '—'),
      type: esc(JOB_TYPES[j.type] || j.type),
      function: `<span class="mono">${esc(j.function || '—')}</span>`,
      status: j.status === 'MSGW' ? state_('warn', 'MSGW') : `<span class="mono">${esc(j.status)}</span>`,
      cpuPct: `<div class="bar-cell"><div class="meter"><i style="width:${((j.cpuPct / maxCpu) * 100).toFixed(1)}%"></i></div><span class="num">${esc(n1.format(j.cpuPct))}%</span></div>`,
      cpuTimeMs: esc(cpuTime(j.cpuTimeMs)),
      diskIO: esc(n0.format(j.diskIO)),
      threads: esc(n0.format(j.threads)),
      tempMB: esc(mb(j.tempMB)),
    };
    return `<tr class="${j.status === 'MSGW' ? 'row-msgw' : ''}">${cols.map(([k, , num, extra = '']) => `<td class="${num ? 'num' : ''} ${extra}">${cells[k]}</td>`).join('')}</tr>`;
  }).join('');
  return `<div class="scroll"><table class="${compact ? '' : 'stack'}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function alertList(items, limit = 6) {
  if (!items.length) return `<div class="all-clear"><span class="ic-good">${ICONS.good}</span><div><p class="t" style="margin:0;font-weight:600">Nothing needs attention</p><p class="note">No replies pending, no jobs stopped on messages, storage under ${THRESHOLDS.asp[0]}%.</p></div></div>`;
  return `<ul class="alerts">${items.slice(0, limit).map((a) => `
    <li class="alert ${a.lvl}"><span class="ic-${a.lvl}">${ICONS[a.lvl]}</span>
      <div><p class="t">${esc(a.title)}</p><p class="d">${esc(a.detail)}</p>
      <a class="link" href="#${a.view}">Open ${esc(VIEW_TITLES[a.view].toLowerCase())}</a></div></li>`).join('')}</ul>
    ${items.length > limit ? `<p class="note" style="margin-top:8px">${items.length - limit} more not shown.</p>` : ''}`;
}

function renderOverview(d) {
  const s = d.status;
  const cpuL = level(s.cpuPct, THRESHOLDS.cpu);
  const peak = Math.max(...d.cpuHistory.map((p) => p.v));
  const avg = d.cpuHistory.reduce((a, p) => a + p.v, 0) / d.cpuHistory.length;
  const minutes = Math.round((d.cpuHistory.at(-1).t - d.cpuHistory[0].t) / 60000);
  const items = attention(d);
  const topJobs = [...d.jobs].sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 8);
  const aspL = level(s.aspUsedPct, THRESHOLDS.asp);
  const el = $('#view-overview');
  const existingFig = $('.fig', el);
  const heroHtml = `
      <div class="hero-top">
        <div>
          <p class="hero-label">CPU utilization, ${esc(d.system.cpus)} processors</p>
          <p class="hero-value">${esc(n1.format(s.cpuPct))}<small>%</small></p>
        </div>
        <div class="hero-side">
          <div>Status<b>${state_(cpuL, LEVEL_WORD[cpuL])}</b></div>
          <div>Average, last ${minutes} min<b>${esc(pct(avg))}</b></div>
          <div>Peak<b>${esc(pct(peak))}</b></div>
        </div>
      </div>`;
  const tableRows = [...d.cpuHistory].reverse().map((p) => `<tr><td>${esc(clock(p.t))}</td><td class="num">${esc(pct(p.v))}</td></tr>`).join('');
  if (existingFig) {
    $('.hero-top-wrap', el).innerHTML = heroHtml;
    $('.alerts-wrap', el).innerHTML = alertList(items);
    $('.stats-wrap', el).innerHTML = statsHtml(d);
    $('.top-wrap', el).innerHTML = jobTable(topJobs, { compact: true });
    $('.asp-wrap', el).innerHTML = aspHtml(s, aspL);
    $('.sbs-wrap', el).innerHTML = sbsCompact(d);
    $('.cpu-table tbody', el).innerHTML = tableRows;
    $('.attn-sub', el).textContent = items.length ? `${items.length} open` : 'All clear';
    drawTrace(existingFig);
    return;
  }
  el.innerHTML = `
    <div class="grid">
      <div class="panel hero span-8">
        <div class="hero-top-wrap">${heroHtml}</div>
        <div class="fig" tabindex="0" role="img" aria-label="CPU utilization over the last ${minutes} minutes. Use the left and right arrow keys to read values."><svg aria-hidden="true"></svg></div>
        <details class="table-view"><summary>Show samples as a table</summary>
          <div class="scroll"><table class="cpu-table"><thead><tr><th>Time</th><th class="num">CPU</th></tr></thead><tbody>${tableRows}</tbody></table></div>
        </details>
      </div>
      <div class="panel span-4">
        <div class="panel-head"><h2>Needs attention</h2><p class="attn-sub">${items.length ? `${items.length} open` : 'All clear'}</p></div>
        <div class="alerts-wrap">${alertList(items)}</div>
      </div>
      <div class="span-12 stats-wrap">${statsHtml(d)}</div>
      <div class="panel span-8">
        <div class="panel-head"><h2>Top jobs by CPU</h2><a class="link" href="#jobs">See all ${esc(d.jobs.length)} jobs</a></div>
        <div class="top-wrap">${jobTable(topJobs, { compact: true })}</div>
      </div>
      <div class="panel span-4">
        <div class="panel-head"><h2>System ASP</h2><a class="link" href="#storage">Disk units</a></div>
        <div class="asp-wrap">${aspHtml(s, aspL)}</div>
        <div class="panel-head" style="margin-top:22px"><h2>Subsystems</h2><a class="link" href="#work">Queues</a></div>
        <div class="sbs-wrap">${sbsCompact(d)}</div>
      </div>
    </div>`;
  const fig = $('.fig', el);
  bindTrace(fig);
  const ro = new ResizeObserver(() => drawTrace(fig));
  ro.observe(fig);
  drawTrace(fig);
}

function statsHtml(d) {
  const s = d.status;
  const stats = [
    ['Jobs in system', n0.format(s.totalJobs)],
    ['Active jobs', n0.format(s.activeJobs)],
    ['Batch running', n0.format(s.batchRunning)],
    ['Interactive', n0.format(s.interactiveJobs)],
    ['Active threads', n0.format(s.activeThreads)],
    ['Temporary storage', mb(s.tempStorageMB)],
  ];
  return `<div class="stats">${stats.map(([l, v]) => `<div class="stat"><p>${l}</p><b>${esc(v)}</b></div>`).join('')}</div>`;
}

function aspHtml(s, aspL) {
  const free = s.aspTotalGB * (1 - s.aspUsedPct / 100);
  return `<div class="asp">
    <div class="asp-figs"><b>${esc(pct(s.aspUsedPct))}</b><span class="note">${esc(gb(free))} free of ${esc(gb(s.aspTotalGB))}</span></div>
    ${meter(s.aspUsedPct, THRESHOLDS.asp, true)}
    <div class="asp-scale"><span>0%</span><span>Threshold ${THRESHOLDS.asp[0]}%</span><span>100%</span></div>
    <div>${state_(aspL, aspL === 'good' ? 'Under threshold' : aspL === 'warn' ? 'Over the storage threshold' : 'Critically full')}</div>
  </div>`;
}

function sbsCompact(d) {
  return `<ul class="sbs-list">${d.subsystems.slice(0, 7).map((s) => `<li><span class="mono">${esc(s.name)}</span>
    ${s.status === 'ACTIVE' ? state_('good', `${s.active} ${s.active === 1 ? 'job' : 'jobs'}`) : state_('muted', 'Inactive')}</li>`).join('')}</ul>`;
}

function filteredJobs(d) {
  const q = S.q.trim().toLowerCase();
  let jobs = d.jobs.filter((j) => {
    if (S.type === 'MSGW' ? j.status !== 'MSGW' : S.type !== 'all' && j.type !== S.type) return false;
    if (!q) return true;
    return [j.name, j.user, j.number, j.subsystem, j.function, j.status].some((v) => String(v || '').toLowerCase().includes(q));
  });
  const { key, dir } = S.sort;
  jobs.sort((a, b) => {
    const av = a[key], bv = b[key];
    return (typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv))) * dir;
  });
  return jobs;
}

function renderJobs(d) {
  const chips = $('#job-types');
  if (!chips.children.length) {
    chips.innerHTML = TYPE_FILTERS.map(([k, l]) => `<button class="chip" type="button" data-type="${k}" aria-pressed="${S.type === k}">${l}</button>`).join('');
  }
  $$('.chip', chips).forEach((c) => {
    const k = c.dataset.type;
    const count = k === 'all' ? d.jobs.length : k === 'MSGW' ? d.jobs.filter((j) => j.status === 'MSGW').length : d.jobs.filter((j) => j.type === k).length;
    c.setAttribute('aria-pressed', String(S.type === k));
    c.textContent = `${TYPE_FILTERS.find((f) => f[0] === k)[1]} (${count})`;
  });
  const jobs = filteredJobs(d);
  $('#view-jobs').innerHTML = `<div class="panel">
    <div class="panel-head"><h2>${jobs.length} of ${d.jobs.length} jobs</h2><p>CPU is the share of system capacity used since the previous refresh.</p></div>
    ${jobTable(jobs)}</div>`;
}

function renderMessages(d) {
  const waiting = d.messages.filter((m) => m.needsReply).sort((a, b) => b.time - a.time);
  const rest = d.messages.filter((m) => !m.needsReply).sort((a, b) => b.time - a.time);
  const row = (m) => {
    const lvl = m.needsReply ? 'crit' : m.severity >= 40 ? 'warn' : 'muted';
    return `<li class="msg"><span class="id">${esc(m.id)}</span>
      <p class="text">${esc(m.text)}</p>
      <time datetime="${esc(new Date(m.time).toISOString())}" title="${esc(new Date(m.time).toLocaleString())}">${esc(ago(m.time))}</time>
      <p class="meta">${state_(lvl, m.needsReply ? 'Reply needed' : `Severity ${m.severity}`)} &nbsp; ${esc(m.type.toLowerCase())} from <span class="mono">${esc(m.fromJob)}</span></p></li>`;
  };
  $('#view-messages').innerHTML = `<div class="grid">
    <div class="panel span-12">
      <div class="panel-head"><h2>Waiting for a reply</h2><p>Answer these from a 5250 session with WRKMSG QSYSOPR, or in IBM Navigator for i.</p></div>
      ${waiting.length ? `<ul class="msgs">${waiting.map(row).join('')}</ul>` : '<p class="empty">No inquiry messages are waiting. Jobs are not blocked on the operator.</p>'}
    </div>
    <div class="panel span-12">
      <div class="panel-head"><h2>Recent messages in QSYSOPR</h2><p>${rest.length} messages</p></div>
      ${rest.length ? `<ul class="msgs">${rest.map(row).join('')}</ul>` : '<p class="empty">The message queue is empty.</p>'}
    </div></div>`;
}

function renderStorage(d) {
  const s = d.status;
  const units = [...d.disks].sort((a, b) => a.asp - b.asp || a.unit - b.unit);
  $('#view-storage').innerHTML = `<div class="grid">
    <div class="panel span-12"><div class="panel-head"><h2>System ASP</h2><p>Warning at ${THRESHOLDS.asp[0]}%, critical at ${THRESHOLDS.asp[1]}%</p></div>${aspHtml(s, level(s.aspUsedPct, THRESHOLDS.asp))}</div>
    <div class="panel span-12"><div class="panel-head"><h2>Disk units</h2><p>${units.length} units</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Unit</th><th>ASP</th><th>Resource</th><th>Type</th><th class="num">Capacity</th><th>Used</th><th class="num">Busy</th></tr></thead>
      <tbody>${units.map((u) => `<tr><td class="num" style="text-align:left">${esc(u.unit)}</td><td>${esc(u.asp)}</td><td class="mono">${esc(u.resource)}</td><td class="mono">${esc(u.type)}</td>
        <td class="num">${esc(gb(u.capacityGB))}</td>
        <td><div class="bar-cell">${meter(u.pctUsed, THRESHOLDS.disk)}<span class="num">${esc(pct(u.pctUsed))}</span></div></td>
        <td class="num">${esc(pct(u.busyPct))}</td></tr>`).join('')}</tbody></table></div></div>
  </div>`;
}

function renderWork(d) {
  $('#view-work').innerHTML = `<div class="grid">
    <div class="panel span-6"><div class="panel-head"><h2>Subsystems</h2><p>${d.subsystems.filter((s) => s.status === 'ACTIVE').length} of ${d.subsystems.length} active</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Subsystem</th><th>Status</th><th class="num">Active jobs</th><th class="num">Maximum</th></tr></thead>
      <tbody>${d.subsystems.map((s) => `<tr><td><span class="mono">${esc(s.library)}/${esc(s.name)}</span></td>
        <td>${s.status === 'ACTIVE' ? state_('good', 'Active') : state_('muted', 'Inactive')}</td>
        <td class="num">${esc(s.active)}</td><td class="num">${s.max == null ? 'No limit' : esc(s.max)}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="panel span-6"><div class="panel-head"><h2>Job queues</h2><p>Held queues with waiting jobs show under Needs attention</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Job queue</th><th>Status</th><th>Subsystem</th><th class="num">Waiting</th></tr></thead>
      <tbody>${d.jobQueues.map((q) => `<tr><td><span class="mono">${esc(q.library)}/${esc(q.name)}</span></td>
        <td>${q.status === 'HELD' ? state_(q.waiting ? 'warn' : 'muted', 'Held') : state_('good', 'Released')}</td>
        <td class="mono">${esc(q.subsystem || '—')}</td><td class="num">${esc(q.waiting)}</td></tr>`).join('')}</tbody></table></div></div>
  </div>`;
}

function renderChrome(d) {
  $('#sys-name').textContent = d.system.name;
  $('#sys-meta').innerHTML = `${esc(d.system.release)}<br>${esc(d.system.model)}<br>${esc(d.system.mainStorageGB)} GB main storage`;
  const src = $('#source');
  if (S.error) src.innerHTML = `<strong><span class="dot down"></span>Connection lost</strong>Showing data from ${esc(clock(d.timestamp))}.`;
  else if (d.source === 'live') src.innerHTML = `<strong><span class="dot"></span>Live</strong>Reading IBM i SQL services.`;
  else src.innerHTML = `<strong><span class="dot demo"></span>Demo data</strong>Generated in the browser. Run the server with your IBM i details to see live data.`;
  $('#updated').textContent = S.paused ? `Paused at ${clock(d.timestamp)}` : `Updated ${clock(d.timestamp)}`;
  const replies = d.messages.filter((m) => m.needsReply).length;
  const msgw = d.jobs.filter((j) => j.status === 'MSGW').length;
  const held = d.jobQueues.filter((q) => q.status === 'HELD' && q.waiting > 0).length;
  const setCount = (id, v, cls = '') => { const c = $(id); c.textContent = v || ''; c.className = `count ${cls}`; c.setAttribute('aria-label', v ? `${v} need attention` : ''); };
  setCount('#count-messages', replies);
  setCount('#count-jobs', msgw, 'warn');
  setCount('#count-work', held, 'warn');
  document.title = replies ? `(${replies}) ${d.system.name} – Lookout` : `${d.system.name} – Lookout`;
}

function render() {
  const banner = $('#banner');
  banner.hidden = !S.error;
  if (S.error) banner.textContent = `${S.error} Retrying every ${S.interval / 1000} seconds.`;
  const d = S.data;
  if (!d) return;
  renderChrome(d);
  ({ overview: renderOverview, jobs: renderJobs, messages: renderMessages, storage: renderStorage, work: renderWork })[S.view](d);
  labelStacks();
}

// On phones, stacked tables show each cell with its column name beside it.
function labelStacks() {
  for (const t of $$('table.stack')) {
    const heads = [...t.tHead.rows[0].cells].map((c) => c.textContent.replace(/[↑↓]/g, '').trim());
    for (const r of t.tBodies[0].rows) [...r.cells].forEach((c, i) => { c.dataset.l = heads[i] || ''; });
  }
}

// ---------- routing & controls ----------
function route() {
  const v = location.hash.slice(1);
  S.view = VIEW_TITLES[v] ? v : 'overview';
  $$('.view').forEach((sec) => { sec.hidden = sec.dataset.view !== S.view; });
  $$('.nav a').forEach((a) => (a.dataset.view === S.view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $('#view-title').textContent = VIEW_TITLES[S.view];
  S.hoverIndex = null; $('#tip').hidden = true;
  render();
}

{
  window.addEventListener('hashchange', route);
  const sel = $('#interval');
  sel.value = String(S.interval);
  sel.addEventListener('change', () => { S.interval = +sel.value; remember('interval', S.interval); if (!S.paused) tick(); });
  $('#pause').addEventListener('click', (e) => {
    S.paused = !S.paused;
    e.currentTarget.setAttribute('aria-pressed', String(S.paused));
    e.currentTarget.textContent = S.paused ? 'Resume' : 'Pause';
    if (S.paused) { clearTimeout(S.timer); render(); } else tick();
  });
  $('#job-search').addEventListener('input', (e) => { S.q = e.target.value; render(); });
  $('#job-types').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]'); if (!b) return;
    S.type = b.dataset.type; remember('type', S.type); render();
  });
  $('#view-jobs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]'); if (!b) return;
    const k = b.dataset.sort;
    S.sort = S.sort.key === k ? { key: k, dir: -S.sort.dir } : { key: k, dir: ['name', 'subsystem', 'type', 'function', 'status'].includes(k) ? 1 : -1 };
    remember('sort', S.sort); render();
    $(`[data-sort="${k}"]`)?.focus();
  });
  route();
  tick();
}
