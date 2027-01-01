// Lookout for i dashboard: the entry point loaded by app.html.
// This file fetches snapshots (from the server, or the in-browser demo), decides which page is on
// screen and redraws it, and runs the sidebar and keyboard shortcuts. The pages themselves live in
// dashboard/views/, the frame around them in dashboard/chrome.js and shared pieces in dashboard/.
import { $, esc, glyph, icon, span } from './util.js';
import { PART_LABELS, FAILURE_WORDS, failureKind } from './ibmi.js';
import { clearCharts } from './charts.js';
import { applyTheme, themeMenu } from './theme.js';
import { createInspector } from './inspector.js';
import { createPalette } from './palette.js';
import { labelStacks, renderAccount, renderChrome, renderNav } from './dashboard/chrome.js';
import { makeIncidentStore, onIncidentAction, onIncidentSubmit } from './dashboard/incident-ui.js';
import { buildFleet } from './dashboard/shared.js';
import { NAV, RANGE_LABEL, S, TAB_GROUPS, remember, tabGroup } from './dashboard/state.js';
import { VIEWS } from './dashboard/views/index.js';
import { overlay, streaming, syncStream } from './dashboard/live.js';
import { reportModules } from './dashboard/views/export.js';
import { checkBuild } from './dashboard/update.js';
import { patch } from './dashboard/patch.js';
import { groupBlocked } from './dashboard/model.js';

let INSPECTOR = null;

// ---------- data providers ----------
const NOT_RESPONDING = 'The Lookout for i server is not responding. Check that it is still running.';
const isJson = (res) => (res.headers.get('content-type') || '').includes('application/json');
// A page instead of data: usually a proxy's error or sign-in page.
const notOurs = (res) => (res.ok ? 'Something other than the Lookout for i server answered. Reload the page to sign in again.' : `The Lookout for i server answered ${res.status}.`);

async function makeProvider() {
  let res;
  try { res = await fetch('api/snapshot', { cache: 'no-store', headers: { accept: 'application/json' } }); } catch { res = null; }
  // Only a 404 means there is no Lookout for i server here (static hosting), so only that shows the demo.
  // Anything else is a server in trouble, or a proxy in front of it: say so and try again, because
  // simulated alerts must never stand in for a system someone is watching.
  if (!res) throw new Error(NOT_RESPONDING);
  if (res.status === 404) return demoProvider();
  if (isJson(res)) return liveProvider();
  throw new Error(notOurs(res));
}

