import { $, $$, esc, n0, n1, pct, pct2, mb, gb, ms, clock, hm, dayTime, span, ago, cpuTime, THRESHOLDS, level, icon, glyph, badge, aspForecast } from './util.js';
import { ALERT_LIMITS, ASP_FORECAST_LINES } from './thresholds.js';
import { lineChart, sparkline, clearCharts, setHoverSync } from './charts.js';
import { RUNBOOKS } from './rules.js';
import { themeMenu, applyTheme } from './theme.js';
import { createInspector } from './inspector.js';
import { createPalette } from './palette.js';
import { dateRangePicker } from './daterange.js';
import { createIncidentStore } from './incidents.js';
import { systemHistory, haStatus, backupStatus, demoUsers, demoAudit } from './demo-ops.js';

// ---------- state ----------
const store = (() => { try { return window.localStorage; } catch { return null; } })();
const remember = (k, v) => { try { store?.setItem(`lookout:${k}`, JSON.stringify(v)); } catch {} };
const recall = (k, d) => { try { const v = store?.getItem(`lookout:${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } };

let INSPECTOR = null;
const S = {
  view: 'overview', mounted: null, data: null, provider: null, error: null,
  paused: false, interval: recall('interval', 5000), timer: null,
  range: recall('range', '6h'), hoverSync: recall('hover-sync', 'one'), history: null, historyKey: '', historyAt: 0,
  alertTab: 'firing', openAlerts: new Set(),
  incStore: null, incidents: [], incById: new Map(), openIncidents: new Set(), incFilter: { status: 'all', sev: 'all', q: '', when: 'all', sort: 'recent' },
  fleet: [], envFilter: 'all',
  sort: recall('sort', { key: 'cpuPct', dir: -1 }), q: '', jobSbs: '', type: recall('type', 'all'),
  charts: {}, ringsShown: false,
  sidebar: recall('sidebar', 'expanded'), ovHistory: null, ovHistoryAt: 0,
  report: { period: recall('report.period', '7d'), interval: recall('report.interval', 60), format: recall('report.format', 'xlsx'), tz: recall('report.tz', Intl.DateTimeFormat().resolvedOptions().timeZone), fromDate: recall('report.from', ''), toDate: recall('report.to', '') },
  summary: { type: recall('summary.type', 'weekly'), env: recall('summary.env', 'all'), data: null, at: 0, key: '', loading: false, error: null },
  schedules: null,
};

const NAV = [
  ['Monitor', [['systems', 'Systems'], ['overview', 'Overview'], ['alerts', 'Alerts'], ['incidents', 'Incidents'], ['trends', 'Trends'], ['summary', 'Reports']]],
  ['IBM i', [['jobs', 'Active jobs'], ['messages', 'Operator messages'], ['work', 'Subsystems and queues'], ['capacity', 'Storage and capacity']]],
  ['Infrastructure', [['history', 'System history'], ['ha', 'HA / MIMIX'], ['backup', 'Backups']]],
  ['Admin', [['users', 'Users'], ['audit', 'Audit log'], ['health', 'Collector health']]],
];
// Pages that share one sidebar entry and switch with tabs. Every view keeps its own address, so old links
// (#reports, #storage, #scheduled) still open the right tab.
const TAB_GROUPS = [
  { nav: 'summary', title: 'Reports', tabs: [['summary', 'Summary'], ['scheduled', 'Scheduled'], ['reports', 'Export data']] },
  { nav: 'capacity', title: 'Storage and capacity', tabs: [['capacity', 'Capacity forecast'], ['storage', 'Disks and ASP']] },
];
const tabGroup = (view) => TAB_GROUPS.find((g) => g.tabs.some(([k]) => k === view));
const navKey = (view) => tabGroup(view)?.nav ?? view;
const NAV_ICON = { systems: 'systems', overview: 'overview', alerts: 'alerts', incidents: 'incidents', trends: 'trends', capacity: 'capacity', history: 'history', ha: 'ha', backup: 'backup', audit: 'audit', users: 'users', jobs: 'jobs', messages: 'messages', storage: 'storage', work: 'work', summary: 'report', scheduled: 'calendar', reports: 'download', health: 'health' };

const ALERT_TITLES = {
  IBMiDown: 'IBM i unreachable', LookoutNotScraped: 'Lookout for i not scraped', IBMiInquiryWaiting: 'Inquiry message waiting',
  IBMiJobInMSGW: 'Job stopped on a message', IBMiHighCPU: 'High CPU', IBMiASPWarning: 'System ASP over threshold',
  IBMiASPCritical: 'System ASP critically full', IBMiASPFillingFast: 'System ASP filling fast', IBMiDiskUnitFull: 'Disk unit filling up',
  IBMiDiskUnitBusy: 'Disk unit busy', IBMiJobQueueHeld: 'Job queue held', IBMiSubsystemDown: 'Subsystem down',
  LookoutErrorBudgetFastBurn: 'Error budget burning fast', LookoutErrorBudgetSlowBurn: 'Error budget burning', LookoutSlowCollections: 'Slow collections',
};
const alertTitle = (a) => ALERT_TITLES[a.name] || a.name;
// The view where an alert is investigated, opened at the right filter.
const jobName = (id) => String(id || '').split('/').pop();
function alertTarget(a) {
  const n = a.name || '';
  if (n === 'IBMiInquiryWaiting') return { href: '#messages', label: 'Open QSYSOPR' };
  if (n === 'IBMiJobInMSGW') return { href: `#jobs?q=${encodeURIComponent(jobName(a.labels?.job))}`, label: 'Open job' };
  if (n === 'IBMiHighCPU') return { href: '#jobs?type=all', label: 'Jobs by CPU' };
  if (n.startsWith('IBMiASP')) return { href: '#capacity', label: 'Capacity' };
  if (n.startsWith('IBMiDiskUnit')) return { href: '#storage', label: 'Disk units' };
  if (n === 'IBMiJobQueueHeld' || n === 'IBMiSubsystemDown') return { href: '#work', label: n === 'IBMiJobQueueHeld' ? 'Job queues' : 'Subsystems' };
  return { href: '#health', label: 'Collector health' };
}
const JOB_TYPES = { BCH: 'Batch', BCI: 'Batch immediate', INT: 'Interactive', PJ: 'Prestart', ASJ: 'Autostart', SBS: 'Subsystem monitor', SYS: 'System', RDR: 'Spool reader', WTR: 'Spool writer', PDJ: 'Print driver' };
const TYPE_FILTERS = [['all', 'All'], ['BCH', 'Batch'], ['INT', 'Interactive'], ['PJ', 'Prestart'], ['SYS', 'System'], ['MSGW', 'In MSGW'], ['LCKW', 'In LCKW']];
const JOB_STATUS_FILTERS = new Set(['MSGW', 'LCKW']);
const LONG_RUNNING_MS = 2 * 60 * 60 * 1000; // a batch job active over two hours is worth a look
const RANGE_LABEL = { '1h': '1 hour', '6h': '6 hours', '24h': '24 hours' };

// ---------- data providers ----------
async function makeProvider() {
  let res = null;
  try { res = await fetch('api/snapshot', { cache: 'no-store', headers: { accept: 'application/json' } }); } catch { res = null; }
  const isJson = res && (res.headers.get('content-type') || '').includes('application/json');
  // A 404 means no Lookout for i server here (static hosting), even if the host answers in JSON.
  if (isJson && res.status !== 404) return liveProvider();
  return demoProvider();
}

function liveProvider() {
  const get = async (path) => {
    let res;
    try { res = await fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } }); } catch { throw new Error('The Lookout for i server is not responding. Check that it is still running.'); }
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname + location.hash)}`; throw new Error('Signing you in again.'); }
    if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : `The Lookout for i server answered ${res.status}.`);
    return body;
  };
  fetch('auth/me', { cache: 'no-store' }).then((r) => r.json()).then((me) => { S.me = me; renderAccount(); }).catch(() => {});
  return {
    kind: 'live', snapshot: () => get('api/snapshot'), history: (r) => get(`api/history?range=${r}`),
    // The server picks the source (Prometheus, or its own last 24 hours) and returns raw samples.
    reportData: (q) => get(`api/report/data?${new URLSearchParams(q)}`),
  };
}

async function demoProvider() {
  const [{ createDemo, DEMO_SYSTEMS, DEMO_SCENARIOS }, { createEngine, RANGES }] = await Promise.all([import('./demo.js'), import('./engine.js')]);
  const notes = Object.fromEntries(DEMO_SCENARIOS.map((x) => [x.key, x.note]));
  // One engine per demo partition, each seeded with its own day of history.
  const systems = DEMO_SYSTEMS.map((cfg) => {
    const demo = createDemo(cfg.scenario, cfg);
    const engine = createEngine({ source: demo.source, version: 'demo' });
    engine.seed(demo.backfill());
    return { cfg, demo, engine };
  });
  const stored = (() => { try { return JSON.parse(localStorage.getItem('lookout:system')); } catch { return null; } })();
  let activeId = systems.some((x) => x.cfg.id === stored) ? stored : systems[0].cfg.id;
  const active = () => systems.find((x) => x.cfg.id === activeId) || systems[0];
  const collectAll = () => Promise.all(systems.map((x) => x.engine.collect().catch(() => {})));

  return {
    kind: 'demo',
    get systems() { return systems.map((x) => ({ ...x.cfg })); },
    get activeSystem() { return activeId; },
    setSystem(id) { if (systems.some((x) => x.cfg.id === id)) activeId = id; },
    fleet() {
      return systems.map((x) => ({ ...x.cfg, snapshot: x.engine.snapshot() }));
    },
    async snapshot() {
      await collectAll();
      const x = active();
      const s = x.engine.snapshot();
      s.source = 'demo';
      s.scenario = x.cfg.scenario;
      s.scenarioNote = `Simulated ${x.cfg.env} partition. ${notes[x.cfg.scenario] || ''}`.trim();
      s.integrations = { prometheus: { lastScrape: null }, alertmanager: { configured: false }, grafana: { url: null }, intervalMs: S.interval, simulated: true };
      return s;
    },
    history: async (r) => active().engine.series(RANGES[r]),
    async reportData(q) {
      const { demoSamples, rawStep, periodRange } = await import('./report/series.js');
      const stepMs = q.interval * 60e3;
      const { from, to } = periodRange(q.period, { tz: q.tz, fromDate: q.from, toDate: q.to });
      return { source: 'demo', from, to, stepMs, tz: q.tz, system: active().engine.snapshot()?.system, samples: demoSamples(from, to, { stepMs: rawStep(stepMs), tz: q.tz }) };
    },
  };
}

function switchSystem(id) {
  if (!S.provider?.setSystem) return;
  S.provider.setSystem(id); remember('system', id);
  // The active partition changed, so every cached history is from the old system.
  S.ovHistoryAt = 0; S.historyAt = 0; S.history = null; S.capHistoryAt = 0; S.capHistory = null;
  S.incStore = null; S.incidents = []; S.incById = new Map();
  tick();
}

async function ensureSystemPicker() {
  const isDemo = S.provider?.kind === 'demo' && typeof S.provider.setSystem === 'function' && S.provider.systems.length > 1;
  let el = $('#system-wrap');
  if (!isDemo) { el?.remove(); document.documentElement.classList.remove('has-sys-pick'); return; }
  const systems = S.provider.systems;
  if (!el) {
    el = document.createElement('label');
    el.className = 'popup sys-pick';
    el.id = 'system-wrap';
    el.title = 'Switch the partition you are viewing (demo fleet)';
    const byEnv = {};
    for (const sysx of systems) (byEnv[sysx.env] ||= []).push(sysx);
    el.innerHTML = `<span class="sr">Active system</span>`
      + `<select id="system">${Object.entries(byEnv).map(([env, list]) => `<optgroup label="${esc(env)}">${list.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}</select>`;
    $('#crumb-ctx').append(el); // the system you are viewing sits in the breadcrumb, beside its environment
    $('#system', el).addEventListener('change', (e) => switchSystem(e.target.value));
  }
  $('#system', el).value = S.provider.activeSystem;
  document.documentElement.classList.toggle('has-sys-pick', true);
}

async function tick() {
  clearTimeout(S.timer);
  try {
    S.provider ??= await makeProvider();
    await ensureSystemPicker();
    S.incStore ??= makeIncidentStore();
    await S.incStore.load();
    S.data = await S.provider.snapshot();
    S.fleet = buildFleet();
    S.incidents = S.incStore.sync(S.data);
    S.incById = new Map(S.incidents.map((i) => [i.key, i]));
    S.error = null;
  } catch (e) {
    S.error = e.message;
  }
  await loadHistory();
  render();
  if (!S.paused) S.timer = setTimeout(tick, S.interval);
}

async function loadHistory(force = false) {
  // The Overview keeps a day of readings for the system ASP's trend line and its forecast.
  if (S.view === 'overview' && S.provider && (force || Date.now() - S.ovHistoryAt > 60e3)) {
    try { S.ovHistory = await S.provider.history('24h'); S.ovHistoryAt = Date.now(); } catch { /* the trend is optional */ }
  }
  if (!['trends', 'health'].includes(S.view) || !S.provider) return;
  const key = S.range;
  if (!force && S.historyKey === key && Date.now() - S.historyAt < 30e3) return;
  try {
    S.history = await S.provider.history(key);
    S.historyKey = key; S.historyAt = Date.now();
  } catch (e) { S.error = e.message; }
}

// ---------- shared pieces ----------
// Job status as IBM i prints it, coloured only when it needs a person: MSGW red, LCKW amber, RUN with a
// small green dot, every wait state plain with its meaning on hover.
const JOB_STATUS_HELP = { RUN: 'Running', MSGW: 'Waiting for a reply to a message', LCKW: 'Waiting for a lock', DEQW: 'Waiting on a data queue', TIMW: 'Waiting on a timer', DSPW: 'Waiting at a display', SIGW: 'Waiting on a signal', EVTW: 'Waiting on an event', SELW: 'Waiting on a socket select', ICFW: 'Waiting on ICF I/O', HLD: 'Held', MTXW: 'Waiting on a mutex', JVAW: 'Waiting on Java', THDW: 'Waiting on a thread', CNDW: 'Waiting on a condition', DLYW: 'Delayed (DLYJOB)', PSRW: 'Prestart job waiting for a request' };
const jobStatus = (st) => st === 'MSGW' ? badge('critical', 'MSGW') : st === 'LCKW' ? badge('warning', 'LCKW')
  : `<span class="jst${st === 'RUN' ? ' run' : ''}" title="${esc(JOB_STATUS_HELP[st] || st)}">${esc(st)}</span>`;
const meter = (v, cls = '', big = false) => `<div class="meter ${cls} ${big ? 'lg' : ''}" role="img" aria-label="${esc(pct(v))}"><i style="width:${Math.max(0, Math.min(100, v)).toFixed(1)}%"></i></div>`;
const segmented = (id, opts, cur, label) => `<div class="segmented" role="group" aria-label="${esc(label)}" id="${id}">${opts.map(([k, l]) => `<button type="button" data-k="${esc(k)}" aria-pressed="${k === cur}">${esc(l)}</button>`).join('')}</div>`;
const empty = (state, title, text) => `<div class="empty">${glyph(state, 30)}<b>${esc(title)}</b><span>${esc(text)}</span></div>`;
const levelColor = (l) => ({ ok: 'var(--blue)', warning: 'var(--orange)', critical: 'var(--red)' }[l]);
const alertState = (a) => (a.state === 'firing' ? a.severity : a.state);
const jobId = (j) => `${j.number}/${j.user}/${j.name}`;
// What an alert or incident is about, from its labels, in IBM i terms: a job, a queue, a subsystem, a message.
const resourceOf = (l = {}) => l.job || l.queue || l.subsystem || l.jobq || l.disk || l.msgid || l.message_id || null;
const ENV_NAMES = { PROD: 'Production', UAT: 'User acceptance testing', DR: 'Disaster recovery', DEV: 'Development', QA: 'Quality assurance' };
const envTag = (env) => (env ? `<span class="env-tag env-${esc(String(env).toLowerCase())}" title="${esc(ENV_NAMES[String(env).toUpperCase()] || env)}">${esc(env)}</span>` : '');
function envOf(d) {
  const cfg = S.provider?.systems?.find?.((x) => x.id === S.provider.activeSystem || x.name === d?.system?.name);
  return (cfg?.env || d?.system?.environment || d?.system?.env || '').toUpperCase() || null;
}

function buildFleet() {
  if (S.provider?.fleet) return S.provider.fleet();
  if (S.data) { const sys = S.data.system; return [{ id: sys.name, name: sys.name, env: sys.environment || 'PROD', release: sys.release, model: sys.model, snapshot: S.data }]; }
  return [];
}

// Health of one fleet member, from its snapshot.
function systemHealth(sys) {
  const s = sys.snapshot;
  if (!s) return { state: 'pending', connected: false };
  if (s.stale) return { state: 'critical', connected: false };
  const o = overall(s);
  return { state: o.state, connected: true };
}

function overall(d) {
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

function jobInsights(jobs) {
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
    card('var(--blue)', 'cpu', 'Top CPU job', `${esc(n1(topCpu.cpuPct))}%`, `<span class="mono">${esc(topCpu.name)}</span>`),
    longest ? card('var(--indigo)', 'trends', 'Longest-running', esc(span(longest.elapsedMs)), `<span class="mono">${esc(longest.name)}</span>${longBatch ? ` \u00b7 ${longBatch} long batch` : ''}`) : '',
    card('var(--pink)', 'storage', 'Most temp storage', esc(mb(topTemp.tempMB)), `<span class="mono">${esc(topTemp.name)}</span>`),
    card('var(--orange)', 'hourglass', 'Waiting on locks or messages', esc(n0(waiting)), waiting ? 'MSGW or LCKW' : 'none stuck'),
  ].join('');
}

