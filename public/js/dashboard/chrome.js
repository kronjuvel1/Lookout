// The frame around every page: sidebar navigation with counts, the account box, the data-source pill.
import { $, $$, clock, esc, icon, span } from '../util.js';
import { patch } from './patch.js';
import { tick } from '../app.js';
import { ENV_NAMES, envOf, groupBlocked, systemHealth } from './shared.js';
import { NAV, NAV_ICON, S, navKey, store } from './state.js';

export function renderAccount() {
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

const DEMO_ONLY = new Set(['history', 'ha', 'backup']);

export function renderNav(d) {
  // One badge per thing to triage, never the same events twice: Alerts carries what is firing here; Systems
  // counts only the other partitions that need a look. Blocker counts live on the Overview, not in the rail.
  const here = S.provider?.activeSystem ?? d?.system.name;
  const others = S.fleet.filter((x) => x.id !== here && x.name !== here && systemHealth(x).state !== 'ok');
  const counts = d ? {
    alerts: [groupBlocked(d.alerts.firing).length, d.alerts.firing.some((a) => a.severity === 'critical') ? 'critical' : 'warning', 'firing'],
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
      // A live server does not collect these yet, so the menu says so before the page does.
      const tag = $(':scope > .nav-tag', a), demoOnly = DEMO_ONLY.has(k) && d?.source === 'live';
      if (demoOnly && !tag) a.append(Object.assign(document.createElement('span'), { className: 'nav-tag', textContent: 'Demo only' }));
      else if (!demoOnly) tag?.remove();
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

// The menu says how this screen updates. "Live" (a Lookout server only) opens the live stream: the
// page fetches each collection as soon as the server has it, and the light figures (CPU, jobs, ASP)
// arrive about every second in between. The timed choices ask the server on a timer instead; on a
// live IBM i the server reads the system every COLLECT_INTERVAL_MS, so faster choices than that would
// mostly show the same reading again and are hidden. The browser demo simulates a new reading on
// every refresh, so it keeps every timed choice, but has no live stream.
function syncRefreshChoices(d) {
  const sel = $('#interval');
  const floor = d.source === 'live' ? d.integrations?.intervalMs || 15000 : 0;
  const canStream = S.provider?.kind === 'live' && d.integrations?.live !== undefined;
  const key = `${floor}|${canStream}`;
  if (sel.dataset.floor === key) return;
  sel.dataset.floor = key;
  sel.querySelector('option[data-server]')?.remove();
  if (floor && ![...sel.options].some((o) => +o.value === floor)) {
    const o = new Option(`Every ${span(floor)}`, String(floor));
    o.dataset.server = '1';
    sel.add(o, [...sel.options].find((x) => +x.value > floor) || null);
  }
  for (const o of sel.options) o.hidden = o.disabled = +o.value === 0 ? !canStream : +o.value < floor;
  const ok = (v) => (v === 0 ? canStream : v >= floor);
  if (!ok(S.interval)) {
    S.interval = canStream ? 0 : Math.max(floor, 5000);
    clearTimeout(S.timer); if (!S.paused) S.timer = setTimeout(tick, S.interval || 5000);
  }
  sel.value = String(S.interval);
  sel.title = canStream ? 'How this screen updates. Live: each collection as soon as the server has it, and CPU, jobs and ASP about every second.'
    : floor ? `How often this screen updates. The Lookout server reads the IBM i every ${span(floor)}.` : 'How often this screen updates. Demo data is simulated on every update.';
}

/** The header's words for how the figures on screen are kept up to date. */
function sourceText(d) {
  const every = span(d.integrations?.intervalMs || 15000);
  const lane = S.lane || d.integrations?.live;
  if (S.interval !== 0) return `The Lookout server reads the IBM i every ${every}. This screen asks it for the latest reading every ${span(S.interval)}.`;
  if (!S.streamUp) return `The Lookout server reads the IBM i every ${every}. Connecting to its live stream; until then this screen asks every 5 s.`;
  if (!lane?.enabled) return `The Lookout server reads the IBM i every ${every} and sends each reading here as soon as it has it. Faster live readings are turned off (LIVE_INTERVAL_MS=0).`;
  return `The Lookout server reads everything every ${every} and sends it here as soon as it has it. While this page is open it also reads CPU, jobs and the system ASP about every ${span(lane.everyMs || lane.intervalMs)}${lane.slowed ? ' (slowed down to keep its load low)' : ''}. Alerts, history and Prometheus use the full readings.`;
}

// Tell a screen reader when updates stop or start again. A lost connection is announced by the banner.
let lastState = '';
function announce(state) {
  if (state === lastState) return;
  if (lastState) $('#live-status').textContent = state === 'paused' ? 'Updates paused' : state === 'down' ? '' : lastState === 'paused' ? 'Updates resumed' : 'Connected again';
  lastState = state;
}

export function renderChrome(d) {
  renderNav(d);
  syncRefreshChoices(d);
  $('#brand-sys').textContent = `${d.system.name}, ${d.system.release}`;
  const [dot, label, text] = S.error || d.stale ? ['down', 'Offline', `Connection lost. Showing data from ${clock(d.timestamp)}.`]
    : d.source === 'live' ? ['live', 'Live', sourceText(d)]
      : d.integrations?.simulated ? ['demo', 'Demo', d.scenarioNote || 'Simulated in your browser. Run Lookout for i with your IBM i details for live data.']
        : ['demo', 'Demo', 'The Lookout for i server has no IBM i details yet. Add them to .env to see live data.'];
  const pill = $('#source-pill');
  pill.className = `source-pill ${dot}`;
  patch(pill, `<span class="dot ${dot}"></span>${esc(label)}`);
  pill.setAttribute('aria-label', `Data source: ${label}. Show details`);
  pill.title = text;
  patch($('#source-pop'), `<p class="pop-title"><span class="dot ${dot}"></span>${esc(label === 'Demo' ? 'Demo data' : label)}</p><p>${esc(text)}</p>`);
  // d.timestamp is when the reading was taken, which on a live system is the IBM i read, not the screen refresh.
  // The time changes on every refresh, so it is not announced; what is said aloud is a change of state.
  $('#updated').setAttribute('aria-live', 'off');
  announce(S.paused ? 'paused' : S.error || d.stale ? 'down' : 'up');
  $('#updated').textContent = S.paused ? `Paused at ${clock(d.timestamp)}` : d.source === 'live' ? `Read at ${clock(d.liveAt || d.timestamp)}` : `Updated ${clock(d.liveAt || d.timestamp)}`;
  $('#demo-tag').hidden = dot !== 'demo';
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
  const firing = groupBlocked(d.alerts.firing).length;
  document.title = firing ? `(${firing}) ${d.system.name} – Lookout for i` : `${d.system.name} – Lookout for i`;
}

export function labelStacks() {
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