function liveProvider() {
  const get = async (path) => {
    let res;
    try { res = await fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } }); } catch { throw new Error(NOT_RESPONDING); }
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname + location.hash)}`; throw new Error('Signing you in again.'); }
    if (res.ok && !isJson(res)) throw new Error(notOurs(res));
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
      s.integrations = { prometheus: { lastScrape: null }, alertmanager: { configured: false }, grafana: { url: null }, intervalMs: S.interval || 5000, simulated: true };
      return s;
    },
    async history(r) {
      if (RANGES[r]) return active().engine.series(RANGES[r]);
      // Longer ranges: the same made-up history the demo reports use, folded into chart points.
      const [{ demoSamples }, { LONG_RANGES, trendStep, bucket, longSeries }] = await Promise.all([import('./report/series.js'), import('./trend.js')]);
      const rangeMs = LONG_RANGES[r] || LONG_RANGES['7d'], stepMs = trendStep(rangeMs);
      const to = Math.floor(Date.now() / stepMs) * stepMs, from = to - rangeMs;
      return longSeries(bucket(demoSamples(from, to, { stepMs: 15 * 60e3 }), from, stepMs), { from, to, stepMs, source: 'demo' });
    },
    async reportData(q) {
      const { demoSamples, rawStep, periodRange } = await import('./report/series.js');
      const stepMs = q.interval * 60e3;
      const { from, to } = periodRange(q.period, { tz: q.tz, fromDate: q.from, toDate: q.to });
      return { source: 'demo', from, to, stepMs, tz: q.tz, system: active().engine.snapshot()?.system, samples: demoSamples(from, to, { stepMs: rawStep(stepMs), tz: q.tz }) };
    },
  };
}

export function switchSystem(id) {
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

// How long until this screen asks for a snapshot again. With the live stream open the server says
// when a collection is new, so polling is only a safety net. "Live" without a stream (the demo, or
// while the stream reconnects) polls every 5 s.
const LIVE_SAFETY_MS = 60e3;
const pollMs = () => (streaming() ? LIVE_SAFETY_MS : S.interval || 5000);
const STREAM = { onCollected: () => tick(), onReading: () => renderLive() };

let ticking = false, again = false;
export async function tick() {
  // A collection can finish while the last fetch is still out: fetch once more after it, never twice at once.
  if (ticking) { again = true; return; }
  ticking = true;
  clearTimeout(S.timer);
  try {
    S.provider ??= await makeProvider();
    await ensureSystemPicker();
    S.incStore ??= makeIncidentStore();
    await S.incStore.load();
    S.data = overlay(await S.provider.snapshot());
    S.updateReady = checkBuild(S.data?.build);
    S.fleet = buildFleet();
    S.incidents = S.incStore.sync(S.data);
    S.incById = new Map(S.incidents.map((i) => [i.key, i]));
    S.error = null;
  } catch (e) {
    S.error = e.message;
  }
  await loadHistory();
  render();
  syncStream(STREAM);
  ticking = false;
  if (again) { again = false; return tick(); }
  if (!S.paused) S.timer = setTimeout(tick, pollMs());
}

// A fast reading changed the figures: redraw the pages that show them, and the header.
const LIVE_VIEWS = new Set(['overview', 'health', 'capacity', 'storage']);
function renderLive() {
  if (S.paused || !S.data) return;
  if (LIVE_VIEWS.has(S.view)) render(); else renderChrome(S.data);
}

export async function loadHistory(force = false) {
  // The Overview keeps a day of readings for the system ASP's trend line and its forecast.
  if (S.view === 'overview' && S.provider && (force || Date.now() - S.ovHistoryAt > 60e3)) {
    try { S.ovHistory = await S.provider.history('24h'); S.ovHistoryAt = Date.now(); } catch { /* the trend is optional */ }
  }
  if (!['trends', 'health'].includes(S.view) || !S.provider) return;
  // Collector health only has the server's own 24 hours.
  const key = S.view === 'health' && !RANGE_LABEL[S.range] ? '24h' : S.range;
  if (!force && S.historyKey === key && Date.now() - S.historyAt < 30e3) return;
  try {
    S.history = await S.provider.history(key);
    S.historyKey = key; S.historyAt = Date.now(); S.historyError = null;
  } catch (e) {
    // The live readings are fine; only the charts are missing, so they say it (Trends, Collector health).
    S.historyError = e.message;
    if (S.historyKey !== key) { S.history = null; S.historyAt = 0; } // not another range's readings under this label
  }
}

// "Lookout for i can't show operator messages and job queues: the IBM i refused ... (SQL0666)."
// One sentence per reason, so a query limit is never reported as missing authority.
function partialText(errors, parts) {
  const byKind = new Map();
  for (const p of parts) { const k = failureKind(errors[p]); byKind.set(k, [...(byKind.get(k) || []), PART_LABELS[p] || p]); }
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);
  return [...byKind].map(([k, xs]) => `No data for ${list(xs)}: ${FAILURE_WORDS[k]}.`).join(' ');
}

export function render() {
  const banner = $('#banner');
  const d = S.data;
  const msg = S.error || (d?.stale ? `Lookout for i can’t reach ${d.system.name}. ${d.health.lastError?.message || ''}` : '');
  const partial = d && !msg ? Object.keys(d.health?.queryErrors || {}).filter((k) => k !== 'system') : [];
  banner.hidden = !msg && !partial.length && !S.notice && !S.updateReady;
  banner.classList.toggle('info', !msg && (partial.length > 0 || Boolean(S.notice) || Boolean(S.updateReady)));
  // Two different retries: the server tries the IBM i again on its own interval; this screen tries the server again on its refresh.
  const retry = S.error ? `This screen tries again every ${span(pollMs())}.` : `Lookout for i tries again every ${span(d?.integrations?.intervalMs || S.interval)}.`;
  if (msg) patch(banner, `${glyph('critical')}<span>${esc(msg)} ${esc(retry)}</span>`);
  else if (S.updateReady) patch(banner, `${glyph('info')}<span>A new version of Lookout for i is installed. This page will switch to it when you finish typing. <button type="button" class="linklike" data-reload>Reload now</button></span>`);
  else if (S.notice) patch(banner, `${glyph('warning')}<span>${esc(S.notice)}</span>`);
  else if (partial.length) patch(banner, `${glyph('info')}<span>${esc(partialText(d.health.queryErrors, partial))} <a href="#health">Collector health</a> has the full messages.</span>`);
  const v = VIEWS[S.view];
  const tg = tabGroup(S.view);
  const title = tg ? tg.title : v.title(d);
  if ($('#title').textContent !== title) $('#title').textContent = title;
  $('#toolbar-title').textContent = title;
  $('#waiting').hidden = Boolean(d);
  if (!d) {
    $('#live').classList.toggle('down', Boolean(S.error));
    patch($('#waiting'), S.error ? '<b>No reading yet</b><span>This page fills in as soon as one arrives.</span>'
      : '<span class="spinner" aria-hidden="true"></span><b>Waiting for the first reading</b>');
    return;
  }
  renderChrome(d);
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

/** The row of an alert on the Alerts page, or of the one it is folded into. */
function alertSummary(key) {
  const host = groupBlocked(S.data.alerts.firing).find((a) => a.key === key || a._also?.some((x) => x.key === key));
  return host && $(`#al-list details[data-key="${CSS.escape(host.key)}"] > summary`);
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
  if (!S.data) { render(); return; }
  loadHistory().then(render); render();
  // Keyboard focus follows the link: to the alert it opened, else to the new page's title.
  const to = (S.view === 'alerts' && p.has('open') && alertSummary(p.get('open'))) || $('#title');
  to.focus({ preventScroll: to.id === 'title' });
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
  document.addEventListener('submit', onIncidentSubmit);
  // Its href would read as a page address; the link only moves focus past the menu.
  $('.skip-link').addEventListener('click', (e) => { e.preventDefault(); $('#content').focus(); });
  $('#banner').addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });
  document.addEventListener('keydown', onIncidentAction);
  window.addEventListener('hashchange', route);
  window.addEventListener('scroll', () => $('#toolbar').classList.toggle('scrolled', window.scrollY > 40), { passive: true });
  const sel = $('#interval');
  sel.value = String(S.interval);
  sel.addEventListener('change', () => { S.interval = +sel.value; remember('refresh', S.interval); syncStream(STREAM); if (!S.paused) tick(); });
  // A hidden tab closes its stream, so nobody's background tab keeps the IBM i's fast lane running.
  document.addEventListener('visibilitychange', () => { syncStream(STREAM); if (document.visibilityState === 'visible' && !S.paused) tick(); });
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
  pause.addEventListener('click', () => { S.paused = !S.paused; setPause(); syncStream(STREAM); if (S.paused) { clearTimeout(S.timer); render(); } else tick(); });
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