function jobTable(jobs, compact = false) {
  if (!jobs.length) return empty('info', 'No jobs match', 'Clear the search or choose another job type.');
  const cols = compact
    ? [['name', 'Job'], ['subsystem', 'Subsystem', false, 'hide-sm'], ['status', 'Status'], ['cpuPct', 'CPU', true]]
    : [['name', 'Job'], ['subsystem', 'Subsystem'], ['type', 'Type', false, 'hide-sm'], ['function', 'Function', false, 'hide-sm'], ['status', 'Status'], ['cpuPct', 'CPU', true], ['elapsedMs', 'Running for', true], ['cpuTimeMs', 'CPU time', true, 'hide-sm'], ['diskIO', 'Disk I/O', true, 'hide-sm hide-md'], ['threads', 'Threads', true, 'hide-sm hide-md'], ['tempMB', 'Temp storage', true]];
  const head = cols.map(([k, label, num, extra = '']) => {
    if (compact) return `<th class="${num ? 'num' : ''} ${extra}">${label}</th>`;
    const sorted = S.sort.key === k;
    return `<th class="${num ? 'num' : ''} ${extra}" ${sorted ? `aria-sort="${S.sort.dir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${k}">${label}${sorted ? (S.sort.dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>`;
  }).join('');
  const max = Math.max(1, ...jobs.map((j) => j.cpuPct));
  const rows = jobs.map((j) => {
    const cell = {
      name: `<div class="jobname"><span class="mono">${esc(j.name)}</span><span class="mono">${esc(j.number)}/${esc(j.user)}</span></div>`,
      subsystem: esc(j.subsystem || '—'),
      type: esc(JOB_TYPES[j.type] || j.type),
      function: `<span class="mono">${esc(j.function || '—')}</span>`,
      status: jobStatus(j.status),
      cpuPct: `<div class="bar-cell">${meter((j.cpuPct / max) * 100)}<span class="num">${esc(n1(j.cpuPct))}%</span></div>`,
      elapsedMs: j.elapsedMs == null ? '<span class="dim">\u2014</span>' : (j.type === 'BCH' && j.elapsedMs > LONG_RUNNING_MS ? `<span class="long" title="Long-running batch job">${esc(span(j.elapsedMs))}</span>` : esc(span(j.elapsedMs))),
      cpuTimeMs: esc(cpuTime(j.cpuTimeMs)), diskIO: esc(n0(j.diskIO)), threads: esc(n0(j.threads)), tempMB: esc(mb(j.tempMB)),
    };
    return `<tr class="${j.status === 'MSGW' ? 'msgw' : j.status === 'LCKW' ? 'lckw' : ''}" data-insp="job:${esc(`${j.number}/${j.user}/${j.name}`)}">${cols.map(([k, , num, extra = '']) => `<td class="${num ? 'num' : ''} ${extra}">${cell[k]}</td>`).join('')}</tr>`;
  }).join('');
  return `<div class="scroll"><table class="${compact ? '' : 'stack'}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

// Pairs each IBMiJobInMSGW alert with the inquiry its job is waiting on, if that inquiry is in the list.
function groupBlocked(list) {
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

function alertRow(a, compact = false) {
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
    return `<li class="sev-${esc(a.severity)}">${glyph(st)}<div class="grow"><p class="title"><a href="#alerts?open=${encodeURIComponent(a.key)}">${esc(alertTitle(a))}</a>${status}</p><p class="sub">${sub}</p>${blocked}</div><div class="end"><span class="dur">${esc(when.replace(/^for /, 'Firing for ')).replace(/^\w/, (c) => c.toUpperCase())}</span>${since}<a class="next" href="${go.href}">${esc(go.label)}${icon('chevron', 14)}</a></div></li>`;
  }
  const labels = Object.entries(a.labels || {}).map(([k, v]) => `<span class="chip">${esc(k)}=${esc(v)}</span>`).join('');
  const steps = RUNBOOKS[a.name];
  const rows = [
    ['Severity', a.severity === 'critical' ? 'Critical' : 'Warning'],
    ['Condition first seen', dayTime(a.since)],
    a.startsAt ? ['Started firing', dayTime(a.startsAt)] : ['Fires after', span(a.forMs || 0)],
    a.endsAt ? ['Resolved', `${dayTime(a.endsAt)}, after ${span(a.endsAt - (a.startsAt || a.since))}`] : null,
  ].filter(Boolean);
  return `<li><details data-key="${esc(a.key)}" ${S.openAlerts.has(a.key) ? 'open' : ''}>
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

// ---------- incidents ----------
const incActor = () => (S.me && S.me.user) || 'operator';
// Read-only viewers can't take incident actions; demo (no sign-in) acts as an admin.
const canAct = () => !(S.me && S.me.role === 'viewer');
const SEV_GLYPH = { critical: 'critical', warning: 'warning', informational: 'info' };
const sevWord = (s) => ({ critical: 'Critical', warning: 'Warning', informational: 'Informational' }[s] || s);

function makeIncidentStore() {
  if (S.provider?.kind === 'live') {
    const get = (path) => fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return createIncidentStore({ backend: 'api', get, post, actor: incActor });
  }
  return createIncidentStore({ backend: 'local', actor: incActor, storageKey: `lookout:incidents:${S.provider?.activeSystem || 'demo'}` });
}

const incStatusBadge = (i) => i.silenced ? badge('pending', 'Silenced')
  : i.status === 'resolved' ? badge('resolved', 'Resolved')
    : i.status === 'acknowledged' ? badge('info', 'Acknowledged')
      : badge(SEV_GLYPH[i.severity] || 'warning', 'Firing');

function incidentMeta(i) {
  const bits = [];
  if (i.ack) bits.push(['Acknowledged', `${i.ack.by}, ${ago(i.ack.at)}`]);
  if (i.assignee) bits.push(['Assigned to', i.assignee]);
  if (i.resolution) bits.push(['Resolved', `${i.resolution.by}, ${ago(i.resolution.at)}`]);
  if (i.silenced) bits.push(['Silenced until', new Date(i.silencedUntil).toLocaleString()]);
  return bits.map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join('');
}

function incidentNotes(i) {
  if (!i.notes || !i.notes.length) return '';
  return `<div class="inc-notes"><h3>Notes</h3><ul>${i.notes.slice().reverse().map((n) => `<li><p>${esc(n.text)}</p><span>${esc(n.by)} · ${esc(ago(n.at))}</span></li>`).join('')}</ul></div>`;
}

function incidentActions(i) {
  if (i.kind === 'message' || !canAct()) return '';
  const btn = (action, label, extra = '') => `<button type="button" class="inc-btn" data-inc="${esc(i.key)}" data-action="${action}" ${extra}>${esc(label)}</button>`;
  const live = i.status !== 'resolved';
  const out = [];
  if (live && !i.acknowledged) out.push(btn('ack', 'Acknowledge'));
  if (live && i.acknowledged) out.push(btn('unack', 'Un-acknowledge'));
  out.push(btn('assign', i.assignee ? 'Reassign' : 'Assign'));
  out.push(btn('note', 'Add note'));
  if (live) out.push(btn('resolve', 'Resolve')); else out.push(btn('reopen', 'Reopen'));
  if (live && !i.silenced) out.push(`<span class="inc-silence">Silence ${btn('silence', '1h', 'data-mins="60"')}${btn('silence', '4h', 'data-mins="240"')}${btn('silence', '24h', 'data-mins="1440"')}</span>`);
  if (i.silenced) out.push(btn('unsilence', 'Unsilence'));
  return `<div class="inc-actions">${out.join('')}</div>`;
}

function incidentCard(i) {
  const open = S.openIncidents.has(i.key);
  const g = i.status === 'resolved' ? 'resolved' : SEV_GLYPH[i.severity] || 'warning';
  const when = i.status === 'resolved' ? `resolved ${ago(i.resolution?.at || i.endsAt || i.firstSeen)}` : `for ${span(Date.now() - (i.startedFiring || i.firstSeen))}`;
  return `<li class="inc-card ${esc(i.status)}${i.silenced ? ' silenced' : ''}">
    <div class="inc-top" data-inc="${esc(i.key)}" data-action="toggle" role="button" tabindex="0" aria-expanded="${open}">
      ${glyph(g, 18)}
      <div class="inc-head"><p class="inc-title">${esc(i.title)}${resourceOf(i.labels) ? `<span class="res mono">${esc(resourceOf(i.labels))}</span>` : ''}</p><p class="inc-sum">${esc(i.summary)}</p></div>
      <span class="inc-status">${incStatusBadge(i)}</span><span class="inc-when">${esc(when)}</span><span class="chev">${icon('chevron', 16)}</span>
    </div>
    ${open ? `<div class="inc-body">
      <ul class="list kv"><li><span>Severity</span><span>${esc(sevWord(i.severity))}</span></li><li><span>First seen</span><span>${esc(dayTime(i.firstSeen))}</span></li>${i.startedFiring ? `<li><span>Started firing</span><span>${esc(dayTime(i.startedFiring))}</span></li>` : ''}${incidentMeta(i)}<li><span>Rule</span><span class="mono">${esc(i.name)}</span></li></ul>
      ${incidentNotes(i)}${incidentActions(i)}
    </div>` : ''}
  </li>`;
}

function renderIncidentList() {
  const el = $('#inc-list'); if (!el) return;
  const f = S.incFilter, q = f.q.trim().toLowerCase();
  const list = S.incidents.filter((i) => {
    if (f.status === 'open' && !(i.status === 'firing' && !i.silenced)) return false;
    if (f.status === 'acknowledged' && i.status !== 'acknowledged') return false;
    if (f.status === 'resolved' && i.status !== 'resolved') return false;
    if (f.sev !== 'all' && i.severity !== f.sev) return false;
    const t = i.startedFiring || i.firstSeen;
    if (f.when === '24h' && Date.now() - t > 24 * 3600e3) return false;
    if (f.when === '7d' && Date.now() - t > 7 * 24 * 3600e3) return false;
    if (q) { const hay = `${i.title} ${i.summary} ${i.name} ${i.assignee || ''} ${resourceOf(i.labels) || ''} ${(i.notes || []).map((n) => n.text).join(' ')}`.toLowerCase(); if (!hay.includes(q)) return false; }
    return true;
  });
  const start = (i) => i.startedFiring || i.firstSeen, end = (i) => (i.status === 'resolved' ? (i.resolution?.at || i.endsAt || start(i)) : Date.now());
  const SEV = { critical: 0, warning: 1, informational: 2 };
  if (f.sort === 'oldest') list.sort((a, b) => start(a) - start(b));
  else if (f.sort === 'severity') list.sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || start(b) - start(a));
  else if (f.sort === 'duration') list.sort((a, b) => (end(b) - start(b)) - (end(a) - start(a)));
  $('#inc-count') && ($('#inc-count').textContent = `${n0(list.length)} of ${n0(S.incidents.length)}`);
  el.innerHTML = list.length ? list.map(incidentCard).join('') : `<li class="inc-empty">${empty('ok', 'No incidents', 'Nothing matches these filters.')}</li>`;
}

function incidentInline(a) {
  const i = a.state === 'firing' && S.incById ? S.incById.get(a.key) : null;
  if (!i) return '';
  return `<div class="inc-inline">${incStatusBadge(i)}${incidentNotes(i)}${incidentActions(i)}</div>`;
}

async function onIncidentAction(e) {
  const t = e.target.closest('[data-inc]'); if (!t) return;
  if (e.type === 'keydown' && !(e.key === 'Enter' || e.key === ' ')) return;
  if (e.type === 'keydown') e.preventDefault();
  const key = t.dataset.inc, action = t.dataset.action, s = S.incStore; if (!s) return;
  if (action !== 'toggle' && !canAct()) return;
  try {
  if (action === 'toggle') { if (S.openIncidents.has(key)) S.openIncidents.delete(key); else S.openIncidents.add(key); }
  else if (action === 'ack') await s.acknowledge(key);
  else if (action === 'unack') await s.unacknowledge(key);
  else if (action === 'reopen') await s.reopen(key);
  else if (action === 'unsilence') await s.unsilence(key);
  else if (action === 'silence') await s.silence(key, Date.now() + Number(t.dataset.mins) * 60000);
  else if (action === 'assign') { const who = prompt('Assign to (a name), or leave blank to clear:', S.incById.get(key)?.assignee || ''); if (who === null) return; await s.assign(key, who.trim()); }
  else if (action === 'note') { const text = prompt('Add a note:'); if (!text || !text.trim()) return; await s.addNote(key, text.trim()); }
  else if (action === 'resolve') { const text = prompt('Resolution note (optional):', ''); if (text === null) return; await s.resolve(key, text.trim()); }
  else return;
  S.notice = null;
  } catch (err) {
    // Not saved: say so, and show the server's state again rather than a change that didn't happen.
    S.notice = `That change was not saved. ${err.message}`;
    await s.load(true).catch(() => {});
  }
  if (S.data) { S.incidents = s.sync(S.data); S.incById = new Map(S.incidents.map((i) => [i.key, i])); }
  render();
}

// ---------- views ----------
const VIEWS = {
  systems: {
    title: () => 'Systems',
    subtitle: () => 'Every IBM i partition Lookout for i is watching, grouped by environment. Select one to drill in.',
    mount(el) {
      el.innerHTML = `<div class="fleet-summary" id="fl-summary"></div>
        <div class="bar-row" id="fl-filter"></div>
        <div id="fl-groups"></div>
        <section class="card"><div class="card-head"><h2>Compare partitions</h2><p>CPU, system ASP and work side by side</p></div><div id="fl-compare"></div></section>`;
      el.addEventListener('click', (e) => {
        const seg = e.target.closest('#fl-env [data-k]');
        if (seg) { S.envFilter = seg.dataset.k; render(); return; }
        const card = e.target.closest('[data-system]');
        if (card) { switchSystem(card.dataset.system); location.hash = '#overview'; }
      });
    },
    update() { renderFleet(); },
  },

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
        VIEWS.overview.update(S.data);
        if (b.dataset.ovCat) $('#ov-h-feed')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    },
    update(d) {
      const st = d.status, sys = d.system, F = S.ovFilter;
      const firing = d.alerts.firing;
      const cpuL = level(st.cpuPct, THRESHOLDS.cpu), aspL = level(st.aspUsedPct, THRESHOLDS.asp);

      // ---- Resource health: CPU with its own 10-minute trace, ASP with its threshold, active jobs explained.
      const hist = d.cpuHistory, vs = hist.map((p) => p.v);
      const avg = vs.reduce((a, v) => a + v, 0) / (vs.length || 1), peak = Math.max(0, ...vs);
      const thTop = ((2 + (1 - THRESHOLDS.cpu[1] / 100) * 26) / 30) * 100; // where 85% sits in the sparkline's 30-unit box
      const free = st.aspTotalGB * (1 - st.aspUsedPct / 100);
      const other = Math.max(0, st.activeJobs - st.batchRunning - st.interactiveJobs);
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
      $('#ov-health').innerHTML = `
        <a class="kpi cpu ${cpuL}" href="#trends">
          <span class="kpi-label">CPU${cpuL !== 'ok' ? glyph(cpuL, 14) : ''}<span class="kpi-aside">last ${esc(span(hist.length ? hist.at(-1).t - hist[0].t : 0))}</span></span>
          <span class="kpi-row"><b class="kpi-val">${esc(n1(st.cpuPct))}<small>%</small></b><span class="kpi-cap">avg ${esc(pct(avg))} · peak ${esc(pct(peak))}</span></span>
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
          <span class="jobs-mix" aria-hidden="true"><i class="b" style="flex:${st.batchRunning}"></i><i class="n" style="flex:${st.interactiveJobs}"></i><i class="o" style="flex:${other}"></i></span>
          <span class="kpi-cap"><i class="sw b"></i><b>${esc(n0(st.batchRunning))}</b> batch · <i class="sw n"></i><b>${esc(n0(st.interactiveJobs))}</b> interactive</span>
          <span class="kpi-cap"><i class="sw o"></i><b>${esc(n0(other))}</b> system and server</span>
        </a>`;

      // ---- Blockers: things only a person can clear. Each filters the feed below.
      const msgwJobs = d.jobs.filter((j) => j.status === 'MSGW');
      const waiting = d.messages.filter((m) => m.needsReply).sort((a, b) => a.time - b.time);
      const held = d.jobQueues.filter((q) => q.status === 'HELD' && q.waiting > 0);
      const blockers = [
        { cat: 'replies', n: waiting.length, label: 'Replies waiting', lvl: 'critical', ctx: waiting.length ? `Oldest ${waiting[0].id}, ${ago(waiting[0].time).replace(/ ago$/, '')}` : 'Nothing to answer' },
        { cat: 'msgw', n: msgwJobs.length, label: 'Jobs in MSGW', lvl: 'warning', ctx: msgwJobs.length ? msgwJobs.slice(0, 2).map((j) => j.name).join(', ') + (msgwJobs.length > 2 ? ` +${msgwJobs.length - 2}` : '') : 'None stopped' },
        { cat: 'queues', n: held.length, label: 'Held job queues', lvl: 'warning', ctx: held.length ? `${held[0].name}, ${n0(held[0].waiting)} waiting` : 'All released' },
      ];
      // Shown as filters on the Needs attention list: the same items, counted, one tap to see only them.
      $('#ov-blockers').innerHTML = `<span class="bc-label">Blocked on a person</span>` + blockers.map((b) => `<button type="button" class="bchip ${b.n ? b.lvl : 'ok'}" data-ov-cat="${b.cat}" aria-pressed="${F.cat === b.cat}" title="${esc(b.ctx)}" ${b.n ? '' : 'disabled'}><b>${esc(n0(b.n))}</b>${esc(b.label)}</button>`).join('');

      // ---- Feed: severity tabs and the blocker filter.
      const CAT = { replies: ['IBMiInquiryWaiting'], msgw: ['IBMiJobInMSGW'], queues: ['IBMiJobQueueHeld'] };
      const nCrit = firing.filter((a) => a.severity === 'critical').length;
      $('#ov-sev').hidden = !firing.length; // nothing to filter when all is clear
      $('#ov-sev').innerHTML = [['all', `All ${firing.length}`], ['critical', `Critical ${nCrit}`], ['warning', `Warnings ${firing.length - nCrit}`]]
        .map(([k, l]) => `<button type="button" data-ov-sev="${k}" aria-pressed="${F.sev === k}">${esc(l)}</button>`).join('');
      const shown = firing.filter((a) => (F.sev === 'all' || a.severity === F.sev) && (!F.cat || CAT[F.cat].includes(a.name)));
      const catLabel = blockers.find((b) => b.cat === F.cat)?.label;
      $('#ov-filter').innerHTML = F.cat ? `<p class="filter-chip">Showing ${esc(catLabel)} <button type="button" class="linklike" data-ov-clear>Show all</button></p>` : '';
      // A job in MSGW and the inquiry it waits on are one problem: fold the job into the inquiry's row.
      const grouped = groupBlocked(shown);
      $('#ov-alerts').innerHTML = grouped.length
        ? `<ul class="list attention">${grouped.slice(0, 6).map((a) => alertRow(a, true)).join('')}</ul>${grouped.length > 6 ? `<p class="note"><a href="#alerts">${grouped.length - 6} more on the Alerts page</a></p>` : ''}`
        : firing.length ? `<p class="note feed-empty">Nothing in this filter. <button type="button" class="linklike" data-ov-clear>Show all ${firing.length}</button></p>`
          : empty('ok', 'All clear', `No alerts are firing on ${sys.name}.`);

      // ---- Subsystems and queues an operator watches, plus anything not in its normal state.
      const WATCH = ['QBATCH', 'QINTER'];
      const sbs = d.subsystems.filter((x) => WATCH.includes(x.name) || (x.status !== 'ACTIVE' && x.name !== 'QCMN'));
      const jq = d.jobQueues.filter((q) => q.status === 'HELD' || q.waiting > 0);
      $('#ov-work').innerHTML = [
        ...jq.map((q) => ({ name: q.name, lib: q.library, kind: 'Job queue', ok: q.status !== 'HELD', st: q.status === 'HELD' ? 'Held' : 'Released', detail: `${n0(q.waiting)} waiting` })),
        ...sbs.map((x) => ({ name: x.name, lib: x.library, kind: 'Subsystem', ok: x.status === 'ACTIVE', st: x.status === 'ACTIVE' ? 'Active' : 'Inactive', detail: `${n0(x.active)} ${x.active === 1 ? 'job' : 'jobs'}` })),
      ].slice(0, 5).map((r) => `<li><a href="#work"><span class="mono">${esc(r.name)}</span><span class="wm-kind">${esc(r.kind)} · ${esc(r.lib)}</span><span class="wm-detail">${esc(r.detail)}</span>${r.ok ? `<span class="wm-st">${esc(r.st)}</span>` : `<span class="tag off">${esc(r.st)}</span>`}</a></li>`).join('');

      // ---- Top CPU, rolled up: many copies of one server job read as one line with a count.
      const groups = new Map();
      for (const j of d.jobs) {
        const g = groups.get(j.name) || { name: j.name, jobs: [], cpu: 0 };
        g.jobs.push(j); g.cpu += j.cpuPct; groups.set(j.name, g);
      }
      const top = [...groups.values()].sort((a, b) => b.cpu - a.cpu).slice(0, 5);
      const max = Math.max(1, top[0]?.cpu || 0);
      $('#ov-top').innerHTML = top.map((g) => {
        const j = g.jobs[0], many = g.jobs.length > 1;
        const users = [...new Set(g.jobs.map((x) => x.user))];
        const meta = many ? `${j.subsystem || 'no subsystem'} · ${g.jobs.length} jobs · ${users.length === 1 ? users[0] : `${users.length} users`}`
          : `${j.subsystem || 'no subsystem'} · ${j.user}${j.number ? ` · ${j.number}` : ''}`;
        const insp = many ? '' : ` data-insp="job:${esc(jobId(j))}"`;
        return `<li><a href="#jobs?q=${encodeURIComponent(g.name)}"${insp} title="${many ? `Show the ${g.jobs.length} ${esc(g.name)} jobs` : 'Open this job'}"><span class="rank">${top.indexOf(g) + 1}</span>
          <span class="who"><b class="mono">${esc(g.name)}${many ? ` <span class="times">×${g.jobs.length}</span>` : ''}${!many && (j.status === 'MSGW' || j.status === 'LCKW') ? ` <span class="tag ${j.status === 'MSGW' ? 'crit' : 'warn'} st">${esc(j.status)}</span>` : ''}</b><span>${esc(meta)}</span></span>
          <span class="bar-cell">${meter((g.cpu / max) * 100)}<span class="num">${esc(pct(g.cpu))}</span></span></a></li>`;
      }).join('');

    },
  },

  alerts: {
    title: () => 'Alerts',
    subtitle: (d) => (d.alerts.source === 'alertmanager' ? 'Firing alerts come from Alertmanager. Pending and resolved alerts come from Lookout for i’s built-in rules.' : 'Lookout for i checks these rules on every collection. The same rules ship for Prometheus in ops/prometheus.'),
    mount(el) {
      el.innerHTML = `<div class="bar-row"><div id="al-tabs"></div><span class="bar-gap"></span><a class="bar-link" href="#incidents">Acknowledge, assign or resolve in Incidents${icon('chevron', 14)}</a></div><section class="card"><div id="al-list"></div></section>`;
      el.addEventListener('toggle', (e) => {
        const k = e.target.dataset?.key; if (!k) return;
        if (e.target.open) S.openAlerts.add(k); else S.openAlerts.delete(k);
      }, true);
      el.addEventListener('click', (e) => {
        const b = e.target.closest('#al-seg [data-k]'); if (!b) return;
        S.alertTab = b.dataset.k; render();
      });
    },
    update(d) {
      const a = d.alerts;
      $('#al-tabs').innerHTML = segmented('al-seg', [['firing', `Firing ${a.firing.length}`], ['pending', `Pending ${a.pending.length}`], ['resolved', `Resolved ${a.resolved.length}`]], S.alertTab, 'Alert state');
      const list = a[S.alertTab];
      const none = { firing: ['ok', 'Nothing is firing', 'Every rule is within its limits.'], pending: ['ok', 'Nothing pending', 'No condition is waiting out its duration.'], resolved: ['info', 'No resolved alerts', 'Alerts that fired and recovered in the last 24 hours appear here.'] }[S.alertTab];
      $('#al-list').innerHTML = list.length ? `<ul class="alert-list">${list.map((x) => alertRow(x)).join('')}</ul>` : empty(...none);
    },
  },

  incidents: {
    title: () => 'Incidents',
    subtitle: () => 'Lookout for i\u2019s own incident log. Acknowledging, assigning or resolving here only writes to Lookout for i \u2014 it never runs anything on the IBM i.',
    mount(el) {
      el.innerHTML = `<div class="inc-filters">
          <label class="search">${icon('search', 16)}<span class="sr">Search incidents</span><input id="inc-q" type="search" placeholder="Search incidents, rules and notes" autocomplete="off"></label>
          <div class="inc-segs"><div id="inc-status"></div><div id="inc-sev"></div><div id="inc-when"></div>
            <label class="popup"><span class="sr">Sort</span><select id="inc-sort"><option value="recent">Newest first</option><option value="oldest">Oldest first</option><option value="severity">Severity</option><option value="duration">Longest</option></select></label></div>
        </div>
        <p class="results" id="inc-count"></p>
        <section class="card"><ul class="inc-list" id="inc-list"></ul></section>`;
      const q = $('#inc-q', el); q.value = S.incFilter.q;
      const so = $('#inc-sort', el); so.value = S.incFilter.sort;
      so.addEventListener('change', () => { S.incFilter.sort = so.value; renderIncidentList(); });
      el.addEventListener('input', (e) => { if (e.target.id === 'inc-q') { S.incFilter.q = e.target.value; renderIncidentList(); } });
      el.addEventListener('click', (e) => {
        const seg = e.target.closest('#inc-status-seg [data-k], #inc-sev-seg [data-k], #inc-when-seg [data-k]'); if (!seg) return;
        if (seg.closest('#inc-status-seg')) S.incFilter.status = seg.dataset.k; else if (seg.closest('#inc-when-seg')) S.incFilter.when = seg.dataset.k; else S.incFilter.sev = seg.dataset.k;
        render();
      });
    },
    update() {
      const inc = S.incidents;
      const c = {
        all: inc.length,
        open: inc.filter((i) => i.status === 'firing' && !i.silenced).length,
        acknowledged: inc.filter((i) => i.status === 'acknowledged').length,
        resolved: inc.filter((i) => i.status === 'resolved').length,
      };
      $('#inc-status').innerHTML = segmented('inc-status-seg', [['all', `All ${c.all}`], ['open', `Open ${c.open}`], ['acknowledged', `Ack ${c.acknowledged}`], ['resolved', `Resolved ${c.resolved}`]], S.incFilter.status, 'Incident status');
      $('#inc-when').innerHTML = segmented('inc-when-seg', [['all', 'Any time'], ['24h', '24 h'], ['7d', '7 days']], S.incFilter.when, 'Started');
      $('#inc-sev').innerHTML = segmented('inc-sev-seg', [['all', 'All severities'], ['critical', 'Critical'], ['warning', 'Warning'], ['informational', 'Info']], S.incFilter.sev, 'Severity');
      renderIncidentList();
    },
  },

  trends: {
    title: () => 'Trends',
    subtitle: () => 'History kept by Lookout for i for the last 24 hours. Prometheus keeps 30 days.',
    mount(el) {
      el.innerHTML = `<div class="bar-row">${segmented('tr-range', Object.entries(RANGE_LABEL), S.range, 'Time range')}<span class="bar-gap"></span><span class="bar-label" id="tr-hover-l">Hover</span>${segmented('tr-hover', [['one', 'One chart'], ['all', 'All charts']], S.hoverSync, 'Hover shows the time on')}</div>
        <div class="grid">
          <section class="card s6"><div class="card-head"><h2>CPU</h2><p id="tr-cpu-note"></p></div><div class="chart short" id="tr-cpu"></div><div class="legend"><span><i style="background:var(--chart-1)"></i>Average</span><span><i style="background:var(--chart-1);opacity:.35"></i>Peak</span></div></section>
          <section class="card s6"><div class="card-head"><h2>System ASP</h2><p id="tr-asp-note"></p></div><div class="chart short" id="tr-asp"></div><p class="note" id="tr-forecast"></p></section>
          <section class="card s6"><div class="card-head"><h2>Active jobs</h2><p id="tr-jobs-note"></p></div><div class="chart short" id="tr-jobs"></div></section>
          <section class="card s6"><div class="card-head"><h2>Work waiting on people</h2><p id="tr-wait-note"></p></div><div class="chart short" id="tr-wait"></div><div class="legend"><span><i style="background:var(--orange)"></i>Jobs in MSGW</span><span><i style="background:var(--red)"></i>Messages waiting for a reply</span></div></section>
          <section class="card s12"><div class="card-head"><h2>Alerts in this range</h2><p id="tr-ev-n"></p></div><p class="card-note">Marked as dots along the top of the CPU chart, so you can see what else was happening when they started.</p><ul class="list ev-list" id="tr-ev"></ul></section>
        </div>`;
      const tf = (t) => (S.range === '1h' ? hm(t) : new Date(t).toLocaleTimeString([], { hour: 'numeric' }));
      const base = { series: [], xFmt: tf, nowLabel: true };
      S.charts.cpu = lineChart($('#tr-cpu'), { ...base, yMax: 100, yFmt: (v, tip) => (tip ? pct(v) : `${Math.round(v)}%`), thresholds: [{ v: ALERT_LIMITS.cpuPct, label: `${ALERT_LIMITS.cpuPct}%`, color: 'var(--orange)' }] });
      S.charts.asp = lineChart($('#tr-asp'), { ...base, yFmt: (v, tip) => (tip ? `${v.toFixed(2)}%` : `${v.toFixed(1)}%`) });
      S.charts.jobs = lineChart($('#tr-jobs'), { ...base, yFmt: (v) => n0(v) });
      S.charts.wait = lineChart($('#tr-wait'), { ...base, yFmt: (v) => n0(v) });
      setHoverSync(S.hoverSync === 'all');
      el.addEventListener('click', async (e) => {
        const h = e.target.closest('#tr-hover [data-k]');
        if (h) {
          S.hoverSync = h.dataset.k; remember('hover-sync', S.hoverSync);
          $$('#tr-hover button').forEach((x) => x.setAttribute('aria-pressed', String(x === h)));
          setHoverSync(S.hoverSync === 'all');
          return;
        }
        const b = e.target.closest('#tr-range [data-k]'); if (!b) return;
        S.range = b.dataset.k; remember('range', S.range);
        $$('#tr-range button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        await loadHistory(true); render();
      });
    },
    update() {
      const h = S.history;
      if (!h?.points?.length) return;
      const P = h.points;
      const to = Date.now(), from = to - h.range;
      const pick = (k) => P.map((p) => ({ t: p.t, v: p[k] }));
      // Alerts that started in the range, from the incident log, as annotations on the CPU chart and as a list.
      const evs = (S.incidents || []).filter((i) => i.kind !== 'message' && (i.startedFiring || i.firstSeen) >= from && (i.startedFiring || i.firstSeen) <= to)
        .sort((a, b) => (b.startedFiring || b.firstSeen) - (a.startedFiring || a.firstSeen));
      const sevColor = (sv) => (sv === 'critical' ? 'var(--red)' : sv === 'warning' ? 'var(--orange)' : 'var(--label-3)');
      S.charts.cpu.update({ from, to, marks: evs.map((i) => ({ t: i.startedFiring || i.firstSeen, color: sevColor(i.severity) })), series: [{ name: 'Average', color: 'var(--chart-1)', values: pick('cpu'), fill: true }, { name: 'Peak', color: 'var(--chart-1)', values: pick('cpuMax'), faint: true, width: 1.5 }] });
      $('#tr-ev-n').textContent = evs.length ? `${evs.length} in the last ${RANGE_LABEL[S.range]}` : '';
      $('#tr-ev').innerHTML = evs.length ? evs.map((i) => `<li><time>${esc(hm(i.startedFiring || i.firstSeen))}</time>${glyph(i.status === 'resolved' ? 'resolved' : SEV_GLYPH[i.severity] || 'warning', 16)}<div class="grow"><p class="title">${esc(i.title)}${resourceOf(i.labels) ? `<span class="res mono">${esc(resourceOf(i.labels))}</span>` : ''}</p><p class="sub">${esc(i.summary)}</p></div><span class="ev-state">${i.status === 'resolved' ? `Resolved after ${esc(span((i.resolution?.at || i.endsAt) - (i.startedFiring || i.firstSeen)))}` : i.status === 'acknowledged' ? 'Acknowledged' : 'Still firing'}</span></li>`).join('')
        : `<li class="ev-empty">${empty('ok', 'No alerts started in this range', 'Choose a longer range to look further back.')}</li>`;
      const peak = P.reduce((a, p) => (p.cpuMax > a.cpuMax ? p : a), P[0]);
      $('#tr-cpu-note').textContent = `Peak ${pct(peak.cpuMax)} at ${hm(peak.t)}`;

      const asp = pick('asp');
      const lo = Math.max(0, Math.floor(Math.min(...asp.map((p) => p.v)) - 0.5)), hi = Math.min(100, Math.ceil(Math.max(...asp.map((p) => p.v)) + 0.5));
      S.charts.asp.update({ from, to, yMin: lo, yMax: hi, series: [{ name: 'Used', color: 'var(--chart-1)', values: asp, fill: true }],
        thresholds: [[THRESHOLDS.asp[0], 'var(--orange)'], [THRESHOLDS.asp[1], 'var(--red)']].filter(([v]) => v >= lo && v <= hi).map(([v, color]) => ({ v, color, label: `${v}%` })) });
      $('#tr-asp-note').textContent = `Now ${pct(asp.at(-1).v)}`;
      $('#tr-forecast').textContent = forecast(asp);

      const jobs = pick('active');
      S.charts.jobs.update({ from, to, series: [{ name: 'Active jobs', color: 'var(--chart-1)', values: jobs, fill: true }] });
      $('#tr-jobs-note').textContent = `Between ${n0(Math.min(...jobs.map((p) => p.v)))} and ${n0(Math.max(...jobs.map((p) => p.v)))}`;
      const mw = pick('msgw'), rp = pick('replies');
      S.charts.wait.update({ from, to, yMax: Math.max(3, ...mw.map((p) => p.v), ...rp.map((p) => p.v)), series: [{ name: 'MSGW', color: 'var(--orange)', values: mw, width: 4 }, { name: 'Replies', color: 'var(--red)', values: rp, width: 1.75 }] });
      $('#tr-wait-note').textContent = `Now ${mw.at(-1).v} in MSGW, ${rp.at(-1).v} waiting`;
    },
  },

  capacity: {
    title: () => 'Capacity planning',
    subtitle: () => 'System ASP and disk headroom, with a straight-line estimate of when thresholds are reached. An estimate from recent history, not a guarantee.',
    mount(el) {
      el.innerHTML = `<div class="grid">
        <section class="card s8"><div class="card-head"><h2>System ASP forecast</h2><p id="cap-note"></p></div>
          <div class="chart short" id="cap-chart"></div>
          <p class="note" id="cap-caveat"></p></section>
        <section class="card s4"><div class="card-head"><h2>Reaches threshold</h2></div><div id="cap-thresholds"></div></section>
        <section class="card s12"><div class="card-head"><h2>Disk units by how full they are</h2><p id="cap-disk-n"></p></div><div id="cap-disks"></div></section>
      </div>`;
      S.charts.capAsp = lineChart($('#cap-chart'), { series: [], yFmt: (v, tip) => (tip ? `${v.toFixed(2)}%` : `${v.toFixed(1)}%`), xFmt: (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric' }), nowLabel: true });
      S.capHistoryAt = 0;
    },
    update(d) {
      if (Date.now() - (S.capHistoryAt || 0) > 60e3 && S.provider) {
        S.capHistoryAt = Date.now();
        S.provider.history('24h').then((h) => { S.capHistory = h; if (S.view === 'capacity') renderCapacity(d); }).catch(() => {});
      }
      renderCapacity(d);
    },
  },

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
      $('#job-types').innerHTML = segmented('job-seg', TYPE_FILTERS.map(([k, l]) => [k, `${l} ${count(k)}`]), S.type, 'Job type');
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
      jobs.sort((a, b) => ((b.status === 'MSGW') - (a.status === 'MSGW')) || (typeof a[key] === 'number' ? a[key] - b[key] : String(a[key]).localeCompare(String(b[key]))) * dir);
      $('#job-insights').innerHTML = jobInsights(d.jobs);
      const filtered = q || S.jobSbs || S.type !== 'all';
      $('#job-results').innerHTML = filtered ? `Showing ${n0(jobs.length)} of ${n0(d.jobs.length)} <button type="button" class="linklike" data-job-clear>Clear filters</button>` : '';
      $('#job-table').innerHTML = jobTable(jobs);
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
      $('#msg-w-n').innerHTML = `<span class="mono">${esc(qn)}</span>${w.length ? ` · ${w.length} ${w.length === 1 ? 'message' : 'messages'}` : ''}`;
      $('#msg-r-n').innerHTML = `<span class="mono">${esc(qn)}</span> · ${r.length} ${r.length === 1 ? 'message' : 'messages'}`;
      $('#msg-w').innerHTML = w.length ? w.map(row).join('') : empty('ok', 'No replies needed', 'No job is waiting on the operator.');
      $('#msg-r').innerHTML = r.length ? r.map(row).join('') : empty('info', 'The queue is empty', 'New messages in QSYSOPR show up here.');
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
      $('#st-asp').innerHTML = `<div class="card-head"><h2>System ASP</h2><p>Warning at ${THRESHOLDS.asp[0]}%, critical at ${THRESHOLDS.asp[1]}%</p></div>
        <div class="asp-row"><div class="figure"><b>${esc(pct(s.aspUsedPct))}</b><small>used</small></div>
          <dl class="asp-facts"><div><dt>Used</dt><dd>${esc(gb(s.aspTotalGB * s.aspUsedPct / 100))}</dd></div><div><dt>Free</dt><dd>${esc(gb(s.aspTotalGB * (1 - s.aspUsedPct / 100)))}</dd></div><div><dt>Total</dt><dd>${esc(gb(s.aspTotalGB))}</dd></div></dl></div>
        <div class="th-meter">${meter(s.aspUsedPct, l === 'ok' ? '' : l, true)}${THRESHOLDS.asp.map((t, k) => `<span class="th ${k ? 'crit' : 'warn'}" style="left:${t}%"><span>${t}%</span></span>`).join('')}</div>
        <p class="asp-verdict">${badge(l, l === 'ok' ? 'Under the threshold' : l === 'warning' ? 'Over the warning threshold' : 'Over the critical threshold')}<span>${l === 'ok' ? `${esc(pct(THRESHOLDS.asp[0] - s.aspUsedPct))} below the warning line.` : l === 'warning' ? `${esc(gb(s.aspTotalGB * (THRESHOLDS.asp[1] - s.aspUsedPct) / 100))} left before the critical line at ${THRESHOLDS.asp[1]}%.` : 'Free space now, before jobs fail to allocate storage.'} <a href="#capacity">See the forecast</a></span></p>`;
      const units = [...d.disks].sort((a, b) => a.asp - b.asp || a.unit - b.unit);
      const over = units.filter((u) => u.pctUsed >= THRESHOLDS.disk[0]).length;
      $('#st-n').textContent = `${units.length} units · ${over ? `${over} over ${THRESHOLDS.disk[0]}%` : `all under ${THRESHOLDS.disk[0]}%`}`;
      $('#st-units').innerHTML = `<div class="scroll"><table class="stack"><thead><tr><th>Unit</th><th>ASP</th><th>Resource</th><th>Type</th><th class="num">Capacity</th><th>Used</th><th class="num">Busy</th></tr></thead><tbody>
        ${units.map((u) => { const ul = level(u.pctUsed, THRESHOLDS.disk); return `<tr data-insp="disk:${esc(u.unit)}"><td>${esc(u.unit)}</td><td>${esc(u.asp)}</td><td class="mono">${esc(u.resource)}</td><td class="mono">${esc(u.type)}</td><td class="num">${esc(gb(u.capacityGB))}</td>
        <td><div class="bar-cell">${meter(u.pctUsed, ul === 'ok' ? '' : ul)}<span class="num">${esc(pct(u.pctUsed))}</span></div></td><td class="num">${esc(pct(u.busyPct))}</td></tr>`; }).join('')}</tbody></table></div>`;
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
      $('#wk-s-f').innerHTML = segmented('wk-s-seg', [['all', `All ${d.subsystems.length}`], ['active', `Active ${act}`], ['inactive', `Inactive ${ina}`]], F.s, 'Subsystem status');
      $('#wk-q-f').innerHTML = segmented('wk-q-seg', [['all', `All ${d.jobQueues.length}`], ['held', `Held ${held}`], ['waiting', `Jobs waiting ${wait}`]], F.q, 'Job queue status');
      $('#wk-s-n').textContent = `${act} of ${d.subsystems.length} active. Each subsystem lists the job queues it serves.`;
      const sbs = d.subsystems.filter((s) => F.s === 'all' || (F.s === 'active') === (s.status === 'ACTIVE'));
      const sbsState = new Map(d.subsystems.map((s) => [s.name, s.status]));
      // A subsystem with the queues it takes work from, and any of them held: the relationship an operator
      // otherwise reads off WRKSBSD and WRKJOBQ separately.
      $('#wk-s').innerHTML = sbs.length ? `<div class="list">${sbs.map((s) => {
        const qs = d.jobQueues.filter((q) => q.subsystem === s.name);
        const qline = qs.length ? `<p class="sub rel">Queues ${qs.map((q) => `<span class="mono${q.status === 'HELD' ? ' held' : ''}">${esc(q.library)}/${esc(q.name)}${q.status === 'HELD' ? ' (held)' : ''}</span>`).join(', ')}</p>` : '';
        return `<div data-insp="sbs:${esc(s.library)}/${esc(s.name)}"><div class="grow"><p class="title mono">${esc(s.library)}/${esc(s.name)}</p><p class="sub">${s.status === 'ACTIVE' ? `${s.active} active ${s.active === 1 ? 'job' : 'jobs'}${s.max ? `, maximum ${s.max}` : ''}` : 'Not started'}</p>${qline}</div>${s.status === 'ACTIVE' ? badge('ok', 'Active') : badge('pending', 'Inactive')}</div>`;
      }).join('')}</div>` : empty('info', 'None in this filter', 'Choose All to see every subsystem.');
      const jq = d.jobQueues.filter((q) => F.q === 'all' || (F.q === 'held' ? q.status === 'HELD' : q.waiting > 0));
      $('#wk-q').innerHTML = jq.length ? `<div class="list">${jq.map((q) => {
        const srv = q.subsystem ? `, served by <span class="mono">${esc(q.subsystem)}</span>${sbsState.get(q.subsystem) && sbsState.get(q.subsystem) !== 'ACTIVE' ? ' <span class="warn-text">(not started)</span>' : ''}` : ', not attached to a subsystem';
        return `<div data-insp="jobq:${esc(q.library)}/${esc(q.name)}"><div class="grow"><p class="title mono">${esc(q.library)}/${esc(q.name)}</p><p class="sub">${esc(n0(q.waiting))} waiting${srv}</p></div>${q.status === 'HELD' ? badge(q.waiting ? 'warning' : 'pending', 'Held') : badge('ok', 'Released')}</div>`;
      }).join('')}</div>` : empty('ok', 'None in this filter', F.q === 'held' ? 'No job queue is held.' : 'No jobs are waiting in any queue.');
    },
  },

  summary: {
    title: () => 'Summary',
    subtitle: () => 'An executive report you can read at a glance: a verdict, a traffic light per partition, and what needs attention — with capacity, availability and incidents below.',
    mount(el) {
      const types = [['daily', 'Daily health'], ['weekly', 'Weekly infrastructure'], ['monthly', 'Monthly availability']];
      const envs = ['all', 'PROD', 'UAT', 'DEV', 'DR'];
      el.innerHTML = `<div class="grid">
        <section class="card s12 rep-controls">
          <div class="rep-pick">
            <div class="form-row"><span class="label">Report</span>${segmented('sm-type', types, S.summary.type, 'Report type')}</div>
            <div class="field-row"><label for="sm-env" class="label">Systems</label>
              <select id="sm-env" class="popup">${envs.map((e) => `<option value="${e}" ${e === S.summary.env ? 'selected' : ''}>${e === 'all' ? 'All environments' : e}</option>`).join('')}</select></div>
          </div>
          <div class="rep-actions">
            <button class="btn" id="sm-print" type="button" aria-label="Open / print (PDF), opens in a new window" title="Opens in a new window">${icon('report', 16)}Open / print (PDF)${icon('external', 14)}</button>
            <button class="btn" id="sm-csv" type="button">${icon('download', 16)}CSV</button>
          </div>
        </section>
        <section class="card s12" id="sm-body"><div class="empty"><span class="spinner"></span></div></section>
      </div>`;
      el.addEventListener('click', async (e) => {
        const t = e.target.closest('#sm-type [data-k]');
        if (t) { S.summary.type = t.dataset.k; remember('summary.type', S.summary.type); $$('#sm-type button').forEach((b) => b.setAttribute('aria-pressed', String(b === t))); loadSummary(true); return; }
        if (e.target.closest('#sm-print')) return downloadSummary('pdf');
        if (e.target.closest('#sm-csv')) return downloadSummary('csv');
      });
      el.addEventListener('change', (e) => { if (e.target.id === 'sm-env') { S.summary.env = e.target.value; remember('summary.env', S.summary.env); loadSummary(true); } });
      loadSummary(true);
    },
    update() {},
  },

  scheduled: {
    title: () => 'Scheduled reports',
    subtitle: () => 'Reports that generate on a cadence — daily, weekly or monthly. Set them up here; a deployed server writes each one and can hand it to your delivery step.',
    mount(el) {
      el.innerHTML = `<div class="grid">
        <section class="card s7"><div class="card-head"><h2>Schedules</h2><p id="sch-note"></p></div><div id="sch-list"><div class="empty"><span class="spinner"></span></div></div></section>
        <section class="card s5" id="sch-new-card"><div class="card-head"><h2>New schedule</h2></div><div id="sch-new"></div></section>
      </div>`;
      el.addEventListener('click', (e) => onScheduleClick(e));
      el.addEventListener('submit', (e) => { e.preventDefault(); if (e.target.id === 'sch-form') saveSchedule(); });
      loadSchedules();
    },
    update() {},
  },

  reports: {
    title: () => 'Export data',
    subtitle: () => 'Download performance history as an Excel workbook or a CSV file. The workbook has a summary per day, then CPU, Memory and Disk sheets. The CSV has every measure for every interval in one table.',
    mount(el) {
      if (!REPORT.PERIODS.length) {
        el.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
        reportModules().then(() => { S.mounted = null; render(); });
        return;
      }
      const R = S.report;
      const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();
      if (!zones.includes(R.tz)) zones.unshift(R.tz);
      el.innerHTML = `<div class="grid">
        <section class="card s7">
          <div class="card-head"><h2>New report</h2></div>
          <form class="form" id="rp-form">
            <div class="form-row"><span class="label" id="rp-range-l">Dates</span><div class="range-wrap"><button id="rp-range" aria-describedby="rp-range-l"></button></div>
              <p class="hint">Choose a quick range, or pick a first and a last day on the calendar.</p></div>
            <div class="form-row"><label for="rp-interval">Interval</label><div class="field-row">
              <select id="rp-interval" class="popup">${REPORT.INTERVALS.map((i) => `<option value="${i.ms / 60e3}" ${i.ms / 60e3 === R.interval ? 'selected' : ''}>${i.label}</option>`).join('')}</select>
            </div><p class="hint">Each row is one interval: the average of every collection in it, and the highest CPU.</p></div>
            <div class="form-row"><span class="label">Format</span><div>${segmented('rp-format', [['xlsx', 'Excel workbook'], ['csv', 'CSV']], R.format, 'Format')}</div></div>
            <div class="form-row"><label for="rp-tz">Time zone</label><div class="field-row">
              <select id="rp-tz" class="popup" style="max-width:100%">${zones.map((z) => `<option ${z === R.tz ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select>
            </div><p class="hint">Days start at midnight here, and times in the file are local to it.</p></div>
          </form>
          <div class="export-bar"><p class="summary" id="rp-summary">Working out the period…</p>
            <button class="btn primary" id="rp-go" type="button">${icon('download', 16)}<span id="rp-go-label">Export</span></button></div>
          <p class="status-line" id="rp-status" role="status" aria-live="polite"></p>
        </section>
        <section class="card s5"><div class="card-head"><h2>What’s inside</h2></div><ul class="sheets" id="rp-sheets"></ul><div id="rp-source" style="margin-top:16px"></div></section>
        <section class="card s12"><div class="card-head"><h2>Preview</h2><p id="rp-prev-note"></p></div>
          <div class="chart short" id="rp-chart"></div>
          <div class="legend"><span><i style="background:var(--blue)"></i>CPU average</span><span><i style="background:var(--indigo)"></i>CPU peak</span></div>
          <div class="scroll" style="margin-top:16px"><table class="preview-table stack" id="rp-table"></table></div></section>
      </div>`;
      S.charts.report = lineChart($('#rp-chart'), { series: [], yMax: 100, yFmt: (v, tip) => (tip ? pct(v) : `${Math.round(v)}%`), thresholds: [{ v: ALERT_LIMITS.cpuPct, label: `${ALERT_LIMITS.cpuPct}%`, color: 'var(--orange)' }], xFmt: (t) => fmtIn(t, S.report.tz, { month: 'short', day: 'numeric' }), tipTime: (t) => fmtIn(t, S.report.tz, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) });

      // Dates are calendar days in the report's time zone.
      const dayIn = (t) => { const w = REPORT.series.wall(t, R.tz); return REPORT.series.dayKey(w); };
      const resolve = (key) => { const { from, to } = REPORT.series.periodRange(key, { tz: R.tz }); return { from: dayIn(from), to: dayIn(to - 1) }; };
      const start = R.period === 'custom' && R.fromDate && R.toDate ? { preset: 'custom', from: R.fromDate, to: R.toDate } : { preset: R.period === 'custom' ? '7d' : R.period, ...resolve(R.period === 'custom' ? '7d' : R.period) };
      Object.assign(R, { period: start.preset, fromDate: start.from, toDate: start.to });
      const picker = dateRangePicker($('#rp-range'), {
        value: start, today: dayIn(Date.now()), maxDays: REPORT.series.LIMITS.maxDays,
        presets: REPORT.PERIODS.filter((p) => p.key !== 'custom'), resolve,
        onChange: (v) => {
          Object.assign(R, { period: v.preset, fromDate: v.from, toDate: v.to });
          remember('report.period', R.period); remember('report.from', R.fromDate); remember('report.to', R.toDate);
          reportPreview();
        },
      });
      const changed = () => {
        const tzChanged = R.tz !== $('#rp-tz').value;
        R.interval = +$('#rp-interval').value; R.tz = $('#rp-tz').value;
        if (tzChanged) {
          picker.setToday(dayIn(Date.now()));
          if (R.period !== 'custom') { const v = resolve(R.period); Object.assign(R, { fromDate: v.from, toDate: v.to }); picker.set(v); }
        }
        remember('report.interval', R.interval); remember('report.tz', R.tz);
        reportPreview();
      };
      el.addEventListener('change', (e) => { if (e.target.closest('#rp-form')) changed(); });
      el.addEventListener('click', async (e) => {
        const f = e.target.closest('#rp-format [data-k]');
        if (f) { R.format = f.dataset.k; remember('report.format', R.format); $$('#rp-format button').forEach((b) => b.setAttribute('aria-pressed', String(b === f))); reportSummary(); return; }
        if (e.target.closest('#rp-go')) { await reportExport(); return; }
        const c = e.target.closest('[data-copy]');
        if (c) {
          try { await navigator.clipboard.writeText(new URL(c.dataset.copy, location.href).href); c.lastChild.textContent = 'Copied'; } catch { c.lastChild.textContent = 'Copy failed'; }
          setTimeout(() => { c.lastChild.textContent = 'Copy link'; }, 1500);
        }
      });
      reportPreview();
    },
    update() {},
  },

  history: {
    title: () => 'System history',
    subtitle: () => 'IPLs, PTF levels and maintenance activity for this partition.',
    mount(el) {
      el.innerHTML = `<div id="hist"></div>`;
      el.addEventListener('click', (e) => { const seg = e.target.closest('#hist-seg [data-k]'); if (seg) { S.histFilter = seg.dataset.k; renderHistory(); } });
    },
    update() { renderHistory(); },
  },

  ha: {
    title: () => 'HA / MIMIX',
    subtitle: () => 'Replication status between this partition and its HA partner.',
    mount(el) { el.innerHTML = `<div id="ha"></div>`; },
    update() { renderHa(); },
  },

  backup: {
    title: () => 'Backups',
    subtitle: () => 'Save history and coverage for this partition.',
    mount(el) { el.innerHTML = `<div id="bk"></div>`; },
    update() { renderBackup(); },
  },

  audit: {
    title: () => 'Audit log',
    subtitle: () => 'Security-relevant actions — sign-ins, incident changes and exports.',
    mount(el) { el.innerHTML = `<div id="audit"></div>`; },
    update() { renderAudit(); },
  },

  users: {
    title: () => 'Users',
    subtitle: () => 'Accounts and their access level.',
    mount(el) { el.innerHTML = `<div id="users"></div>`; },
    update() { renderUsers(); },
  },

  health: {
    title: () => 'Collector health',
    subtitle: () => 'How well Lookout for i itself is doing its job, measured against its service level objectives.',
    mount(el) {
      el.innerHTML = `<div class="grid">
        <section class="card s6" id="hl-avail"></section><section class="card s6" id="hl-speed"></section>
        <section class="card s12"><div class="card-head"><h2>Collection time</h2>${segmented('hl-range', Object.entries(RANGE_LABEL), S.range, 'Time range')}</div><div class="chart short" id="hl-chart"></div>
          <div class="legend"><span><i style="background:var(--blue)"></i>Slowest collection in each interval</span><span><i style="background:var(--red)"></i>Failed collection</span></div></section>
        <section class="card s4"><div class="card-head"><h2>Query time</h2><p>Last collection</p></div><div id="hl-q"></div></section>
        <section class="card s4"><div class="card-head"><h2>Service</h2></div><ul class="list kv" id="hl-svc"></ul></section>
        <section class="card s4"><div class="card-head"><h2>Integrations</h2></div><ul class="list" id="hl-int"></ul></section>
        <section class="card s12"><div class="card-head"><h2>Endpoints</h2><p>For Prometheus, load balancers and Kubernetes probes</p></div><ul class="list" id="hl-ep"></ul></section>
      </div>`;
      S.charts.coll = lineChart($('#hl-chart'), { series: [], yFmt: (v) => ms(v), thresholds: [{ v: 2000, label: '2 s objective', color: 'var(--orange)' }], nowLabel: true, xFmt: (t) => (S.range === '1h' ? hm(t) : new Date(t).toLocaleTimeString([], { hour: 'numeric' })) });
      el.addEventListener('click', async (e) => {
        const c = e.target.closest('[data-copy]');
        if (c) {
          try { await navigator.clipboard.writeText(new URL(c.dataset.copy, location.href).href); c.lastChild.textContent = 'Copied'; } catch { c.lastChild.textContent = 'Copy failed'; }
          setTimeout(() => { c.lastChild.textContent = 'Copy'; }, 1500);
          return;
        }
        const b = e.target.closest('#hl-range [data-k]'); if (!b) return;
        S.range = b.dataset.k; remember('range', S.range);
        $$('#hl-range button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        await loadHistory(true); render();
      });
    },
    update(d) {
      const h = d.health, slo = h.slo;
      const sloCard = (title, actual, target, budget, what) => {
        const st = budget <= 0 ? 'critical' : budget < 0.25 ? 'warning' : 'ok';
        return `<div class="card-head"><h2>${title}</h2>${badge(st, st === 'ok' ? 'Meeting objective' : st === 'warning' ? 'Budget running low' : 'Objective missed')}</div>
          <div class="figure"><b>${esc(pct2(actual))}</b><small>${esc(what)}, last 24 hours</small></div>
          <p class="note" style="margin:10px 0 6px">Objective ${esc(pct2(target).replace('.00', ''))}. ${esc(`${Math.round(budget * 100)}% of the error budget is left.`)}</p>
          ${meter(budget * 100, st === 'ok' ? 'ok-green' : st, true)}`;
      };
      $('#hl-avail').innerHTML = sloCard('Availability', h.availability, slo.availabilityTarget, h.availabilityBudget, `of ${n0(h.collections)} collections succeeded`);
      $('#hl-speed').innerHTML = sloCard('Speed', h.latency, slo.latencyTarget, h.latencyBudget, `finished within ${ms(slo.latencyMs)}`);
      const c = S.history?.collector;
      if (c?.length) {
        S.charts.coll.update({ from: Date.now() - S.history.range, to: Date.now(), series: [{ name: 'Slowest', color: 'var(--blue)', values: c.filter((x) => x.worstMs > 0).map((x) => ({ t: x.t, v: x.worstMs })) }], marks: c.filter((x) => x.fails).map((x) => ({ t: x.t, color: 'var(--red)' })) });
      }
      const q = Object.entries(h.queryMs || {}).sort((a, b) => b[1] - a[1]);
      const qmax = Math.max(1, ...q.map(([, v]) => v));
      const qe = h.queryErrors || {}, qf = h.queryFallbacks || {};
      $('#hl-q').innerHTML = q.length ? `<ul class="list">${q.map(([k, v]) => (qe[k] || qf[k]
        ? `<li>${glyph(qe[k] ? 'warning' : 'info')}<div class="grow"><p class="title mono">${esc(k)}</p><p class="sub">${esc(qe[k] || qf[k])}</p></div><span class="end">${esc(ms(v))}</span></li>`
        : `<li><span class="mono" style="width:92px">${esc(k)}</span><div class="grow">${meter((v / qmax) * 100)}</div><span class="end">${esc(ms(v))}</span></li>`)).join('')}</ul>` : empty('info', 'No timings yet', 'Timings appear after the first collection.');
      const it = d.integrations || {};
      $('#hl-svc').innerHTML = [
        ['Version', h.version], ['Mode', d.source === 'live' ? 'Live IBM i' : 'Demo data'],
        ['Started', dayTime(h.startedAt)], ['Uptime', span(Date.now() - h.startedAt)],
        ['Collects every', span(it.intervalMs || S.interval)],
        ['Last collection', h.lastSuccess ? ago(h.lastSuccess) : 'Not yet'],
        ['Last error', h.lastError ? `${ago(h.lastError.t)}: ${h.lastError.message}` : 'None'],
      ].map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join('');
      const demo = it.simulated;
      const scrape = it.prometheus?.lastScrape;
      const am = it.alertmanager || {};
      const rows = [
        ['Prometheus', demo ? 'Runs in the Docker Compose stack, not in this demo.' : scrape ? `Last scraped ${ago(scrape)}.` : 'Has not scraped /metrics yet.', demo ? 'pending' : scrape && Date.now() - scrape < 120e3 ? 'ok' : 'warning', demo ? 'Demo' : scrape ? 'Scraping' : 'Waiting'],
        ['Alertmanager', !am.configured ? 'Not configured. Set ALERTMANAGER_URL to show its alerts here.' : am.ok ? 'Connected. Firing alerts come from Alertmanager.' : `Not reachable: ${am.error || 'no answer yet'}.`, !am.configured ? 'pending' : am.ok ? 'ok' : 'critical', !am.configured ? 'Off' : am.ok ? 'Connected' : 'Error'],
        ['Grafana', it.grafana?.url ? 'Dashboards for 30 days of history.' : 'Set GRAFANA_URL to link the Lookout for i dashboard.', it.grafana?.url ? 'ok' : 'pending', it.grafana?.url ? 'Linked' : 'Off'],
      ];
      $('#hl-int').innerHTML = rows.map(([n, text, st, word], i) => `<li><div class="grow"><p class="title">${i === 2 && it.grafana?.url ? `<a href="${esc(it.grafana.url)}" target="_blank" rel="noopener">${n} ${icon('external', 14)}</a>` : n}</p><p class="sub">${esc(text)}</p></div>${badge(st, word)}</li>`).join('');
      const eps = [['/metrics', 'Prometheus metrics: IBM i and Lookout for i itself'], ['/healthz', 'Liveness: the process is up'], ['/readyz', 'Readiness: the last collection is recent'], ['/api/snapshot', 'Everything on this dashboard, as JSON'], ['/api/history?range=24h', 'Bucketed history for charts']];
      $('#hl-ep').innerHTML = demo
        ? `<li><div class="grow"><p class="title">Not available in the demo</p><p class="sub">These endpoints are served by the Lookout for i server. Run it with npm start or Docker Compose.</p></div></li>`
        : eps.map(([p, t]) => `<li><div class="grow"><p class="title mono">${esc(p)}</p><p class="sub">${esc(t)}</p></div><button class="copy" type="button" data-copy="${esc(p.slice(1))}">${icon('copy', 14)}<span>Copy</span></button></li>`).join('');
    },
  },
};

function fleetTile(ic, c, label, big, sub) {
  return `<div class="fl-tile" style="--c:${c}"><span class="fl-h">${icon(ic, 15)}${esc(label)}</span><b>${esc(String(big))}</b><span class="fl-sub">${esc(sub)}</span></div>`;
}

function systemCard(sys) {
  const s = sys.snapshot; if (!s) return '';
  const hs = systemHealth(sys), st = s.status;
  const msgw = s.jobs.filter((j) => j.status === 'MSGW').length;
  const activeNow = sys.id === S.provider?.activeSystem;
  return `<button type="button" class="fleet-card ${hs.state}${activeNow ? ' active' : ''}" data-system="${esc(sys.id)}">
    <div class="fc-top">${glyph(hs.state, 18)}<div class="fc-name"><b>${esc(sys.name)}</b><span>${esc(sys.model || '')}</span></div>${badge(hs.connected ? 'ok' : 'critical', hs.connected ? 'Connected' : 'Lost')}</div>
    <div class="fc-metrics">
      <div><span>CPU</span><b>${esc(pct(st.cpuPct))}</b></div>
      <div><span>System ASP</span><b>${esc(pct(st.aspUsedPct))}</b></div>
      <div><span>Active jobs</span><b>${esc(n0(st.activeJobs))}</b></div>
      <div><span>In MSGW</span><b>${esc(n0(msgw))}</b></div>
    </div>
    <div class="fc-foot"><span class="mono">${esc(sys.release)}</span><span>${s.health?.lastSuccess ? `updated ${esc(ago(s.health.lastSuccess))}` : '\u2014'}</span></div>
  </button>`;
}

function compareTable(fleet) {
  return `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>Env</th><th class="num">CPU</th><th class="num">System ASP</th><th class="num">Active jobs</th><th class="num">MSGW</th><th class="num">Firing</th></tr></thead><tbody>${fleet.map((sys) => {
    const s = sys.snapshot; if (!s) return '';
    const st = s.status, msgw = s.jobs.filter((j) => j.status === 'MSGW').length, f = s.alerts.firing.length, hs = systemHealth(sys);
    return `<tr class="${sys.id === S.provider?.activeSystem ? 'active' : ''}"><td><button type="button" class="linklike" data-system="${esc(sys.id)}">${glyph(hs.state, 14)} ${esc(sys.name)}</button></td><td>${envTag(sys.env)}</td><td class="num">${esc(pct(st.cpuPct))}</td><td class="num">${esc(pct(st.aspUsedPct))}</td><td class="num">${esc(n0(st.activeJobs))}</td><td class="num">${esc(n0(msgw))}</td><td class="num">${n0(f)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

// ---------- IBM i infrastructure modules (history, HA/MIMIX, backup) ----------
function opsSys() {
  const id = S.provider?.activeSystem;
  const cfg = S.provider?.systems?.find?.((x) => x.id === id);
  if (cfg) return cfg;
  const s = S.data?.system || {};
  return { id: s.name || 'SYSTEM', env: s.env || 'PROD', release: s.release || 'V7R5M0' };
}
// History, HA and backup pages run on simulated data whenever the rest of the app does
// (the browser demo, or a server with no IBM i configured), so the demo has no dead ends.
const simulatedOps = () => S.provider?.kind === 'demo' || (S.data && S.data.source !== 'live');

function opsNotice(title, body) {
  return `<section class="card ops-notice">${icon('info', 22)}<div><h2>${esc(title)}</h2><p>${esc(body)}</p></div><span class="ops-tag">Needs live integration</span></section>`;
}

async function renderAudit() {
  const host = $('#audit'); if (!host) return;
  let entries;
  if (S.provider?.kind === 'demo') { entries = demoAudit(); }
  else if (S.me && S.me.role === 'viewer') { host.innerHTML = `<section class="card">${empty('info', 'Administrators only', 'The audit log is visible to administrators.')}</section>`; return; }
  else {
    try { const r = await fetch('api/audit', { cache: 'no-store' }); if (!r.ok) throw new Error(); entries = (await r.json()).entries; }
    catch { host.innerHTML = opsNotice('Audit log', 'Records sign-ins, incident changes and exports on the server, in memory and in LOOKOUT_AUDIT_FILE when set. Shown here when signed in as an administrator.'); return; }
  }
  const catOf = (e) => e.cat || (e.action.includes('failed') ? 'warn' : e.action.includes('login') || e.action.includes('update') ? 'ok' : 'info');
  // Search and a kind filter: sign-ins (failed ones first to look at), incident changes, exports, the rest.
  const KIND = (e) => (e.action.startsWith('auth.') ? 'auth' : e.action.startsWith('incidents.') ? 'incidents' : e.action.startsWith('report.') ? 'reports' : 'other');
  const F = (S.auditF ??= { q: '', k: 'all' });
  const q = F.q.trim().toLowerCase();
  const all = entries;
  entries = all.filter((e) => (F.k === 'all' || (F.k === 'failed' ? /failed/.test(e.action) : KIND(e) === F.k)) && (!q || `${e.user || ''} ${e.action} ${e.detail || ''} ${e.client || ''}`.toLowerCase().includes(q)));
  const n = (k) => all.filter((e) => (k === 'failed' ? /failed/.test(e.action) : KIND(e) === k)).length;
  const had = document.activeElement?.id === 'au-q';
  host.innerHTML = `<div class="bar-row"><label class="search">${icon('search', 16)}<span class="sr">Search the audit log</span><input id="au-q" type="search" placeholder="Search user, action, detail or address" autocomplete="off" value="${esc(F.q)}"><kbd class="key-hint" aria-hidden="true">/</kbd></label>${segmented('au-k', [['all', `All ${all.length}`], ['auth', `Sign-ins ${n('auth')}`], ['failed', `Failed ${n('failed')}`], ['incidents', `Incidents ${n('incidents')}`], ['reports', `Reports ${n('reports')}`]], F.k, 'Kind')}</div>
    <section class="card"><div class="card-head"><h2>Recent activity</h2><p>${entries.length === all.length ? `${all.length} entries` : `${entries.length} of ${all.length} entries`}</p></div>
    ${entries.length ? '' : empty('info', 'Nothing matches', 'Clear the search or choose another kind.')}
    <div class="scroll"><table class="stack"><thead><tr><th>When</th><th>User</th><th>Action</th><th>Detail</th><th>From</th></tr></thead><tbody>
    ${entries.map((e) => `<tr class="${/failed/.test(e.action) ? 'au-fail' : ''}"><td>${esc(dayTime(e.t))}</td><td class="mono">${esc(e.user || '—')}${e.role ? ` <span class="role-tag ${esc(e.role)}">${esc(e.role)}</span>` : ''}</td><td><span class="audit-dot ${catOf(e)}"></span>${esc(e.action)}</td><td>${esc(e.detail || '')}</td><td class="mono">${esc(e.client || '—')}</td></tr>`).join('')}
    </tbody></table></div></section>`;
  const inp = $('#au-q');
  inp.addEventListener('input', () => { F.q = inp.value; renderAudit(); });
  if (had) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  $('#au-k').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { F.k = b.dataset.k; renderAudit(); } });
}

async function renderUsers() {
  const host = $('#users'); if (!host) return;
  let list;
  if (S.provider?.kind === 'demo') { list = demoUsers(); }
  else if (S.me && S.me.role === 'viewer') { host.innerHTML = `<section class="card">${empty('info', 'Administrators only', 'User management is visible to administrators.')}</section>`; return; }
  else {
    try { const r = await fetch('api/users', { cache: 'no-store' }); if (!r.ok) throw new Error(); list = (await r.json()).users; }
    catch { host.innerHTML = opsNotice('Users', 'Accounts come from LOOKOUT_USERS and administrators from LOOKOUT_ADMINS. Shown here when signed in as an administrator.'); return; }
  }
  host.innerHTML = `<section class="card"><div class="card-head"><h2>Accounts</h2><p>${list.filter((u) => u.role === 'admin').length} admin · ${list.filter((u) => u.role === 'viewer').length} read-only</p></div>
    <div class="scroll"><table class="stack"><thead><tr><th>User</th><th>Access</th><th>Note</th></tr></thead><tbody>
    ${list.map((u) => `<tr><td class="mono">${esc(u.name)}</td><td>${u.role === 'admin' ? badge('ok', 'Administrator') : badge('pending', 'Read-only')}</td><td>${esc(u.note || '')}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="note" style="margin-top:14px">Accounts live in <span class="mono">LOOKOUT_USERS</span> and administrators in <span class="mono">LOOKOUT_ADMINS</span>; add one with <span class="mono">npm run add-user</span>. Passwords are scrypt-hashed and never sent to the browser.</p>
  </section>`;
}

function renderHistory() {
  const host = $('#hist'); if (!host) return;
  if (!simulatedOps()) { host.innerHTML = opsNotice('System history', 'Reads QHST (QSYS2.HISTORY_LOG_INFO) for IPL and subsystem events, and QSYS2.PTF_INFO / GROUP_PTF_INFO for fix levels. Not yet collected on this server.'); return; }
  const h = systemHistory(opsSys());
  const f = S.histFilter || 'all';
  const cat = { IPL: 'IPL', PTF_APPLY: 'PTF', PTF_LOAD: 'PTF', SBS_START: 'Subsystem', SBS_END: 'Subsystem', SAVE: 'Save', SYSVAL: 'Config', RESTART: 'Restart' };
  const events = h.events.filter((e) => f === 'all' || cat[e.type] === f);
  host.innerHTML = `<div class="grid">
    <section class="card s4"><div class="card-head"><h2>Operating system</h2></div>
      <ul class="list kv">
        <li><span>Release</span><span>${esc(h.os.version)}</span></li>
        <li><span>Cumulative</span><span class="mono">${esc(h.os.cumLevel)}</span></li>
        <li><span>Last IPL</span><span>${esc(dayTime(h.os.lastIpl))}</span></li>
        <li><span>IPL type</span><span>${h.os.iplType === 'Abnormal' ? badge('warning', 'Abnormal') : badge('ok', 'Normal')}</span></li>
        <li><span>Uptime</span><span>${h.os.uptimeDays} days</span></li>
      </ul></section>
    <section class="card s8"><div class="card-head"><h2>PTF groups</h2><p>${h.ptfGroups.filter((g) => g.status === 'Installed').length} current of ${h.ptfGroups.length}</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Group</th><th>Title</th><th class="num">Level</th><th>Status</th></tr></thead><tbody>
      ${h.ptfGroups.map((g) => `<tr><td class="mono">${esc(g.id)}</td><td>${esc(g.title)}</td><td class="num mono">${g.level}</td><td>${g.status === 'Installed' ? badge('ok', 'Installed') : badge('pending', `Superseded · ${g.behind} behind`)}</td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="card s12"><div class="card-head"><h2>Maintenance timeline</h2><div id="hist-seg"></div></div>
      <ol class="timeline">${(() => { let day = ''; return events.map((e) => { const d = new Date(e.t).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }); const head = d !== day ? `<li class="tl-day">${esc(d)}</li>` : ''; day = d; return `${head}<li class="tl ${esc(e.cat)}"><span class="tl-dot"></span><div class="tl-body"><div class="tl-top"><b>${esc(e.title)}</b><span class="tl-when">${esc(hm(e.t))}</span></div><p>${esc(e.detail)}</p></div></li>`; }).join(''); })() || `<li class="tl-empty">No events of this kind in range.</li>`}</ol>
    </section>
  </div>`;
  $('#hist-seg').innerHTML = segmented('hist-seg', [['all', `All ${h.events.length}`], ['IPL', 'IPL'], ['PTF', 'PTF'], ['Subsystem', 'Subsystem'], ['Save', 'Save']], f, 'Filter events');
}

function renderHa() {
  const host = $('#ha'); if (!host) return;
  if (!simulatedOps()) { host.innerHTML = opsNotice('HA / MIMIX', 'Reads replication status from MIMIX — data group status, lag and backlog. Requires MIMIX on the partition and the integration enabled.'); return; }
  const ha = haStatus(opsSys());
  if (!ha.enabled) { host.innerHTML = `<section class="card">${empty('info', 'Not replicated', ha.reason)}</section>`; return; }
  const hs = ha.health === 'Healthy' ? 'ok' : ha.health === 'Behind' ? 'warning' : 'critical';
  host.innerHTML = `<div class="grid">
    <section class="card s5"><div class="card-head"><h2>Replication</h2>${badge(hs, ha.health)}</div>
      <ul class="list kv">
        <li><span>Product</span><span>${esc(ha.product)}</span></li>
        <li><span>Role</span><span>${esc(ha.role)}</span></li>
        <li><span>Partner</span><span class="mono">${esc(ha.partner)}</span></li>
        <li><span>Switchable</span><span>${ha.switchable ? badge('ok', 'Ready') : badge('warning', 'Not ready')}</span></li>
        <li><span>Last switch test</span><span>${esc(ago(ha.lastSwitchTest))}</span></li>
      </ul></section>
    <section class="card s7"><div class="card-head"><h2>Data groups</h2><p>${ha.groups.filter((g) => g.status === 'Active').length} active of ${ha.groups.length}</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>Group</th><th>Type</th><th>Path</th><th>Status</th><th class="num">Lag</th><th class="num">Backlog</th></tr></thead><tbody>
      ${ha.groups.map((g) => `<tr><td class="mono">${esc(g.name)}</td><td>${esc(g.type)}</td><td class="mono">${esc(g.source)} → ${esc(g.target)}</td><td>${g.status === 'Active' ? badge('ok', 'Active') : badge('warning', 'Held')}</td><td class="num ${g.lagSec > 30 ? 'warn-text' : ''}">${g.lagSec < 60 ? g.lagSec + 's' : Math.round(g.lagSec / 60) + 'm'}</td><td class="num">${esc(n0(g.backlog))}</td></tr>`).join('')}
      </tbody></table></div></section>
  </div>`;
}

function renderBackup() {
  const host = $('#bk'); if (!host) return;
  if (!simulatedOps()) { host.innerHTML = opsNotice('Backups', 'Reads save history and coverage from BRMS — control groups and the save history log. Requires BRMS or a backup integration on the partition.'); return; }
  const b = backupStatus(opsSys());
  const ok = b.last.status === 'Completed';
  host.innerHTML = `<div class="grid">
    <section class="card s5"><div class="card-head"><h2>Last save</h2>${ok ? badge('ok', 'Completed') : badge('critical', 'Failed')}</div>
      <div class="bk-last"><b>${esc(b.last.type)}</b><span>${esc(dayTime(b.last.t))} · ${b.last.durationMin} min · ${b.last.sizeGB} GB · ${esc(b.last.control)}</span></div>
      ${b.missed ? `<p class="note warn-text" style="margin-top:12px">A scheduled save did not run in its expected window.</p>` : ''}
      <div class="card-head" style="margin-top:18px"><h2>Schedule</h2></div>
      <ul class="list kv">${b.schedule.map((s) => `<li><span>${esc(s.name)} <span class="mono" style="color:var(--label-2)">${esc(s.type)}</span></span><span>${esc(s.when)}</span></li>`).join('')}</ul>
    </section>
    <section class="card s7"><div class="card-head"><h2>Save history</h2><p>last 14 days · ${esc(b.product)}</p></div>
      <div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Type</th><th>Status</th><th class="num">Duration</th><th class="num">Size</th></tr></thead><tbody>
      ${b.history.map((x) => `<tr><td>${esc(dayTime(x.t))}</td><td>${esc(x.type)}</td><td>${x.status === 'Completed' ? badge('ok', 'OK') : badge('critical', 'Failed')}</td><td class="num">${x.durationMin}m</td><td class="num">${x.sizeGB} GB</td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="card s12"><div class="card-head"><h2>Coverage</h2></div>
      <div class="scroll"><table class="stack"><thead><tr><th>What</th><th>Last saved</th><th>Status</th></tr></thead><tbody>
      ${b.coverage.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(ago(c.lastSaved))}</td><td>${c.status === 'Covered' ? badge('ok', 'Covered') : badge('warning', c.status)}</td></tr>`).join('')}
      </tbody></table></div></section>
  </div>`;
}

function renderFleet() {
  const fleet = S.fleet || [];
  if (!fleet.length) { $('#fl-groups').innerHTML = empty('info', 'No systems', 'No partitions are configured.'); return; }
  // With one partition, fleet totals and a one-row comparison only repeat the card, so show the card alone.
  const one = fleet.length === 1;
  $('#fl-summary').hidden = one; $('#fl-filter').hidden = one;
  $('#fl-compare').closest('.card').hidden = one;
  if (one) {
    $('#fl-groups').innerHTML = `<div class="fleet-cards">${systemCard(fleet[0])}</div><p class="note fleet-one">This server watches one partition. The fleet summary and side-by-side comparison appear when Lookout for i watches several.</p>`;
    return;
  }
  const h = fleet.map(systemHealth);
  const healthy = h.filter((x) => x.state === 'ok').length;
  const warn = h.filter((x) => x.state === 'warning').length;
  const crit = h.filter((x) => x.state === 'critical').length;
  const firing = fleet.reduce((a, s) => a + (s.snapshot?.alerts.firing.length || 0), 0);
  $('#fl-summary').innerHTML = [
    fleetTile('systems', 'var(--blue)', 'Systems', fleet.length, 'partitions watched'),
    fleetTile('health', 'var(--green)', 'Healthy', healthy, healthy === fleet.length ? 'all clear' : 'within thresholds'),
    fleetTile('alerts', 'var(--orange)', 'With warnings', warn, warn ? 'need a look' : 'none'),
    fleetTile('alerts', 'var(--red)', 'Critical', crit, crit ? 'act now' : 'none'),
    fleetTile('incidents', 'var(--purple)', 'Firing alerts', firing, 'across the fleet'),
  ].join('');
  const envs = [...new Set(fleet.map((s) => s.env))];
  $('#fl-filter').innerHTML = segmented('fl-env', [['all', `All ${fleet.length}`], ...envs.map((e) => [e, `${e} ${fleet.filter((s) => s.env === e).length}`])], S.envFilter, 'Environment');
  const shown = fleet.filter((s) => S.envFilter === 'all' || s.env === S.envFilter);
  const byEnv = {};
  for (const s of shown) (byEnv[s.env] ||= []).push(s);
  $('#fl-groups').innerHTML = Object.entries(byEnv).map(([env, list]) => `<div class="fleet-group"><h2 class="fleet-env">${envTag(env)} <span>${list.length} ${list.length === 1 ? 'partition' : 'partitions'}</span></h2><div class="fleet-cards">${list.map(systemCard).join('')}</div></div>`).join('');
  $('#fl-compare').innerHTML = compareTable(fleet);
}

function renderCapacity(d) {
  const CAP = ASP_FORECAST_LINES;
  const s = d.status;
  const h = S.capHistory;
  $('#cap-note').textContent = `Now ${pct(s.aspUsedPct)} of ${gb(s.aspTotalGB)}, ${gb(s.aspTotalGB * (1 - s.aspUsedPct / 100))} free.`;
  if (h?.points?.length) {
    const to = Date.now(), from = to - h.range;
    const asp = h.points.map((p) => ({ t: p.t, v: p.asp })).filter((p) => p.v != null);
    const f = aspForecast(asp, CAP);
    const lo = Math.max(0, Math.floor(Math.min(...asp.map((p) => p.v)) - 0.5));
    const hi = Math.min(100, Math.ceil(Math.max(s.aspUsedPct, ...asp.map((p) => p.v)) + 0.5));
    S.charts.capAsp?.update({ from, to, yMin: lo, yMax: hi, series: [{ name: 'Used', color: 'var(--chart-1)', values: asp, fill: true }],
      thresholds: CAP.filter((v) => v >= lo && v <= hi).map((v) => ({ v, color: v >= THRESHOLDS.asp[1] ? 'var(--red)' : 'var(--orange)', label: `${v}%` })) });
    $('#cap-caveat').textContent = f && f.slope > 0.005
      ? `Growing about ${f.slope.toFixed(2)} points a day over the last ${span(f.spanMs)} (fit confidence ${Math.round(f.r2 * 100)}%). A straight-line estimate from recent history, not a guarantee \u2014 real storage growth is lumpy.`
      : `The system ASP is holding steady over the last ${span(h.range)}. No threshold is approaching at this rate.`;
    $('#cap-thresholds').innerHTML = `<ul class="cap-list">${CAP.map((th) => {
      const r = f?.thresholds[th] || {};
      // Colour only a line that has been crossed; a future one reads as plain data.
      const over = s.aspUsedPct >= th || r.reached;
      const col = !over ? 'var(--label)' : th >= THRESHOLDS.asp[1] ? 'var(--red-text)' : 'var(--orange-text)';
      let txt, when = '';
      if (over) txt = 'already over';
      else if (!r.days || !isFinite(r.days)) txt = 'not at this rate';
      else { txt = r.days < 1 ? `in ${Math.round(r.days * 24)} h` : `~${Math.round(r.days)} days`; when = `<small>${esc(new Date(Date.now() + r.days * 864e5).toLocaleDateString([], { month: 'short', day: 'numeric' }))}</small>`; }
      return `<li><span class="cap-th" style="--c:${col}">${th}%</span><span class="cap-when">${esc(txt)}</span>${when}</li>`;
    }).join('')}</ul>`;
  } else {
    $('#cap-caveat').textContent = 'Gathering history\u2026';
  }
  const units = [...d.disks].sort((a, b) => b.pctUsed - a.pctUsed);
  const over = units.filter((u) => u.pctUsed >= THRESHOLDS.disk[0]).length;
  $('#cap-disk-n').textContent = over ? `${over} over ${THRESHOLDS.disk[0]}%` : `All under ${THRESHOLDS.disk[0]}%`;
  $('#cap-disks').innerHTML = `<div class="scroll"><table class="stack"><thead><tr><th>Unit</th><th>Resource</th><th class="num">Capacity</th><th>Used</th><th class="num">Free</th></tr></thead><tbody>${units.map((u) => { const ul = level(u.pctUsed, THRESHOLDS.disk); return `<tr><td>${esc(u.unit)}</td><td class="mono">${esc(u.resource)}</td><td class="num">${esc(gb(u.capacityGB))}</td><td><div class="bar-cell">${meter(u.pctUsed, ul === 'ok' ? '' : ul)}<span class="num">${esc(pct(u.pctUsed))}</span></div></td><td class="num">${esc(gb(u.capacityGB * (1 - u.pctUsed / 100)))}</td></tr>`; }).join('')}</tbody></table></div>`;
}

// The same fit and the same "steady" line as Capacity planning, so the two pages never disagree.
function forecast(asp) {
  if (S.range === '1h') return 'Choose 6 or 24 hours to see a forecast.';
  if (asp.length < 10) return '';
  const crit = THRESHOLDS.asp[1];
  const f = aspForecast(asp, [crit]);
  if (!f || f.slope <= 0.005) return 'Steady. At this rate the system ASP is not filling up.';
  const r = f.thresholds[crit];
  const when = r.reached ? '' : r.days < 2 ? ` At this rate it passes ${crit}% in about ${Math.round(r.days * 24)} hours.` : ` At this rate it passes ${crit}% in about ${Math.round(r.days)} days.`;
  return `Growing about ${f.slope.toFixed(2)} points a day (fit confidence ${Math.round(f.r2 * 100)}%).${when}`;
}

// ---------- summary (executive digest) ----------
let summaryMods = null;
const summaryModules = () => (summaryMods ??= Promise.all([import('./report/summary.js'), import('./report/summary-html.js')]).then(([s, h]) => ({ ...s, ...h })));
const REP_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'UTC'; } })();
const sumPct = (v, d = 1) => (v == null ? '—' : `${(+v).toFixed(d)}%`);
const SEV_WORD = { ok: 'Healthy', warning: 'Needs attention', critical: 'Action required' };

// Build (demo) or fetch (live) the digest for the current report type and environment.
async function fetchDigest() {
  const { type, env } = S.summary;
  if (S.provider?.kind === 'live') {
    const q = new URLSearchParams({ type, env, tz: REP_TZ, format: 'json' });
    const res = await fetch(`api/report/summary?${q}`, { cache: 'no-store', headers: { accept: 'application/json' } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`);
    return body;
  }
  const { buildSummary } = await summaryModules();
  const systems = (S.provider?.systems || []).filter((s) => env === 'all' || s.env === env);
  return buildSummary({ type, systems: systems.length ? systems : undefined, now: Date.now(), tz: REP_TZ, live: false });
}

async function loadSummary() {
  const body = $('#sm-body');
  if (!body) return;
  body.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
  try {
    const d = await fetchDigest();
    S.summary.data = d;
    body.innerHTML = renderSummary(d);
  } catch (e) {
    body.innerHTML = `<div class="empty"><p>${esc(e.message || 'Could not build the report.')}</p></div>`;
  }
}

// The in-app digest, using the dashboard's own styles (the download/print path uses the
// standalone summaryHtml instead).
function renderSummary(d) {
  const tiles = d.systems.map((r) => `<div class="rep-tile ${r.status}">
    <div class="rep-tile-top"><span class="dot ${r.status}"></span><strong>${esc(r.id)}</strong>${envTag(r.env)}</div>
    <div class="rep-kv"><span>CPU</span><b>${sumPct(r.cpu.avg)}</b></div><div class="rep-kv"><span>ASP</span><b>${sumPct(r.asp.now)}</b></div></div>`).join('');
  const att = d.attention.length
    ? `<ul class="rep-att">${d.attention.map((a) => `<li><span class="badge ${a.sev}">${glyph(a.sev, 14)}<span>${a.sev === 'critical' ? 'Critical' : 'Warning'}</span></span><div><b>${esc(a.system)}</b> — ${esc(a.what)} <span class="muted">${esc(a.detail)}</span></div></li>`).join('')}</ul>`
    : `<p class="rep-clear">${glyph('ok', 16)} Nothing needs attention this period.</p>`;
  const sec = (key, title, inner) => (d.sections.includes(key) ? `<section class="card s12 rep-sec"><div class="card-head"><h2>${title}</h2></div>${inner}</section>` : '');

  const near = d.systems.filter((r) => r.asp.daysToWarn != null && r.asp.daysToWarn <= 90).sort((a, b) => a.asp.daysToWarn - b.asp.daysToWarn);
  const headroom = d.systems.length - near.length;
  const capacity = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">ASP now</th><th class="num">To warning</th><th class="num">Trend</th></tr></thead><tbody>${
    near.length ? near.map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${sumPct(r.asp.now)}</td><td class="num ${r.asp.daysToWarn <= 14 ? 'bad' : ''}">${r.asp.daysToWarn <= 0 ? 'over now' : `~${r.asp.daysToWarn} days`}</td><td class="num muted">${r.asp.slope >= 0 ? '+' : ''}${r.asp.slope}%/day</td></tr>`).join('')
      : '<tr><td colspan="4" class="muted">No partition is trending toward the warning line.</td></tr>'}</tbody></table></div>${headroom ? `<p class="hint">${headroom} partition${headroom === 1 ? '' : 's'} with more than 90 days of headroom.</p>` : ''}`;

  const slo = `<p class="rep-lead">Fleet availability <b>${sumPct(d.fleet.availability, 3)}</b> against a ${d.systems[0]?.avail.target ?? 99.9}% target.</p><div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">Uptime</th><th class="num">Downtime</th><th>Error budget</th></tr></thead><tbody>${d.systems.map((r) => { const used = r.avail.upPct == null ? 0 : Math.min(100, Math.round(r.avail.budgetUsed * 100)); return `<tr><td>${esc(r.id)}</td><td class="num ${r.avail.met ? '' : 'bad'}">${sumPct(r.avail.upPct, 3)}</td><td class="num">${r.avail.downMin ? `${r.avail.downMin} min` : '—'}</td><td><div class="bar-cell">${meter(used, used >= 100 ? 'critical' : used >= 50 ? 'warning' : 'ok-green')}<span class="num">${r.avail.upPct == null ? '—' : `${used}%`}</span></div></td></tr>`; }).join('')}</tbody></table></div>`;

  const i = d.incidents;
  const incLine = i.source === 'store'
    ? `<b>${i.opened}</b> opened · <b>${i.resolved}</b> resolved · <b>${i.open}</b> still open${i.mttaMin != null ? ` · MTTA ${Math.round(i.mttaMin)} min` : ''}${i.mttrMin != null ? ` · MTTR ${Math.round(i.mttrMin)} min` : ''}`
    : `<b>${i.opened}</b> alert episodes · <b>${i.open}</b> still firing`;
  const incidents = `<p class="rep-lead">${incLine}</p>${i.openList?.length ? `<ul class="rep-att">${i.openList.map((o) => `<li><span class="badge ${o.severity === 'critical' ? 'critical' : 'warning'}">${glyph(o.severity === 'critical' ? 'critical' : 'warning', 14)}<span>${esc(o.system || '')}</span></span><div>${esc(o.title || '')}</div></li>`).join('')}</ul>` : ''}`;

  const trends = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">CPU avg</th><th class="num">CPU peak</th><th class="num">Active jobs</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${sumPct(r.cpu.avg)}</td><td class="num">${sumPct(r.cpu.peak)}</td><td class="num">${r.jobs.active}</td></tr>`).join('')}</tbody></table></div>`;
  const protection = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>Backup</th><th class="num">Coverage</th><th>HA</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td class="${r.bkp.lastStatus === 'Failed' || r.bkp.missed ? 'bad' : ''}">${r.bkp.lastStatus || '—'}${r.bkp.missed ? ' · missed' : ''}</td><td class="num">${r.bkp.coverage}/${r.bkp.coverageOf}</td><td class="${r.ha.enabled && r.ha.health === 'Attention' ? 'bad' : 'muted'}">${r.ha.enabled ? r.ha.health : 'Not replicated'}</td></tr>`).join('')}</tbody></table></div>${d.live ? '<p class="hint">Backup and HA need BRMS and MIMIX integration on a live server.</p>' : ''}`;
  const changes = `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th>OS</th><th class="num">PTF behind</th><th>Last change</th></tr></thead><tbody>${d.systems.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.maint.os)}</td><td class="num ${r.maint.ptfBehind ? 'bad' : ''}">${r.maint.ptfBehind}</td><td class="muted">${esc(r.maint.lastEvent || '—')}</td></tr>`).join('')}</tbody></table></div>`;
  const anyDown = d.systems.some((r) => r.avail.downMin);
  const downtime = anyDown ? `<div class="scroll"><table class="stack"><thead><tr><th>System</th><th class="num">Downtime</th><th class="num">Uptime</th></tr></thead><tbody>${d.systems.filter((r) => r.avail.downMin).map((r) => `<tr><td>${esc(r.id)}</td><td class="num bad">${r.avail.downMin} min</td><td class="num">${sumPct(r.avail.upPct, 3)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="rep-clear">${glyph('ok', 16)} No recorded downtime this period.</p>`;

  return `<div class="rep-verdict ${d.verdict.level}">${glyph(d.verdict.level, 20)}<div><b>${esc(SEV_WORD[d.verdict.level])}</b><span>${esc(d.verdict.headline)}</span></div>
      <span class="rep-meta">${esc(d.typeLabel)} · ${esc(d.audience)}${d.live ? '' : ' · demo data'}</span></div>
    <div class="rep-fleetline"><b>${d.fleet.total}</b> partitions · <b>${d.fleet.critical}</b> critical · <b>${d.fleet.warning}</b> warning · <b>${d.fleet.ok}</b> healthy · availability <b>${sumPct(d.fleet.availability, 3)}</b></div>
    <div class="grid" style="margin-top:4px">
      ${sec('fleet', 'Fleet status', `<div class="rep-strip">${tiles}</div>`)}
      ${sec('attention', 'Needs attention', att)}
      ${sec('capacity', 'Capacity outlook', capacity)}
      ${sec('slo', 'Availability &amp; SLO', slo)}
      ${sec('incidents', 'Incidents', incidents)}
      ${sec('trends', 'Trends', trends)}
      ${sec('protection', 'Protection posture', protection)}
      ${sec('changes', 'Changes', changes)}
      ${sec('downtime', 'Downtime history', downtime)}
    </div>`;
}

// Download or open the current report. PDF is a print-ready HTML document (Print → Save as PDF).
async function downloadSummary(format) {
  // Open the window first, while the click still counts as the user's, so pop-up blockers allow it.
  // Width and height make browsers open a separate window rather than a tab.
  const w = format === 'pdf' ? window.open('', 'lookout-for-i-report', `popup,width=${Math.min(980, screen.availWidth)},height=${Math.round(screen.availHeight * 0.9)}`) : null;
  if (w) { w.document.title = 'Lookout for i report'; w.document.body.textContent = 'Preparing the report…'; }
  const d = S.summary.data || (await fetchDigest());
  const { summaryHtml, summaryCsv } = await summaryModules();
  if (format === 'pdf') {
    if (!w) { alert('Allow pop-ups for this site to open the report in a new window.'); return; }
    w.document.open(); w.document.write(summaryHtml(d)); w.document.close(); w.focus();
    return;
  }
  const blob = new Blob([summaryCsv(d)], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `lookout-for-i-${d.type}-report.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- scheduled reports ----------
// Schedules live on the server. The static demo (no server) keeps them in the browser so the
// workflow still works, with a note; a deployed server persists them and generates on cadence.
const SCHED_LS = 'lookout:schedules';
const schedLocal = {
  list: () => { try { return JSON.parse(localStorage.getItem(SCHED_LS)) || []; } catch { return []; } },
  save(list) { try { localStorage.setItem(SCHED_LS, JSON.stringify(list)); } catch {} },
};
let schedServer = null; // null = unknown, true/false after first probe

async function schedApi(method, body, query) {
  const res = await fetch(`api/schedules${query ? `?${query}` : ''}`, { method, cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `The server answered ${res.status}.`);
  return j;
}

async function loadSchedules() {
  try {
    const j = await schedApi('GET');
    schedServer = true; S.schedules = j.schedules || []; S.schedReportDir = j.reportDir;
  } catch {
    schedServer = false; S.schedules = schedLocal.list();
  }
  renderSchedules();
}

const canSchedule = () => !(S.me && S.me.role === 'viewer');

function renderSchedules() {
  const list = $('#sch-list'); if (!list) return;
  const note = $('#sch-note');
  if (note) note.textContent = schedServer
    ? (S.schedReportDir ? 'The server writes each report to its output directory as it comes due.' : 'The server stamps each run; set an output directory to write the files.')
    : 'Stored in this browser for the demo. A deployed server persists these and generates them on cadence.';
  const rows = (S.schedules || []);
  list.innerHTML = rows.length ? `<ul class="sch">${rows.map((s) => `
    <li class="${s.enabled ? '' : 'off'}">
      <div class="sch-main"><b>${esc(s.name)}</b><span class="sch-tags"><span class="tag">${esc(s.type)}</span><span class="tag">${esc(s.env === 'all' ? 'all systems' : s.env)}</span><span class="tag">${esc(s.format.toUpperCase())}</span>${s.enabled ? '' : '<span class="tag off">paused</span>'}</span>
        <span class="sch-last muted">${s.lastRunAt ? `last run ${ago(s.lastRunAt)} · ${esc(s.lastRunStatus || '')}` : 'not run yet'}${s.recipients?.length ? ` · to ${esc(s.recipients.join(', '))}` : ''}</span></div>
      <div class="sch-actions">${canSchedule() ? `<button class="btn sm" data-run="${esc(s.id)}">${icon('play', 14)}Run now</button><button class="btn sm" data-toggle="${esc(s.id)}">${s.enabled ? 'Pause' : 'Resume'}</button><button class="btn sm danger" data-del="${esc(s.id)}">${icon('critical', 14)}Delete</button>` : ''}</div>
    </li>`).join('')}</ul>` : empty('info', 'No scheduled reports yet', 'Fill in New schedule to send a report daily, weekly or monthly.');

  const form = $('#sch-new');
  if (form) {
    if (!canSchedule()) { form.innerHTML = '<p class="hint">Scheduled reports are managed by administrators.</p>'; return; }
    form.innerHTML = `<form class="form" id="sch-form">
      <div class="form-row"><label for="sf-name">Name</label><input id="sf-name" class="input" maxlength="80" placeholder="Weekly infrastructure report" required></div>
      <div class="form-row"><label for="sf-type">Report</label><select id="sf-type" class="popup"><option value="daily">Daily health</option><option value="weekly" selected>Weekly infrastructure</option><option value="monthly">Monthly availability</option></select></div>
      <div class="form-row"><label for="sf-env">Systems</label><select id="sf-env" class="popup"><option value="all">All environments</option><option>PROD</option><option>UAT</option><option>DEV</option><option>DR</option></select></div>
      <div class="form-row"><label for="sf-format">Format</label><select id="sf-format" class="popup"><option value="pdf">PDF (print-ready)</option><option value="csv">CSV</option><option value="json">JSON</option></select></div>
      <div class="form-row"><label for="sf-to">Recipients</label><input id="sf-to" class="input" maxlength="200" placeholder="ops@example.com (optional)"></div>
      <div class="export-bar"><p class="hint">Delivery (email, a shared drive) is wired up per deployment.</p><button class="btn primary" type="submit">${icon('calendar', 16)}Add schedule</button></div>
    </form>`;
  }
}

async function persistSchedules(next) {
  if (schedServer) { const j = await schedApi('POST', next); S.schedules = j.schedules; }
  else { const list = schedLocal.list(); const i = list.findIndex((x) => x.id === next.id); if (i >= 0) list[i] = { ...list[i], ...next }; else list.push(next); schedLocal.save(list); S.schedules = list; }
  renderSchedules();
}

async function saveSchedule() {
  const name = $('#sf-name').value.trim();
  if (!name) return;
  const rec = $('#sf-to').value.split(',').map((x) => x.trim()).filter(Boolean);
  const sched = { id: `sch_${Math.random().toString(36).slice(2, 10)}`, name, type: $('#sf-type').value, env: $('#sf-env').value, format: $('#sf-format').value, recipients: rec, enabled: true, createdAt: Date.now() };
  try { await persistSchedules(sched); } catch (e) { alert(e.message); }
}

async function onScheduleClick(e) {
  const run = e.target.closest('[data-run]');
  const del = e.target.closest('[data-del]');
  const tog = e.target.closest('[data-toggle]');
  try {
    if (run) {
      const b = run; b.disabled = true; b.textContent = 'Running…';
      if (schedServer) { const j = await schedApi('POST', { action: 'run', id: run.dataset.run }); S.schedules = S.schedules.map((s) => (s.id === j.schedule.id ? j.schedule : s)); }
      else { const list = schedLocal.list(); const s = list.find((x) => x.id === run.dataset.run); if (s) { s.lastRunAt = Date.now(); s.lastRunStatus = 'generated in browser'; schedLocal.save(list); S.schedules = list; } }
      renderSchedules(); return;
    }
    if (tog) { const s = (S.schedules || []).find((x) => x.id === tog.dataset.toggle); if (s) await persistSchedules({ ...s, enabled: !s.enabled }); return; }
    if (del) {
      if (schedServer) { const j = await schedApi('DELETE', null, `id=${encodeURIComponent(del.dataset.del)}`); S.schedules = j.schedules; }
      else { S.schedules = schedLocal.list().filter((x) => x.id !== del.dataset.del); schedLocal.save(S.schedules); }
      renderSchedules(); return;
    }
  } catch (err) { alert(err.message); renderSchedules(); }
}

// ---------- reports ----------
const REPORT = { PERIODS: [], INTERVALS: [], series: null };
let reportMods = null;
async function reportModules() {
  reportMods ??= Promise.all([import('./report/series.js'), import('./report/build.js')]).then(([series, build]) => {
    REPORT.PERIODS = series.PERIODS; REPORT.INTERVALS = series.INTERVALS; REPORT.series = series;
    return { ...series, ...build };
  });
  return reportMods;
}
const fmtIn = (t, tz, o) => { try { return new Date(t).toLocaleString([], { timeZone: tz, ...o }); } catch { return new Date(t).toLocaleString([], o); } };
const reportQuery = () => { const R = S.report; return { period: R.period, interval: R.interval, tz: R.tz, ...(R.period === 'custom' ? { from: R.fromDate, to: R.toDate } : {}) }; };
const SOURCE_LABEL = { demo: 'Demo data (simulated)', prometheus: 'Prometheus, which keeps weeks of history', memory: 'Lookout for i’s memory, which holds the last 24 hours' };

const reportCache = { key: '', data: null, rows: null, days: null, error: null };
let previewSeq = 0;

/** Load samples for the current settings, then summarize them for the preview. */
async function reportPreview() {
  const seq = ++previewSeq;
  const m = await reportModules();
  const q = reportQuery(), key = JSON.stringify(q);
  const go = $('#rp-go');
  if (!go) return;
  go.disabled = true;
  $('#rp-status').className = 'status-line';
  $('#rp-status').innerHTML = '<span class="spinner"></span>Reading history…';
  try {
    if (reportCache.key !== key) {
      const data = await S.provider.reportData(q);
      if (seq !== previewSeq) return;
      const rows = m.intervals(data.samples, { from: data.from, to: data.to, stepMs: q.interval * 60e3, tz: q.tz });
      Object.assign(reportCache, { key, data, rows, days: m.byDay(rows, q.tz), error: null });
    }
    $('#rp-status').textContent = '';
  } catch (e) {
    if (seq !== previewSeq) return;
    Object.assign(reportCache, { key, data: null, rows: null, days: null, error: e.message });
    $('#rp-status').className = 'status-line err';
    $('#rp-status').textContent = e.message;
  }
  go.disabled = !reportCache.rows;
  reportSummary();
  renderReportPreview(m);
}

function reportSummary() {
  const c = reportCache, R = S.report;
  if (!$('#rp-summary')) return;
  $('#rp-go-label').textContent = R.format === 'csv' ? 'Export CSV' : 'Export workbook';
  if (!c.rows) { $('#rp-summary').textContent = ''; $('#rp-sheets').innerHTML = ''; return; }
  const n = c.days.length, rows = c.rows.length;
  $('#rp-summary').innerHTML = `<b>${n} ${n === 1 ? 'day' : 'days'}</b>, ${n0(rows)} rows${R.format === 'xlsx' ? ', 4 sheets' : ''}`;
  const first = c.days[0], last = c.days.at(-1);
  const dname = (d) => fmtIn(d.rows[0].t, R.tz, { weekday: 'short', day: 'numeric', month: 'short' });
  const items = R.format === 'xlsx' ? [
    ['overview', 'var(--blue)', 'Summary', 'Per day: CPU average, Wavg and peak; machine pool share under 10 faults a second and user pool max; disk high utilization average, Wavg and peak'],
    ['calendar', 'var(--gray)', 'CPU, Memory and Disk', `One sheet each, every ${REPORT.INTERVALS.find((i) => i.ms === R.interval * 60e3)?.label || ''} interval by date: CPU total and interactive, machine and user pool faults, disk utilization, each with response time and one chart`],
  ] : [['table', 'var(--green)', 'One CSV table', 'Every interval, with local and UTC times, ready for any tool']];
  $('#rp-sheets').innerHTML = items.map(([ic, c2, t, sub]) => `<li><span class="sheet-ic" style="background:${c2}">${icon(ic, 18)}</span><p>${esc(t)}<small>${esc(sub)}</small></p></li>`).join('');
  const src = c.data.source;
  const short = src === 'memory' && c.data.oldest && c.data.from < c.data.oldest;
  const api = S.provider.kind === 'live' ? `api/report?${new URLSearchParams({ ...reportQuery(), format: R.format })}` : null;
  $('#rp-source').innerHTML = `<ul class="list kv"><li><span>Data source</span><span>${esc(SOURCE_LABEL[src] || src)}</span></li>
    <li><span>Covered</span><span>${n0(c.rows.filter((r) => r.n).length)} of ${n0(rows)} intervals</span></li></ul>
    ${short ? `<p class="note" style="margin-top:8px">${glyph('warning', 14)} Lookout for i only keeps the last 24 hours. Set PROMETHEUS_URL for longer periods; until then, older intervals stay empty.</p>` : ''}
    ${api ? `<p class="note" style="margin-top:10px">Automate it: the same file is at <span class="mono">GET /${esc(api.split('?')[0])}</span>. <button class="copy" type="button" data-copy="${esc(api)}">${icon('copy', 14)}<span>Copy link</span></button></p>` : ''}`;
}

function renderReportPreview(m) {
  const c = reportCache, tz = S.report.tz;
  if (!$('#rp-table')) return;
  if (!c.rows) { $('#rp-table').innerHTML = ''; S.charts.report?.update({ series: [] }); $('#rp-prev-note').textContent = ''; return; }
  const have = c.rows.filter((r) => r.cpu != null);
  S.charts.report.update({ from: c.rows[0].t, to: c.rows.at(-1).t, series: [
    { name: 'CPU average', color: 'var(--blue)', values: have.map((r) => ({ t: r.t, v: r.cpu })), fill: true },
    { name: 'CPU peak', color: 'var(--indigo)', values: have.map((r) => ({ t: r.t, v: r.cpuPeak })), width: 1.25, faint: true },
  ] });
  $('#rp-prev-note').textContent = `${fmtIn(c.rows[0].t, tz, { dateStyle: 'medium' })} to ${fmtIn(c.rows.at(-1).t, tz, { dateStyle: 'medium' })}`;
  const cls = (v, w, k) => (v == null ? '' : v >= k ? 'crit' : v >= w ? 'warn' : '');
  const f = (v, d = 1) => (v == null ? '—' : d ? n1(v) : n0(v));
  $('#rp-table').innerHTML = `<thead><tr><th>Day</th><th class="num">CPU avg</th><th class="num">CPU peak</th><th class="num hide-sm">Peak at</th><th class="num">ASP avg</th><th class="num hide-sm">Active jobs</th><th class="num">MSGW</th><th class="num">Replies</th><th class="num hide-sm">Coverage</th></tr></thead><tbody>
    ${c.days.map((d) => { const x = m.summarize(d.rows); return `<tr><td>${esc(fmtIn(d.rows[0].t, tz, { weekday: 'short', day: 'numeric', month: 'short' }))}</td>
      <td class="num ${cls(x.cpu, ALERT_LIMITS.cpuPct, 101)}">${f(x.cpu)}%</td><td class="num ${cls(x.cpuPeak, ALERT_LIMITS.cpuPct, 101)}">${f(x.cpuPeak)}%</td>
      <td class="num hide-sm">${x.cpuPeakAt ? esc(fmtIn(x.cpuPeakAt, tz, { hour: 'numeric', minute: '2-digit' })) : '—'}</td>
      <td class="num ${cls(x.asp, THRESHOLDS.asp[0], THRESHOLDS.asp[1])}">${x.asp == null ? '—' : `${x.asp.toFixed(2)}%`}</td><td class="num hide-sm">${f(x.active, 0)}</td>
      <td class="num ${x.msgw ? 'warn' : ''}">${f(x.msgw, 0)}</td><td class="num ${x.replies ? 'crit' : ''}">${f(x.replies, 0)}</td>
      <td class="num hide-sm">${Math.round((x.covered / x.intervals) * 100)}%</td></tr>`; }).join('')}</tbody>`;
  labelStacks();
}

async function reportExport() {
  const c = reportCache, R = S.report, go = $('#rp-go'), status = $('#rp-status');
  if (!c.rows) return;
  go.disabled = true;
  status.className = 'status-line';
  status.innerHTML = `<span class="spinner"></span>Building the ${R.format === 'csv' ? 'CSV file' : 'workbook'}…`;
  try {
    const m = await reportModules();
    const d = c.data;
    const out = await m.makeReport({ samples: d.samples, from: d.from, to: d.to, stepMs: R.interval * 60e3, tz: R.tz, format: R.format, system: d.system || S.data?.system, source: d.source, version: S.data?.health?.version });
    const url = URL.createObjectURL(new Blob([out.bytes], { type: out.type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: out.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10e3);
    status.className = 'status-line ok';
    status.innerHTML = `${glyph('ok', 16)}<span>Saved <span class="mono">${esc(out.name)}</span>, ${esc(out.bytes.length > 1048576 ? `${(out.bytes.length / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(out.bytes.length / 1024))} KB`)}.</span>`;
  } catch (e) {
    status.className = 'status-line err';
    status.textContent = `Could not build the file: ${e.message}`;
  } finally { go.disabled = false; }
}

// ---------- chrome ----------
function renderAccount() {
  const el = $('#account');
  const me = S.me;
  if (!me?.auth || !me.user) { el.hidden = true; return; }
  el.hidden = false;
  const roleLabel = me.role === 'viewer' ? 'Read-only viewer' : me.role === 'admin' ? 'Administrator' : 'Signed in';
  el.innerHTML = `<span class="avatar" aria-hidden="true">${esc(me.user.slice(0, 1).toUpperCase())}</span><div class="grow"><p class="who">${esc(me.user)}</p><p class="role">${esc(roleLabel)}</p></div><button type="button" class="signout" id="signout">Sign out</button>`;
  $('#signout').addEventListener('click', async () => {
    try { await fetch('auth/logout', { method: 'POST' }); } catch {}
    location.href = '/login';
  });
}

function renderNav(d) {
  // One badge per thing to triage, never the same events twice: Alerts carries what is firing here; Systems
  // counts only the other partitions that need a look. Blocker counts live on the Overview, not in the rail.
  const here = S.provider?.activeSystem ?? d?.system.name;
  const others = S.fleet.filter((x) => x.id !== here && x.name !== here && systemHealth(x).state !== 'ok');
  const counts = d ? {
    alerts: [d.alerts.firing.length, d.alerts.firing.some((a) => a.severity === 'critical') ? 'critical' : 'warning', 'firing'],
    systems: [others.length, others.some((x) => systemHealth(x).state === 'critical') ? 'critical' : 'warning', 'other partitions need a look'],
  } : {};
  const nav = $('#nav');
  // The links are built once; after that only their state changes, in place. Rebuilding on every refresh
  // or fold would restart the fold animation, drop keyboard focus and make the sidebar jump.
  if (!nav.querySelector('.nav-group')) {
    nav.innerHTML = NAV.map(([g, items], gi) => `<div class="nav-group" id="nav-g${gi}" data-group="${esc(g)}">
      <button class="nav-head" type="button" aria-controls="nav-g${gi}" data-group="${esc(g)}"><span>${g}</span>${icon('chevron', 14)}</button>
      ${items.map(([k, l]) => `<a href="#${k}" data-k="${k}">${icon(NAV_ICON[k], 18)}<span class="label">${l}</span></a>`).join('')}</div>`).join('');
  }
  const cur = navKey(S.view);
  NAV.forEach(([g, items], gi) => {
    const group = $(`#nav-g${gi}`), head = $('.nav-head', group);
    const closed = navClosed.has(g);
    group.classList.toggle('closed', closed);
    head.setAttribute('aria-expanded', String(!closed));
    // A folded group says how many of its folded-away pages need a look, at the worst severity among them.
    // The page you are on stays visible with its own count, so it is left out here.
    const folded = items.filter(([k]) => k !== cur);
    const n = closed ? folded.reduce((t, [k]) => t + ((counts[k] || [0])[0]), 0) : 0;
    const sev = folded.some(([k]) => counts[k]?.[0] && counts[k][1] === 'critical') ? 'critical' : 'warning';
    setCount(head, n, sev, `${n} need a look`, $('.ic', head));
    for (const a of $$('a', group)) {
      const k = a.dataset.k;
      if (k === cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      // The icon rail shows every page whatever is folded, so nothing in it may be inert.
      const hide = closed && k !== cur && !document.documentElement.classList.contains('sb-collapsed');
      a.toggleAttribute('inert', hide);
      const [c, s2, what] = counts[k] || [0];
      setCount(a, c, s2, `${c} ${what}`, null);
    }
  });
}
// Add, update or remove the count badge inside a nav row without touching anything else in it.
function setCount(parent, n, sev, label, before) {
  let el = parent.querySelector(':scope > .count');
  if (!n) { el?.remove(); return; }
  if (!el) { el = document.createElement('span'); parent.insertBefore(el, before); }
  const cls = `count ${sev}`;
  if (el.className !== cls) el.className = cls;
  if (el.textContent !== String(n)) el.textContent = String(n);
  if (el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
}

// Sidebar groups fold open and closed. Which ones are closed is kept in this browser.
const NAV_LS = 'lookout:nav-closed';
const navClosed = new Set((() => { try { return JSON.parse(store?.getItem(NAV_LS)) || []; } catch { return []; } })());
$('#nav').addEventListener('click', (e) => {
  const head = e.target.closest('.nav-head');
  if (!head) return;
  const g = head.dataset.group;
  if (navClosed.has(g)) navClosed.delete(g); else navClosed.add(g);
  try { store?.setItem(NAV_LS, JSON.stringify([...navClosed])); } catch {}
  renderNav(S.data); // in place: the fold animates and focus stays on the heading
});

// The menu only changes how often this screen asks the Lookout server for its latest reading.
// On a live IBM i the server reads the system every COLLECT_INTERVAL_MS (15 s by default), so a
// faster screen refresh would mostly show the same reading again: those choices are hidden there.
// The browser demo simulates a new reading on every refresh, so it keeps every choice.
function syncRefreshChoices(d) {
  const sel = $('#interval');
  const floor = d.source === 'live' ? d.integrations?.intervalMs || 15000 : 0;
  if (sel.dataset.floor === String(floor)) return;
  sel.dataset.floor = String(floor);
  sel.querySelector('option[data-server]')?.remove();
  if (floor && ![...sel.options].some((o) => +o.value === floor)) {
    const o = new Option(`Every ${span(floor)}`, String(floor));
    o.dataset.server = '1';
    sel.add(o, [...sel.options].find((x) => +x.value > floor) || null);
  }
  for (const o of sel.options) o.hidden = o.disabled = +o.value < floor;
  if (S.interval < floor) { S.interval = floor; clearTimeout(S.timer); if (!S.paused) S.timer = setTimeout(tick, S.interval); }
  sel.value = String(S.interval);
  sel.title = floor ? `How often this screen updates. The Lookout server reads the IBM i every ${span(floor)}.` : 'How often this screen updates. Demo data is simulated on every update.';
}

function renderChrome(d) {
  renderNav(d);
  syncRefreshChoices(d);
  $('#brand-sys').textContent = `${d.system.name}, ${d.system.release}`;
  const [dot, label, text] = S.error || d.stale ? ['down', 'Offline', `Connection lost. Showing data from ${clock(d.timestamp)}.`]
    : d.source === 'live' ? ['live', 'Live', `The Lookout server reads the IBM i every ${span(d.integrations?.intervalMs || 15000)}. This screen asks it for the latest reading every ${span(S.interval)}.`]
      : d.integrations?.simulated ? ['demo', 'Demo', d.scenarioNote || 'Simulated in your browser. Run Lookout for i with your IBM i details for live data.']
        : ['demo', 'Demo', 'The Lookout for i server has no IBM i details yet. Add them to .env to see live data.'];
  const pill = $('#source-pill');
  pill.className = `source-pill ${dot}`;
  pill.innerHTML = `<span class="dot ${dot}"></span>${esc(label)}`;
  pill.setAttribute('aria-label', `Data source: ${label}. Show details`);
  pill.title = text;
  $('#source-pop').innerHTML = `<p class="pop-title"><span class="dot ${dot}"></span>${esc(label === 'Demo' ? 'Demo data' : label)}</p><p>${esc(text)}</p>`;
  // d.timestamp is when the reading was taken, which on a live system is the IBM i read, not the screen refresh.
  $('#updated').textContent = S.paused ? `Paused at ${clock(d.timestamp)}` : d.source === 'live' ? `Read at ${clock(d.timestamp)}` : `Updated ${clock(d.timestamp)}`;
  $('#crumb-sys').textContent = d.system.name;
  // Which environment this partition is in, on every page. Only shown when it is known: the demo fleet and
  // multi-system setups say it; a single live system with no environment configured shows none.
  const env = envOf(d);
  const envEl = $('#crumb-env');
  envEl.hidden = !env;
  if (env) { envEl.textContent = env; envEl.className = `env-tag env-${env.toLowerCase()}`; envEl.title = ENV_NAMES[env] || env; }
  $('#toolbar').classList.toggle('is-paused', S.paused);
  const live = $('#live');
  live.classList.toggle('paused', S.paused);
  live.classList.toggle('down', !!(S.error || d.stale));
  live.title = $('#updated').textContent;
  const firing = d.alerts.firing.length;
  document.title = firing ? `(${firing}) ${d.system.name} – Lookout for i` : `${d.system.name} – Lookout for i`;
}

function labelStacks() {
  for (const t of $$('table.stack')) {
    if (!t.tHead || !t.tBodies[0]) continue;
    const heads = [...t.tHead.rows[0].cells].map((c) => c.textContent.replace(/[↑↓]/g, '').trim());
    for (const r of t.tBodies[0].rows) [...r.cells].forEach((c, i) => { c.dataset.l = heads[i] || ''; });
  }
}
// Some tables are filled after an await (capacity, reports), after render() has labelled the page, so label
// again whenever the view's content changes.
let stackRaf = 0;
new MutationObserver(() => { cancelAnimationFrame(stackRaf); stackRaf = requestAnimationFrame(labelStacks); })
  .observe(document.getElementById('content') || document.body, { childList: true, subtree: true });

function render() {
  const banner = $('#banner');
  const d = S.data;
  const msg = S.error || (d?.stale ? `Lookout for i can’t reach ${d.system.name}. ${d.health.lastError?.message || ''}` : '');
  const partial = d && !msg ? Object.keys(d.health?.queryErrors || {}).filter((k) => k !== 'system') : [];
  banner.hidden = !msg && !partial.length && !S.notice;
  banner.classList.toggle('info', !msg && (partial.length > 0 || Boolean(S.notice)));
  // Two different retries: the server tries the IBM i again on its own interval; this screen tries the server again on its refresh.
  const retry = S.error ? `This screen tries again every ${span(S.interval)}.` : `Lookout for i tries again every ${span(d?.integrations?.intervalMs || S.interval)}.`;
  if (msg) banner.innerHTML = `${glyph('critical')}<span>${esc(msg)} ${esc(retry)}</span>`;
  else if (S.notice) banner.innerHTML = `${glyph('warning')}<span>${esc(S.notice)}</span>`;
  else if (partial.length) banner.innerHTML = `${glyph('info')}<span>This profile can’t read ${esc(partial.join(', '))}, so those parts are empty. <a href="#health">See Collector health</a> for the reasons.</span>`;
  if (!d) return;
  renderChrome(d);
  const v = VIEWS[S.view];
  const tg = tabGroup(S.view);
  $('#title').textContent = tg ? tg.title : v.title(d);
  $('#toolbar-title').textContent = tg ? tg.title : v.title(d);
  $('#subtitle').textContent = v.subtitle(d);
  const tabs = $('#page-tabs');
  tabs.hidden = !tg;
  const tabHtml = tg ? tg.tabs.map(([k, l]) => `<a href="#${k}" ${k === S.view ? 'aria-current="page"' : ''}>${esc(l)}</a>`).join('') : '';
  if (tabs.innerHTML !== tabHtml) tabs.innerHTML = tabHtml;
  if (S.mounted !== S.view) {
    clearCharts(); S.charts = {};
    const el = $('#view');
    const fresh = el.cloneNode(false); // drop listeners from the previous view
    el.replaceWith(fresh);
    v.mount(fresh);
    const first = S.mounted == null;
    S.mounted = S.view;
    fresh.querySelectorAll(':scope > .grid > *').forEach((c, i) => c.style.setProperty('--i', Math.min(i, 8)));
    if (!first) { fresh.classList.add('view-in'); window.scrollTo({ top: 0 }); }
  }
  v.update(d);
  labelStacks();
  INSPECTOR?.refresh(d);
}

function route() {
  // A route can carry the filter an investigation starts from: #jobs?type=MSGW, #jobs?q=INVSYNC, #alerts?open=<key>.
  const [v, qs = ''] = location.hash.slice(1).split('?');
  S.view = VIEWS[v] ? v : 'overview';
  if (v && !VIEWS[v]) history.replaceState(null, '', '#overview');
  const p = new URLSearchParams(qs);
  if (S.view === 'jobs' && (p.has('type') || p.has('q'))) {
    S.type = p.get('type') || 'all'; S.q = p.get('q') || '';
    S.sort = { key: 'cpuPct', dir: -1 };
    S.mounted = null; // remount so the search box and filter show the new state
  }
  if (S.view === 'alerts' && p.has('open')) { S.alertTab = 'firing'; S.openAlerts.add(p.get('open')); S.mounted = null; }
  setDrawer(false);
  INSPECTOR?.close();
  renderNav(S.data);
  if (S.data) { loadHistory().then(render); render(); }
}

// ---------- sidebar ----------
const mobile = () => matchMedia('(max-width: 860px)').matches;
function setCollapsed(collapsed, animate = true) {
  const sb = $('#sidebar');
  if (animate) { sb.classList.add('animate'); setTimeout(() => sb.classList.remove('animate'), 400); }
  document.documentElement.classList.toggle('sb-collapsed', collapsed);
  S.sidebar = collapsed ? 'collapsed' : 'expanded';
  remember('sidebar', S.sidebar);
  const b = $('#sb-collapse');
  b.setAttribute('aria-expanded', String(!collapsed));
  b.title = collapsed ? 'Show sidebar (Ctrl+\\)' : 'Hide sidebar (Ctrl+\\)';
  b.querySelector('.sr').textContent = collapsed ? 'Show sidebar' : 'Hide sidebar';
  if (S.data) renderNav(S.data);
  railTip.hidden = true;
  setTimeout(() => window.dispatchEvent(new Event('resize')), 320);
}
// Rail labels: with the sidebar collapsed, hovering or focusing an icon shows its name (and count) at once,
// beside the rail. The native title tooltip takes a second to appear and can't show the count.
const railTip = Object.assign(document.createElement('div'), { className: 'rail-tip', hidden: true });
railTip.setAttribute('aria-hidden', 'true');
document.body.append(railTip);
const showTip = (e) => {
  const a = e.target.closest?.('#nav a, #sb-collapse, .sb-head .brand');
  if (!a || !document.documentElement.classList.contains('sb-collapsed') || mobile()) { railTip.hidden = true; return; }
  const label = a.querySelector('.label')?.textContent || a.querySelector('.sr')?.textContent || a.title || '';
  const count = a.querySelector(':scope > .count');
  railTip.innerHTML = `${esc(label.replace(/ \(Ctrl.*$/, ''))}${count ? ` <b class="${count.classList.contains('critical') ? 'critical' : 'warning'}">${esc(count.textContent)}</b>` : ''}`;
  const r = a.getBoundingClientRect();
  railTip.style.left = `${Math.round(r.right + 10)}px`;
  railTip.style.top = `${Math.round(r.top + r.height / 2)}px`;
  railTip.hidden = false;
};
const hideTip = (e) => { if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget)) railTip.hidden = true; };
for (const ev of ['pointerover', 'focusin']) $('#sidebar').addEventListener(ev, showTip);
$('#sidebar').addEventListener('pointerleave', () => { railTip.hidden = true; });
$('#sidebar').addEventListener('focusout', hideTip);
$('#sidebar').addEventListener('scroll', () => { railTip.hidden = true; }, { passive: true });
$('#sidebar').addEventListener('click', () => { railTip.hidden = true; });
function setDrawer(open) {
  if (!mobile() && open) return;
  document.documentElement.classList.toggle('drawer-open', open);
  $('#scrim').hidden = !open;
  $('#sb-open').setAttribute('aria-expanded', String(open));
  if (open) $('#nav a[aria-current]')?.focus();
}
function toggleSidebar() {
  if (mobile()) setDrawer(!document.documentElement.classList.contains('drawer-open'));
  else setCollapsed(S.sidebar !== 'collapsed');
}

{
  setCollapsed(S.sidebar === 'collapsed', false);
  $('#sb-collapse').addEventListener('click', () => (mobile() ? setDrawer(false) : toggleSidebar()));
  $('#sb-open').addEventListener('click', () => setDrawer(true));
  $('#scrim').addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); toggleSidebar(); }
    else if (e.key === 'Escape' && document.documentElement.classList.contains('drawer-open')) { setDrawer(false); $('#sb-open').focus(); }
    // "/" goes to the page's own search field when it has one (Active jobs, Audit log), otherwise quick jump.
    else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest?.('input, textarea, select, [contenteditable], dialog')) {
      const f = $('#view input[type=search], #view input[type=text]');
      e.preventDefault();
      if (f) { f.focus(); f.select?.(); } else $('#cmdk').click();
    }
  });
  themeMenu($('#theme'), { onChange: () => setTimeout(() => window.dispatchEvent(new Event('resize')), 50) });
  // The entrance plays once, then normal view changes take over.
  setTimeout(() => document.body.classList.remove('entering'), 1200);
  reportModules();

  document.addEventListener('click', onIncidentAction);
  document.addEventListener('keydown', onIncidentAction);
  window.addEventListener('hashchange', route);
  window.addEventListener('scroll', () => $('#toolbar').classList.toggle('scrolled', window.scrollY > 40), { passive: true });
  const sel = $('#interval');
  sel.value = String(S.interval);
  sel.addEventListener('change', () => { S.interval = +sel.value; remember('interval', S.interval); if (!S.paused) tick(); });
  const pause = $('#pause');
  // The data-source popover opens under its pill (native popover; placed by hand where anchor positioning is missing).
  const pop = $('#source-pop'), pill = $('#source-pill');
  pop.addEventListener('toggle', (e) => {
    pill.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState !== 'open') return;
    const r = pill.getBoundingClientRect();
    pop.style.top = `${r.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth))}px`;
  });
  const setPause = () => { pause.innerHTML = icon(S.paused ? 'play' : 'pause', 16); pause.setAttribute('aria-pressed', String(S.paused)); pause.setAttribute('aria-label', S.paused ? 'Resume updates' : 'Pause updates'); pause.title = `${pause.getAttribute('aria-label')} (P)`; $('#toolbar').classList.toggle('is-paused', S.paused); };
  setPause();
  pause.addEventListener('click', () => { S.paused = !S.paused; setPause(); if (S.paused) { clearTimeout(S.timer); render(); } else tick(); });
  // P pauses and resumes, like a media player; it never fires while typing.
  document.addEventListener('keydown', (e) => { if ((e.key === 'p' || e.key === 'P') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest?.('input, textarea, select, [contenteditable], dialog')) pause.click(); });
  INSPECTOR = createInspector(() => S.data);
  createPalette(() => [
    ...NAV.flatMap(([group, items]) => items.flatMap(([k, label]) => {
      const tg = TAB_GROUPS.find((g) => g.nav === k);
      return tg ? tg.tabs.map(([t, l]) => ({ label: `${tg.title}: ${l}`, hint: group, run: () => { location.hash = t; } })) : [{ label, hint: group, run: () => { location.hash = k; } }];
    })),
    { label: S.paused ? 'Resume updates' : 'Pause updates', hint: 'Action', run: () => pause.click() },
    ...['dark', 'light', 'auto'].map((t) => ({ label: `Appearance: ${{ dark: 'Dark', light: 'Light', auto: 'Automatic' }[t]}`, hint: 'Action', run: () => { try { localStorage.setItem('lookout:theme', t); } catch {} applyTheme(t); window.dispatchEvent(new Event('resize')); } })),
    { label: 'Hide or show the sidebar', hint: 'Ctrl+\\', run: () => toggleSidebar() },
  ]);
  route();
  tick();
}
