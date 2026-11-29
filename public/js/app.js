import { $, $$, esc, n0, n1, pct, pct2, mb, gb, ms, clock, hm, dayTime, span, ago, cpuTime, THRESHOLDS, level, icon, glyph, badge } from './util.js';
import { lineChart, ring, clearCharts } from './charts.js';
import { RUNBOOKS } from './rules.js';

// ---------- state ----------
const store = (() => { try { return window.localStorage; } catch { return null; } })();
const remember = (k, v) => { try { store?.setItem(`lookout:${k}`, JSON.stringify(v)); } catch {} };
const recall = (k, d) => { try { const v = store?.getItem(`lookout:${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } };

const S = {
  view: 'overview', mounted: null, data: null, provider: null, error: null,
  paused: false, interval: recall('interval', 5000), timer: null,
  range: recall('range', '6h'), history: null, historyKey: '', historyAt: 0,
  alertTab: 'firing', openAlerts: new Set(),
  sort: recall('sort', { key: 'cpuPct', dir: -1 }), q: '', type: recall('type', 'all'),
  charts: {}, ringsShown: false,
};

const NAV = [
  ['Monitor', [['overview', 'Overview'], ['alerts', 'Alerts'], ['trends', 'Trends']]],
  ['IBM i', [['jobs', 'Active jobs'], ['messages', 'Operator messages'], ['storage', 'Storage'], ['work', 'Subsystems and queues']]],
  ['Platform', [['health', 'Collector health']]],
];
const NAV_ICON = { overview: 'overview', alerts: 'alerts', trends: 'trends', jobs: 'jobs', messages: 'messages', storage: 'storage', work: 'work', health: 'health' };

const ALERT_TITLES = {
  IBMiDown: 'IBM i unreachable', LookoutNotScraped: 'Lookout not scraped', IBMiInquiryWaiting: 'Inquiry message waiting',
  IBMiJobInMSGW: 'Job stopped on a message', IBMiHighCPU: 'High CPU', IBMiASPWarning: 'System ASP over threshold',
  IBMiASPCritical: 'System ASP critically full', IBMiASPFillingFast: 'System ASP filling fast', IBMiDiskUnitFull: 'Disk unit filling up',
  IBMiDiskUnitBusy: 'Disk unit busy', IBMiJobQueueHeld: 'Job queue held', IBMiSubsystemDown: 'Subsystem down',
  LookoutErrorBudgetFastBurn: 'Error budget burning fast', LookoutErrorBudgetSlowBurn: 'Error budget burning', LookoutSlowCollections: 'Slow collections',
};
const alertTitle = (a) => ALERT_TITLES[a.name] || a.name;
const JOB_TYPES = { BCH: 'Batch', BCI: 'Batch immediate', INT: 'Interactive', PJ: 'Prestart', ASJ: 'Autostart', SBS: 'Subsystem monitor', SYS: 'System', RDR: 'Spool reader', WTR: 'Spool writer', PDJ: 'Print driver' };
const TYPE_FILTERS = [['all', 'All'], ['BCH', 'Batch'], ['INT', 'Interactive'], ['PJ', 'Prestart'], ['SYS', 'System'], ['MSGW', 'In MSGW']];
const RANGE_LABEL = { '1h': '1 hour', '6h': '6 hours', '24h': '24 hours' };

// ---------- data providers ----------
async function makeProvider() {
  let res = null;
  try { res = await fetch('api/snapshot', { cache: 'no-store', headers: { accept: 'application/json' } }); } catch { res = null; }
  const isJson = res && (res.headers.get('content-type') || '').includes('application/json');
  // A 404 means no Lookout server here (static hosting), even if the host answers in JSON.
  if (isJson && res.status !== 404) return liveProvider();
  return demoProvider();
}

function liveProvider() {
  const get = async (path) => {
    let res;
    try { res = await fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } }); } catch { throw new Error('The Lookout server is not responding. Check that it is still running.'); }
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { location.href = `/login?next=${encodeURIComponent(`/${location.hash}`)}`; throw new Error('Signing you in again.'); }
    if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : `The Lookout server answered ${res.status}.`);
    return body;
  };
  fetch('auth/me', { cache: 'no-store' }).then((r) => r.json()).then((me) => { S.me = me; renderAccount(); }).catch(() => {});
  return { kind: 'live', snapshot: () => get('api/snapshot'), history: (r) => get(`api/history?range=${r}`) };
}

async function demoProvider() {
  const [{ createDemo }, { createEngine, RANGES }] = await Promise.all([import('./demo.js'), import('./engine.js')]);
  const d = createDemo();
  const e = createEngine({ source: d.source, version: 'demo' });
  e.seed(d.backfill());
  return {
    kind: 'demo',
    async snapshot() {
      await e.collect();
      const s = e.snapshot();
      s.source = 'demo';
      s.integrations = { prometheus: { lastScrape: null }, alertmanager: { configured: false }, grafana: { url: null }, intervalMs: S.interval, simulated: true };
      return s;
    },
    history: async (r) => e.series(RANGES[r]),
  };
}

async function tick() {
  clearTimeout(S.timer);
  try {
    S.provider ??= await makeProvider();
    S.data = await S.provider.snapshot();
    S.error = null;
  } catch (e) {
    S.error = e.message;
  }
  await loadHistory();
  render();
  if (!S.paused) S.timer = setTimeout(tick, S.interval);
}

async function loadHistory(force = false) {
  if (!['trends', 'health'].includes(S.view) || !S.provider) return;
  const key = S.range;
  if (!force && S.historyKey === key && Date.now() - S.historyAt < 30e3) return;
  try {
    S.history = await S.provider.history(key);
    S.historyKey = key; S.historyAt = Date.now();
  } catch (e) { S.error = e.message; }
}

// ---------- shared pieces ----------
const meter = (v, cls = '', big = false) => `<div class="meter ${cls} ${big ? 'lg' : ''}" role="img" aria-label="${esc(pct(v))}"><i style="width:${Math.max(0, Math.min(100, v)).toFixed(1)}%"></i></div>`;
const segmented = (id, opts, cur, label) => `<div class="segmented" role="group" aria-label="${esc(label)}" id="${id}">${opts.map(([k, l]) => `<button type="button" data-k="${esc(k)}" aria-pressed="${k === cur}">${esc(l)}</button>`).join('')}</div>`;
const empty = (state, title, text) => `<div class="empty">${glyph(state, 30)}<b>${esc(title)}</b><span>${esc(text)}</span></div>`;
const levelColor = (l) => ({ ok: 'var(--blue)', warning: 'var(--orange)', critical: 'var(--red)' }[l]);
const alertState = (a) => (a.state === 'firing' ? a.severity : a.state);
const jobId = (j) => `${j.number}/${j.user}/${j.name}`;

function overall(d) {
  const f = d.alerts.firing;
  const crit = f.filter((a) => a.severity === 'critical'), warn = f.filter((a) => a.severity !== 'critical');
  if (d.stale) return { state: 'critical', title: `Lookout can’t reach ${d.system.name}`, text: `Showing the last good data from ${clock(d.timestamp)}. ${d.health.lastError?.message || ''}` };
  if (!f.length) return { state: 'ok', title: `${d.system.name} is healthy`, text: 'No alerts are firing. Lookout checks every rule on each collection.' };
  const parts = [];
  if (crit.length) parts.push(`${crit.length} critical ${crit.length === 1 ? 'alert' : 'alerts'}`);
  if (warn.length) parts.push(`${warn.length} ${warn.length === 1 ? 'warning' : 'warnings'}`);
  const first = crit[0] || warn[0];
  return { state: crit.length ? 'critical' : 'warning', title: `${parts.join(' and ')} on ${d.system.name}`, text: first.summary };
}

function jobTable(jobs, compact = false) {
  if (!jobs.length) return empty('info', 'No jobs match', 'Clear the search or choose another job type.');
  const cols = compact
    ? [['name', 'Job'], ['subsystem', 'Subsystem', false, 'hide-sm'], ['status', 'Status'], ['cpuPct', 'CPU', true]]
    : [['name', 'Job'], ['subsystem', 'Subsystem'], ['type', 'Type'], ['function', 'Function'], ['status', 'Status'], ['cpuPct', 'CPU', true], ['cpuTimeMs', 'CPU time', true], ['diskIO', 'Disk I/O', true], ['threads', 'Threads', true], ['tempMB', 'Temp storage', true]];
  const head = cols.map(([k, label, num, extra = '']) => {
    if (compact) return `<th class="${num ? 'num' : ''} ${extra}">${label}</th>`;
    const sorted = S.sort.key === k;
    return `<th class="${num ? 'num' : ''}" ${sorted ? `aria-sort="${S.sort.dir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${k}">${label}${sorted ? (S.sort.dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>`;
  }).join('');
  const max = Math.max(1, ...jobs.map((j) => j.cpuPct));
  const rows = jobs.map((j) => {
    const cell = {
      name: `<div class="jobname"><span class="mono">${esc(j.name)}</span><span class="mono">${esc(j.number)}/${esc(j.user)}</span></div>`,
      subsystem: esc(j.subsystem || '—'),
      type: esc(JOB_TYPES[j.type] || j.type),
      function: `<span class="mono">${esc(j.function || '—')}</span>`,
      status: j.status === 'MSGW' ? badge('warning', 'MSGW') : `<span class="mono">${esc(j.status)}</span>`,
      cpuPct: `<div class="bar-cell">${meter((j.cpuPct / max) * 100)}<span class="num">${esc(n1(j.cpuPct))}%</span></div>`,
      cpuTimeMs: esc(cpuTime(j.cpuTimeMs)), diskIO: esc(n0(j.diskIO)), threads: esc(n0(j.threads)), tempMB: esc(mb(j.tempMB)),
    };
    return `<tr class="${j.status === 'MSGW' ? 'msgw' : ''}">${cols.map(([k, , num, extra = '']) => `<td class="${num ? 'num' : ''} ${extra}">${cell[k]}</td>`).join('')}</tr>`;
  }).join('');
  return `<div class="scroll"><table class="${compact ? '' : 'stack'}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function alertRow(a, compact = false) {
  const st = alertState(a);
  const when = a.state === 'firing' ? `for ${span(Date.now() - a.since)}`
    : a.state === 'pending' ? `pending ${span(Date.now() - a.since)}`
      : `ended ${ago(a.endsAt)}`;
  if (compact) {
    return `<li>${glyph(st)}<div class="grow"><p class="title">${esc(alertTitle(a))}</p><p class="sub">${esc(a.summary)}</p></div><span class="end">${esc(when)}</span></li>`;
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
    <summary>${glyph(st)}<div><p class="alert-name">${esc(alertTitle(a))}</p><p class="alert-sum">${esc(a.summary)}</p></div><span class="alert-when">${esc(when)}</span><span class="chev">${icon('chevron', 16)}</span></summary>
    <div class="alert-body">
      <ul class="list kv">${rows.map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join('')}<li><span>Rule</span><span class="mono">${esc(a.name)}</span></li></ul>
      ${labels ? `<div><h3>Labels</h3><div class="chips">${labels}</div></div>` : ''}
      ${steps ? `<div><h3>What to do</h3><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>` : ''}
      ${a.expr ? `<div><h3>Prometheus expression</h3><code>${esc(a.expr)}</code></div>` : ''}
    </div></details></li>`;
}

// ---------- views ----------
const VIEWS = {
  overview: {
    title: () => 'Overview',
    subtitle: (d) => `${d.system.name}, ${d.system.release} on ${d.system.model}`,
    mount(el) {
      el.innerHTML = `<div class="grid">
        <section class="card hero s12" aria-label="System status">
          <div class="hero-state" id="ov-state"></div>
          <div class="rings" id="ov-rings">
            ${['CPU', 'System ASP', 'Error budget'].map((l, i) => `<div class="ring-item" data-i="${i}"><div class="ring-wrap">${ring(0, 'var(--blue)')}<div class="val"><b></b><span></span></div></div><span>${l}</span></div>`).join('')}
          </div>
        </section>
        <section class="card fill s8"><div class="card-head"><h2>CPU</h2><p id="ov-cpu-note"></p></div><div class="chart" id="ov-cpu" role="img" aria-label="CPU over the last 10 minutes. Use the arrow keys to read values."></div>
          <details class="data"><summary>Show as a table</summary><div class="scroll"><table><thead><tr><th>Time</th><th class="num">CPU</th></tr></thead><tbody id="ov-cpu-table"></tbody></table></div></details></section>
        <section class="card s4"><div class="card-head"><h2>Firing alerts</h2><a href="#alerts">All alerts${icon('chevron', 14)}</a></div><div id="ov-alerts"></div></section>
        <div class="s12 tiles" id="ov-tiles"></div>
        <section class="card s8"><div class="card-head"><h2>Busiest jobs</h2><a href="#jobs">All jobs${icon('chevron', 14)}</a></div><div id="ov-jobs"></div></section>
        <section class="card s4"><div class="card-head"><h2>Collector</h2><a href="#health">Details${icon('chevron', 14)}</a></div><ul class="list kv" id="ov-collector"></ul></section>
      </div>`;
      S.charts.cpu = lineChart($('#ov-cpu'), { series: [], yMax: 100, yFmt: (v, tip) => (tip ? pct(v) : `${Math.round(v)}%`), thresholds: [{ v: 85, label: 'Alert above 85%', color: 'var(--orange)' }], nowLabel: true, liveDot: true, tipTime: clock });
      if (!S.ringsShown) { $('#ov-rings').classList.add('enter'); S.ringsShown = true; setTimeout(() => $('#ov-rings')?.classList.remove('enter'), 1500); }
    },
    update(d) {
      const o = overall(d);
      $('#ov-state').innerHTML = `${glyph(o.state, 34)}<div><h2>${esc(o.title)}</h2><p>${esc(o.text)}</p></div>`;
      const cpuL = level(d.status.cpuPct, THRESHOLDS.cpu), aspL = level(d.status.aspUsedPct, THRESHOLDS.asp);
      const b = d.health.availabilityBudget;
      const rings = [
        [d.status.cpuPct / 100, levelColor(cpuL), pct(d.status.cpuPct).replace('.0%', '%'), `${d.system.cpus} processors`],
        [d.status.aspUsedPct / 100, aspL === 'ok' ? 'var(--indigo)' : levelColor(aspL), pct(d.status.aspUsedPct), `${gb(d.status.aspTotalGB * (1 - d.status.aspUsedPct / 100))} free`],
        [b, b < 0.25 ? 'var(--red)' : b < 0.5 ? 'var(--orange)' : 'var(--green)', `${Math.round(b * 100)}%`, 'left today'],
      ];
      $$('#ov-rings .ring-item').forEach((item, i) => {
        const [v, color, big, small] = rings[i];
        const c = item.querySelector('.ring-value');
        const full = parseFloat(c.style.getPropertyValue('--full'));
        c.setAttribute('stroke', color);
        c.setAttribute('stroke-dashoffset', String(full * (1 - Math.max(0, Math.min(1, v)))));
        item.querySelector('.val b').textContent = big;
        item.querySelector('.val span').textContent = small;
      });
      const hist = d.cpuHistory;
      const avg = hist.reduce((a, p) => a + p.v, 0) / (hist.length || 1);
      $('#ov-cpu-note').textContent = `Now ${pct(d.status.cpuPct)}, average ${pct(avg)} over ${span(hist.length ? hist.at(-1).t - hist[0].t : 0)}`;
      S.charts.cpu.update({ series: [{ name: 'CPU', color: 'var(--blue)', values: hist, fill: true }] });
      $('#ov-cpu-table').innerHTML = [...hist].reverse().map((p) => `<tr><td>${esc(clock(p.t))}</td><td class="num">${esc(pct(p.v))}</td></tr>`).join('');
      const f = d.alerts.firing;
      $('#ov-alerts').innerHTML = f.length
        ? `<ul class="list">${f.slice(0, 5).map((a) => alertRow(a, true)).join('')}</ul>${f.length > 5 ? `<p class="note">${f.length - 5} more on the Alerts page.</p>` : ''}`
        : empty('ok', 'All clear', 'No alerts are firing.');
      const st = d.status;
      $('#ov-tiles').innerHTML = [['Jobs in system', n0(st.totalJobs)], ['Active jobs', n0(st.activeJobs)], ['Batch running', n0(st.batchRunning)], ['Interactive', n0(st.interactiveJobs)], ['Active threads', n0(st.activeThreads)], ['Temporary storage', mb(st.tempStorageMB)]]
        .map(([l, v]) => `<div class="tile"><p>${l}</p><b>${esc(v)}</b></div>`).join('');
      $('#ov-jobs').innerHTML = jobTable([...d.jobs].sort((a, b2) => b2.cpuPct - a.cpuPct).slice(0, 6), true);
      const h = d.health, scrape = d.integrations?.prometheus?.lastScrape;
      $('#ov-collector').innerHTML = [
        ['Succeeded, 24 h', pct2(h.availability)],
        ['Collection time, p95', ms(h.p95)],
        ['Last collection', h.lastSuccess ? ago(h.lastSuccess) : 'Not yet'],
        ['Prometheus', d.integrations?.simulated ? 'Not connected in the demo' : scrape ? `Scraped ${ago(scrape)}` : 'Not scraped yet'],
      ].map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join('');
    },
  },

  alerts: {
    title: () => 'Alerts',
    subtitle: (d) => (d.alerts.source === 'alertmanager' ? 'Firing alerts come from Alertmanager. Pending and resolved alerts come from Lookout’s built-in rules.' : 'Lookout checks these rules on every collection. The same rules ship for Prometheus in ops/prometheus.'),
    mount(el) {
      el.innerHTML = `<div class="bar-row" id="al-tabs"></div><section class="card"><div id="al-list"></div></section>`;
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

  trends: {
    title: () => 'Trends',
    subtitle: () => 'History kept by Lookout for the last 24 hours. Prometheus keeps 30 days.',
    mount(el) {
      el.innerHTML = `<div class="bar-row">${segmented('tr-range', Object.entries(RANGE_LABEL), S.range, 'Time range')}</div>
        <div class="grid">
          <section class="card s6"><div class="card-head"><h2>CPU</h2><p id="tr-cpu-note"></p></div><div class="chart short" id="tr-cpu"></div><div class="legend"><span><i style="background:var(--blue)"></i>Average</span><span><i style="background:var(--blue);opacity:.35"></i>Peak</span></div></section>
          <section class="card s6"><div class="card-head"><h2>System ASP</h2><p id="tr-asp-note"></p></div><div class="chart short" id="tr-asp"></div><p class="note" id="tr-forecast"></p></section>
          <section class="card s6"><div class="card-head"><h2>Active jobs</h2><p id="tr-jobs-note"></p></div><div class="chart short" id="tr-jobs"></div></section>
          <section class="card s6"><div class="card-head"><h2>Work waiting on people</h2><p id="tr-wait-note"></p></div><div class="chart short" id="tr-wait"></div><div class="legend"><span><i style="background:var(--orange)"></i>Jobs in MSGW</span><span><i style="background:var(--red)"></i>Messages waiting for a reply</span></div></section>
        </div>`;
      const tf = (t) => (S.range === '1h' ? hm(t) : new Date(t).toLocaleTimeString([], { hour: 'numeric' }));
      const base = { series: [], xFmt: tf, nowLabel: true };
      S.charts.cpu = lineChart($('#tr-cpu'), { ...base, yMax: 100, yFmt: (v, tip) => (tip ? pct(v) : `${Math.round(v)}%`), thresholds: [{ v: 85, label: '85%', color: 'var(--orange)' }] });
      S.charts.asp = lineChart($('#tr-asp'), { ...base, yFmt: (v, tip) => (tip ? `${v.toFixed(2)}%` : `${v.toFixed(1)}%`) });
      S.charts.jobs = lineChart($('#tr-jobs'), { ...base, yFmt: (v) => n0(v) });
      S.charts.wait = lineChart($('#tr-wait'), { ...base, yFmt: (v) => n0(v) });
      el.addEventListener('click', async (e) => {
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
      S.charts.cpu.update({ from, to, series: [{ name: 'Average', color: 'var(--blue)', values: pick('cpu'), fill: true }, { name: 'Peak', color: 'var(--blue)', values: pick('cpuMax'), faint: true, width: 1.5 }] });
      const peak = P.reduce((a, p) => (p.cpuMax > a.cpuMax ? p : a), P[0]);
      $('#tr-cpu-note').textContent = `Peak ${pct(peak.cpuMax)} at ${hm(peak.t)}`;

      const asp = pick('asp');
      const lo = Math.max(0, Math.floor(Math.min(...asp.map((p) => p.v)) - 0.5)), hi = Math.min(100, Math.ceil(Math.max(...asp.map((p) => p.v)) + 0.5));
      S.charts.asp.update({ from, to, yMin: lo, yMax: hi, series: [{ name: 'Used', color: 'var(--indigo)', values: asp, fill: true }],
        thresholds: [[80, 'var(--orange)'], [90, 'var(--red)']].filter(([v]) => v >= lo && v <= hi).map(([v, color]) => ({ v, color, label: `${v}%` })) });
      $('#tr-asp-note').textContent = `Now ${pct(asp.at(-1).v)}`;
      $('#tr-forecast').textContent = forecast(asp);

      const jobs = pick('active');
      S.charts.jobs.update({ from, to, series: [{ name: 'Active jobs', color: 'var(--teal)', values: jobs, fill: true }] });
      $('#tr-jobs-note').textContent = `Between ${n0(Math.min(...jobs.map((p) => p.v)))} and ${n0(Math.max(...jobs.map((p) => p.v)))}`;
      const mw = pick('msgw'), rp = pick('replies');
      S.charts.wait.update({ from, to, yMax: Math.max(3, ...mw.map((p) => p.v), ...rp.map((p) => p.v)), series: [{ name: 'MSGW', color: 'var(--orange)', values: mw, width: 4 }, { name: 'Replies', color: 'var(--red)', values: rp, width: 1.75 }] });
      $('#tr-wait-note').textContent = `Now ${mw.at(-1).v} in MSGW, ${rp.at(-1).v} waiting`;
    },
  },

  jobs: {
    title: () => 'Active jobs',
    subtitle: (d) => `${d.jobs.length} jobs shown, read from QSYS2.ACTIVE_JOB_INFO. CPU is the share of capacity used since the previous collection.`,
    mount(el) {
      el.innerHTML = `<div class="bar-row"><label class="search">${icon('search', 16)}<span class="sr">Search jobs</span><input id="job-q" type="search" placeholder="Search job, user, subsystem or program" autocomplete="off" value="${esc(S.q)}"></label><div id="job-types"></div></div><section class="card"><div id="job-table"></div></section>`;
      $('#job-q').addEventListener('input', (e) => { S.q = e.target.value; render(); });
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
      const count = (k) => (k === 'all' ? d.jobs.length : k === 'MSGW' ? d.jobs.filter((j) => j.status === 'MSGW').length : d.jobs.filter((j) => j.type === k).length);
      $('#job-types').innerHTML = segmented('job-seg', TYPE_FILTERS.map(([k, l]) => [k, `${l} ${count(k)}`]), S.type, 'Job type');
      const q = S.q.trim().toLowerCase();
      const jobs = d.jobs.filter((j) => {
        if (S.type === 'MSGW' ? j.status !== 'MSGW' : S.type !== 'all' && j.type !== S.type) return false;
        return !q || [j.name, j.user, j.number, j.subsystem, j.function, j.status].some((v) => String(v || '').toLowerCase().includes(q));
      });
      const { key, dir } = S.sort;
      jobs.sort((a, b) => (typeof a[key] === 'number' ? a[key] - b[key] : String(a[key]).localeCompare(String(b[key]))) * dir);
      $('#job-table').innerHTML = jobTable(jobs);
    },
  },

  messages: {
    title: () => 'Operator messages',
    subtitle: () => 'QSYSOPR, read from QSYS2.MESSAGE_QUEUE_INFO. Lookout only reads messages; answer them with WRKMSG QSYSOPR or in Navigator for i.',
    mount(el) {
      el.innerHTML = `<div class="grid"><section class="card s12"><div class="card-head"><h2>Waiting for a reply</h2><p id="msg-w-n"></p></div><div id="msg-w"></div></section>
        <section class="card s12"><div class="card-head"><h2>Recent messages</h2><p id="msg-r-n"></p></div><div id="msg-r"></div></section></div>`;
    },
    update(d) {
      const row = (m) => {
        const st = m.needsReply ? 'critical' : m.severity >= 40 ? 'warning' : 'info';
        return `<div class="msg">${glyph(st)}<span class="id">${esc(m.id)}</span><p>${esc(m.text)}</p><time datetime="${esc(new Date(m.time).toISOString())}" title="${esc(new Date(m.time).toLocaleString())}">${esc(ago(m.time))}</time>
          <p class="meta">${m.needsReply ? 'Reply needed' : `Severity ${esc(m.severity)}`}, ${esc(m.type.toLowerCase())} from <span class="mono">${esc(m.fromJob)}</span></p></div>`;
      };
      const w = d.messages.filter((m) => m.needsReply).sort((a, b) => b.time - a.time);
      const r = d.messages.filter((m) => !m.needsReply).sort((a, b) => b.time - a.time);
      $('#msg-w-n').textContent = w.length ? `${w.length} ${w.length === 1 ? 'message' : 'messages'}` : '';
      $('#msg-r-n').textContent = `${r.length} ${r.length === 1 ? 'message' : 'messages'}`;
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
        <div class="figure"><b>${esc(pct(s.aspUsedPct))}</b><small>${esc(gb(s.aspTotalGB * (1 - s.aspUsedPct / 100)))} free of ${esc(gb(s.aspTotalGB))}</small></div>
        <div style="margin:14px 0 8px">${meter(s.aspUsedPct, l === 'ok' ? '' : l, true)}</div>
        ${badge(l, l === 'ok' ? 'Under the threshold' : l === 'warning' ? 'Over the storage threshold' : 'Critically full')}`;
      const units = [...d.disks].sort((a, b) => a.asp - b.asp || a.unit - b.unit);
      $('#st-n').textContent = `${units.length} units`;
      $('#st-units').innerHTML = `<div class="scroll"><table class="stack"><thead><tr><th>Unit</th><th>ASP</th><th>Resource</th><th>Type</th><th class="num">Capacity</th><th>Used</th><th class="num">Busy</th></tr></thead><tbody>
        ${units.map((u) => { const ul = level(u.pctUsed, THRESHOLDS.disk); return `<tr><td>${esc(u.unit)}</td><td>${esc(u.asp)}</td><td class="mono">${esc(u.resource)}</td><td class="mono">${esc(u.type)}</td><td class="num">${esc(gb(u.capacityGB))}</td>
        <td><div class="bar-cell">${meter(u.pctUsed, ul === 'ok' ? '' : ul)}<span class="num">${esc(pct(u.pctUsed))}</span></div></td><td class="num">${esc(pct(u.busyPct))}</td></tr>`; }).join('')}</tbody></table></div>`;
    },
  },

  work: {
    title: () => 'Subsystems and queues',
    subtitle: () => 'Read from QSYS2.SUBSYSTEM_INFO and QSYS2.JOB_QUEUE_INFO.',
    mount(el) {
      el.innerHTML = `<div class="grid"><section class="card s6"><div class="card-head"><h2>Subsystems</h2><p id="wk-s-n"></p></div><div id="wk-s"></div></section>
        <section class="card s6"><div class="card-head"><h2>Job queues</h2><p>A held queue with jobs waiting raises an alert</p></div><div id="wk-q"></div></section></div>`;
    },
    update(d) {
      $('#wk-s-n').textContent = `${d.subsystems.filter((s) => s.status === 'ACTIVE').length} of ${d.subsystems.length} active`;
      $('#wk-s').innerHTML = `<ul class="list">${d.subsystems.map((s) => `<li><div class="grow"><p class="title mono">${esc(s.library)}/${esc(s.name)}</p><p class="sub">${s.status === 'ACTIVE' ? `${s.active} ${s.active === 1 ? 'job' : 'jobs'}${s.max ? `, maximum ${s.max}` : ''}` : 'Not started'}</p></div>${s.status === 'ACTIVE' ? badge('ok', 'Active') : badge('pending', 'Inactive')}</li>`).join('')}</ul>`;
      $('#wk-q').innerHTML = `<ul class="list">${d.jobQueues.map((q) => `<li><div class="grow"><p class="title mono">${esc(q.library)}/${esc(q.name)}</p><p class="sub">${esc(q.waiting)} waiting${q.subsystem ? `, served by ${esc(q.subsystem)}` : ''}</p></div>${q.status === 'HELD' ? badge(q.waiting ? 'warning' : 'pending', 'Held') : badge('ok', 'Released')}</li>`).join('')}</ul>`;
    },
  },

  health: {
    title: () => 'Collector health',
    subtitle: () => 'How well Lookout itself is doing its job, measured against its service level objectives.',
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
      const qe = h.queryErrors || {};
      $('#hl-q').innerHTML = q.length ? `<ul class="list">${q.map(([k, v]) => (qe[k]
        ? `<li>${glyph('warning')}<div class="grow"><p class="title mono">${esc(k)}</p><p class="sub">${esc(qe[k])}</p></div><span class="end">${esc(ms(v))}</span></li>`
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
        ['Grafana', it.grafana?.url ? 'Dashboards for 30 days of history.' : 'Set GRAFANA_URL to link the Lookout dashboard.', it.grafana?.url ? 'ok' : 'pending', it.grafana?.url ? 'Linked' : 'Off'],
      ];
      $('#hl-int').innerHTML = rows.map(([n, text, st, word], i) => `<li><div class="grow"><p class="title">${i === 2 && it.grafana?.url ? `<a href="${esc(it.grafana.url)}" target="_blank" rel="noopener">${n} ${icon('external', 14)}</a>` : n}</p><p class="sub">${esc(text)}</p></div>${badge(st, word)}</li>`).join('');
      const eps = [['/metrics', 'Prometheus metrics: IBM i and Lookout itself'], ['/healthz', 'Liveness: the process is up'], ['/readyz', 'Readiness: the last collection is recent'], ['/api/snapshot', 'Everything on this dashboard, as JSON'], ['/api/history?range=24h', 'Bucketed history for charts']];
      $('#hl-ep').innerHTML = demo
        ? `<li><div class="grow"><p class="title">Not available in the demo</p><p class="sub">These endpoints are served by the Lookout server. Run it with npm start or Docker Compose.</p></div></li>`
        : eps.map(([p, t]) => `<li><div class="grow"><p class="title mono">${esc(p)}</p><p class="sub">${esc(t)}</p></div><button class="copy" type="button" data-copy="${esc(p.slice(1))}">${icon('copy', 14)}<span>Copy</span></button></li>`).join('');
    },
  },
};

function forecast(asp) {
  if (S.range === '1h') return 'Choose 6 or 24 hours to see a forecast.';
  const n = asp.length;
  if (n < 10) return '';
  const t0 = asp[0].t;
  const xs = asp.map((p) => (p.t - t0) / 864e5), ys = asp.map((p) => p.v);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / (xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1);
  const now = ys.at(-1);
  if (slope <= 0.02) return 'Steady. At this rate the system ASP is not filling up.';
  const to90 = (90 - now) / slope;
  return `Growing about ${slope.toFixed(2)} points a day. ${now < 90 ? `At this rate it passes 90% in about ${to90 < 2 ? `${Math.round(to90 * 24)} hours` : `${Math.round(to90)} days`}.` : ''}`;
}

// ---------- chrome ----------
function renderAccount() {
  const el = $('#account');
  const me = S.me;
  if (!me?.auth || !me.user) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<span class="avatar" aria-hidden="true">${esc(me.user.slice(0, 1).toUpperCase())}</span><div class="grow"><p class="who">${esc(me.user)}</p><p class="role">Signed in</p></div><button type="button" class="signout" id="signout">Sign out</button>`;
  $('#signout').addEventListener('click', async () => {
    try { await fetch('auth/logout', { method: 'POST' }); } catch {}
    location.href = '/login';
  });
}

function renderNav(d) {
  const counts = d ? {
    alerts: [d.alerts.firing.length, d.alerts.firing.some((a) => a.severity === 'critical') ? 'critical' : 'warning'],
    messages: [d.messages.filter((m) => m.needsReply).length, 'critical'],
    jobs: [d.jobs.filter((j) => j.status === 'MSGW').length, 'warning'],
    work: [d.jobQueues.filter((q) => q.status === 'HELD' && q.waiting > 0).length, 'warning'],
  } : {};
  $('#nav').innerHTML = NAV.map(([g, items]) => `<div class="nav-group"><p>${g}</p>${items.map(([k, l]) => {
    const [n, sev] = counts[k] || [0];
    return `<a href="#${k}" ${S.view === k ? 'aria-current="page"' : ''}>${icon(NAV_ICON[k], 18)}<span>${l}</span>${n ? `<span class="count ${sev}" aria-label="${n} need attention">${n}</span>` : ''}</a>`;
  }).join('')}</div>`).join('');
}

function renderChrome(d) {
  renderNav(d);
  $('#brand-sys').textContent = `${d.system.name}, ${d.system.release}`;
  const src = $('#source');
  if (S.error || d.stale) src.innerHTML = `<b><i class="down"></i>Connection lost</b>Showing data from ${esc(clock(d.timestamp))}.`;
  else if (d.source === 'live') src.innerHTML = `<b><i></i>Live</b>Reading IBM i SQL services every ${esc(span(d.integrations?.intervalMs || 15000))}.`;
  else if (d.integrations?.simulated) src.innerHTML = '<b><i class="demo"></i>Demo data</b>Simulated in your browser. Run Lookout with your IBM i details for live data.';
  else src.innerHTML = '<b><i class="demo"></i>Demo data</b>The Lookout server has no IBM i details yet. Add them to .env to see live data.';
  $('#updated').textContent = S.paused ? `Paused at ${clock(d.timestamp)}` : `Updated ${clock(d.timestamp)}`;
  const firing = d.alerts.firing.length;
  document.title = firing ? `(${firing}) ${d.system.name} – Lookout` : `${d.system.name} – Lookout`;
}

function labelStacks() {
  for (const t of $$('table.stack')) {
    const heads = [...t.tHead.rows[0].cells].map((c) => c.textContent.replace(/[↑↓]/g, '').trim());
    for (const r of t.tBodies[0].rows) [...r.cells].forEach((c, i) => { c.dataset.l = heads[i] || ''; });
  }
}

function render() {
  const banner = $('#banner');
  const d = S.data;
  const msg = S.error || (d?.stale ? `Lookout can’t reach ${d.system.name}. ${d.health.lastError?.message || ''}` : '');
  const partial = d && !msg ? Object.keys(d.health?.queryErrors || {}).filter((k) => k !== 'system') : [];
  banner.hidden = !msg && !partial.length;
  banner.classList.toggle('info', !msg && partial.length > 0);
  if (msg) banner.innerHTML = `${glyph('critical')}<span>${esc(msg)} Retrying every ${esc(span(S.interval))}.</span>`;
  else if (partial.length) banner.innerHTML = `${glyph('info')}<span>This profile can’t read ${esc(partial.join(', '))}, so those parts are empty. <a href="#health">See Collector health</a> for the reasons.</span>`;
  if (!d) return;
  renderChrome(d);
  const v = VIEWS[S.view];
  $('#title').textContent = v.title(d);
  $('#toolbar-title').textContent = v.title(d);
  $('#subtitle').textContent = v.subtitle(d);
  if (S.mounted !== S.view) {
    clearCharts(); S.charts = {};
    const el = $('#view');
    const fresh = el.cloneNode(false); // drop listeners from the previous view
    el.replaceWith(fresh);
    v.mount(fresh);
    S.mounted = S.view;
  }
  v.update(d);
  labelStacks();
}

function route() {
  const v = location.hash.slice(1);
  S.view = VIEWS[v] ? v : 'overview';
  renderNav(S.data);
  if (S.data) { loadHistory().then(render); render(); }
}

{
  window.addEventListener('hashchange', route);
  window.addEventListener('scroll', () => $('#toolbar').classList.toggle('scrolled', window.scrollY > 40), { passive: true });
  const sel = $('#interval');
  sel.value = String(S.interval);
  sel.addEventListener('change', () => { S.interval = +sel.value; remember('interval', S.interval); if (!S.paused) tick(); });
  const pause = $('#pause');
  const setPause = () => { pause.innerHTML = icon(S.paused ? 'play' : 'pause', 16); pause.setAttribute('aria-pressed', String(S.paused)); pause.setAttribute('aria-label', S.paused ? 'Resume updates' : 'Pause updates'); pause.title = pause.getAttribute('aria-label'); };
  setPause();
  pause.addEventListener('click', () => { S.paused = !S.paused; setPause(); if (S.paused) { clearTimeout(S.timer); render(); } else tick(); });
  route();
  tick();
}
