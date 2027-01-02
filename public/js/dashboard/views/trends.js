// Trends and Capacity planning.
import { $, $$, THRESHOLDS, aspForecast, esc, gb, glyph, hm, level, n0, pct, span } from '../../util.js';
import { patch } from '../patch.js';
import { ALERT_LIMITS, ASP_FORECAST_LINES } from '../../thresholds.js';
import { lineChart, setHoverSync } from '../../charts.js';
import { loadHistory, render } from '../../app.js';
import { SEV_GLYPH } from '../incident-ui.js';
import { empty, meter, resourceOf, segmented } from '../shared.js';
import { RANGE_LABEL, S, TREND_RANGE_LABEL, remember } from '../state.js';

const LONG = (r) => !RANGE_LABEL[r];
const day = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
const dayHm = (t) => new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// When a reading was: the time of day for a short range, the date and time for days.
const when = (t) => (LONG(S.range) ? dayHm(t) : hm(t));

// Say why the charts have holes: the Lookout server was not running, or it ran and could not read
// the IBM i. Only the server can tell these apart; the browser being open makes no difference.
function gapNote(gaps) {
  const el = $('#tr-gaps');
  el.hidden = !gaps.length;
  if (!gaps.length) return;
  const at = (g) => `${when(g.from)} to ${when(g.to)}`;
  const line = (g) => (g.why === 'none'
    ? `No readings from ${at(g)} (${span(g.to - g.from)}): Prometheus has nothing for that time. Lookout for i was not running or could not read the IBM i.`
    : g.why === 'off'
    ? `No readings from ${at(g)} (${span(g.to - g.from)}): the Lookout for i server was not running, so nothing was collected.`
    : `No readings from ${at(g)} (${span(g.to - g.from)}): the server was running but could not read the IBM i (${n0(g.failed)} failed reads). Check that it can reach the IBM i on its own network. Collector health shows the error.`);
  const shown = gaps.slice(-3).reverse();
  patch(el, `${glyph('warning', 16)}<div>${shown.map((g) => `<p>${esc(line(g))}</p>`).join('')}${gaps.length > shown.length ? `<p class="muted">${gaps.length - shown.length} earlier gap${gaps.length - shown.length === 1 ? '' : 's'} in this range.</p>` : ''}</div>`);
}

export const views = {
  trends: {
    title: () => 'Trends',
    subtitle: (d) => (d?.integrations?.simulated ? 'Simulated history: the last 24 hours as Lookout for i keeps it, and 7 to 30 days as Prometheus would.'
      : d?.integrations?.reports?.source === 'prometheus' ? 'Up to 24 hours from Lookout for i itself. 7, 14 and 30 days come from Prometheus, which keeps 30 days.'
        : 'Lookout for i keeps the last 24 hours. Longer ranges need Prometheus (PROMETHEUS_URL).'),
    mount(el) {
      if (!TREND_RANGE_LABEL[S.range]) S.range = '6h';
      el.innerHTML = `<div class="bar-row">${segmented('tr-range', Object.entries(TREND_RANGE_LABEL), S.range, 'Time range')}<span class="bar-gap"></span><span class="bar-label" id="tr-hover-l">Hover</span>${segmented('tr-hover', [['one', 'One chart'], ['all', 'All charts']], S.hoverSync, 'Hover shows the time on')}</div>
        <p class="card-note" id="tr-source" hidden></p>
        <div class="trend-gaps" id="tr-gaps" hidden></div>
        <div class="grid">
          <section class="card s6"><div class="card-head"><h2>CPU</h2><p id="tr-cpu-note"></p></div><div class="chart short" id="tr-cpu"></div><div class="legend"><span><i style="background:var(--chart-1)"></i>Average</span><span><i style="background:var(--chart-1);opacity:.35"></i>Peak</span></div></section>
          <section class="card s6"><div class="card-head"><h2>System ASP</h2><p id="tr-asp-note"></p></div><div class="chart short" id="tr-asp"></div><p class="note" id="tr-forecast"></p></section>
          <section class="card s6"><div class="card-head"><h2>Active jobs</h2><p id="tr-jobs-note"></p></div><div class="chart short" id="tr-jobs"></div></section>
          <section class="card s6"><div class="card-head"><h2>Work waiting on people</h2><p id="tr-wait-note"></p></div><div class="chart short" id="tr-wait"></div><div class="legend"><span><i style="background:var(--orange)"></i>Jobs in MSGW</span><span><i style="background:var(--red)"></i>Messages waiting for a reply</span></div></section>
          <section class="card s12"><div class="card-head"><h2>Alerts in this range</h2><p id="tr-ev-n"></p></div><p class="card-note">Marked as dots along the top of the CPU chart, so you can see what else was happening when they started.</p><ul class="list ev-list" id="tr-ev"></ul></section>
        </div>`;
      const tf = (t) => (S.range === '1h' ? hm(t) : LONG(S.range) ? day(t) : new Date(t).toLocaleTimeString([], { hour: 'numeric' }));
      const base = { series: [], xFmt: tf, tipTime: when, nowLabel: true };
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
      sourceNote(h);
      if (!h?.points?.length) { clearCharts(h); return; }
      const P = h.points;
      const to = Date.now(), from = to - h.range;
      // A reading with no value (a refused query, or the first interval after a reconnect) is left
      // out, so the line breaks there instead of dropping to 0.
      const pick = (k) => P.filter((p) => p[k] != null).map((p) => ({ t: p.t, v: p[k] }));
      // Alerts that started in the range, from the incident log, as annotations on the CPU chart and as a list.
      const evs = (S.incidents || []).filter((i) => i.kind !== 'message' && (i.startedFiring || i.firstSeen) >= from && (i.startedFiring || i.firstSeen) <= to)
        .sort((a, b) => (b.startedFiring || b.firstSeen) - (a.startedFiring || a.firstSeen));
      const sevColor = (sv) => (sv === 'critical' ? 'var(--red)' : sv === 'warning' ? 'var(--orange)' : 'var(--label-3)');
      S.charts.cpu.update({ from, to, marks: evs.map((i) => ({ t: i.startedFiring || i.firstSeen, color: sevColor(i.severity) })), series: [{ name: 'Average', color: 'var(--chart-1)', values: pick('cpu'), fill: true }, { name: 'Peak', color: 'var(--chart-1)', values: pick('cpuMax'), faint: true, width: 1.5 }] });
      $('#tr-ev-n').textContent = evs.length ? `${evs.length} in the last ${TREND_RANGE_LABEL[S.range]}` : '';
      patch($('#tr-ev'), evs.length ? evs.map((i) => `<li><time>${esc(when(i.startedFiring || i.firstSeen))}</time>${glyph(i.status === 'resolved' ? 'resolved' : SEV_GLYPH[i.severity] || 'warning', 16)}<div class="grow"><p class="title">${esc(i.title)}${resourceOf(i.labels) ? `<span class="res mono">${esc(resourceOf(i.labels))}</span>` : ''}</p><p class="sub">${esc(i.summary)}</p></div><span class="ev-state">${i.status === 'resolved' ? `Resolved after ${esc(span((i.resolution?.at || i.endsAt) - (i.startedFiring || i.firstSeen)))}` : i.status === 'acknowledged' ? 'Acknowledged' : 'Still firing'}</span></li>`).join('')
        : `<li class="ev-empty">${empty('ok', 'No alerts started in this range', 'Choose a longer range to look further back.')}</li>`);
      gapNote(h.gaps || []);
      const withCpu = P.filter((p) => p.cpuMax != null);
      const peak = withCpu.reduce((a, p) => (p.cpuMax > a.cpuMax ? p : a), withCpu[0]);
      $('#tr-cpu-note').textContent = peak ? `Peak ${pct(peak.cpuMax)} at ${when(peak.t)}` : 'No CPU readings in this range';

      const asp = pick('asp');
      if (!asp.length) return;
      const lo = Math.max(0, Math.floor(Math.min(...asp.map((p) => p.v)) - 0.5)), hi = Math.min(100, Math.ceil(Math.max(...asp.map((p) => p.v)) + 0.5));
      S.charts.asp.update({ from, to, yMin: lo, yMax: hi, series: [{ name: 'Used', color: 'var(--chart-1)', values: asp, fill: true }],
        thresholds: /** @type {[number, string][]} */ ([[THRESHOLDS.asp[0], 'var(--orange)'], [THRESHOLDS.asp[1], 'var(--red)']]).filter(([v]) => v >= lo && v <= hi).map(([v, color]) => ({ v, color, label: `${v}%` })) });
      $('#tr-asp-note').textContent = `Now ${pct(asp.at(-1).v)}`;
      $('#tr-forecast').textContent = forecast(asp);

      const jobs = pick('active');
      S.charts.jobs.update({ from, to, series: [{ name: 'Active jobs', color: 'var(--chart-1)', values: jobs, fill: true }] });
      $('#tr-jobs-note').textContent = jobs.length ? `Between ${n0(Math.min(...jobs.map((p) => p.v)))} and ${n0(Math.max(...jobs.map((p) => p.v)))}` : '';
      const mw = pick('msgw'), rp = pick('replies');
      S.charts.wait.update({ from, to, yMax: Math.max(3, ...mw.map((p) => p.v), ...rp.map((p) => p.v)), series: [{ name: 'MSGW', color: 'var(--orange)', values: mw, width: 4 }, { name: 'Replies', color: 'var(--red)', values: rp, width: 1.75 }] });
      // The latest reading of each, or "no data" when it could not be read (never a made-up 0).
      const last = (k) => P.at(-1)[k];
      const now = (v, what) => (v == null ? `no data for ${what}` : `${v} ${what === 'MSGW' ? 'in MSGW' : 'waiting'}`);
      $('#tr-wait-note').textContent = last('msgw') == null && last('replies') == null ? 'No data now' : `Now ${now(last('msgw'), 'MSGW')}, ${now(last('replies'), 'replies')}`;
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
};


// Where a range's readings come from, and how much of it there is.
function sourceNote(h) {
  const el = $('#tr-source');
  if (!el) return;
  let text = '';
  if (S.historyError) text = `The history could not be loaded: ${S.historyError.replace(/\.$/, '')}. ${h ? 'These are the last readings that were. ' : ''}Lookout for i tries again on the next update.`;
  else if (h?.unavailable) text = h.unavailable;
  else if (h && LONG(S.range)) {
    const step = span(h.step);
    text = h.source === 'demo' ? `Simulated, as Prometheus would return it. Each point is the average over ${step}; Peak is the highest reading in it.`
      : `From Prometheus. Each point is the average over ${step}; Peak is the highest reading in it.`;
    if (!h.points.length) text += ' Prometheus has no readings in this range.';
    else if (h.oldest - (Date.now() - h.range) > 2 * h.step) text += ` Prometheus has readings from ${dayHm(h.oldest)} on, ${span(Date.now() - h.oldest)} of the ${TREND_RANGE_LABEL[S.range]} asked for.`;
  }
  el.textContent = text;
  el.hidden = !text;
}

// No points: draw empty charts and clear the notes, rather than leave the last range on screen.
function clearCharts(h) {
  const to = Date.now(), from = to - (h?.range || 0);
  for (const k of ['cpu', 'asp', 'jobs', 'wait']) S.charts[k]?.update({ from, to, series: [], marks: [] });
  for (const id of ['tr-cpu-note', 'tr-asp-note', 'tr-jobs-note', 'tr-wait-note', 'tr-forecast', 'tr-ev-n']) { const el = $(`#${id}`); if (el) el.textContent = ''; }
  gapNote(h?.gaps || []);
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
    patch($('#cap-thresholds'), `<ul class="cap-list">${CAP.map((th) => {
      const r = f?.thresholds[th] || {};
      // Colour only a line that has been crossed; a future one reads as plain data.
      const over = s.aspUsedPct >= th || r.reached;
      const col = !over ? 'var(--label)' : th >= THRESHOLDS.asp[1] ? 'var(--red-text)' : 'var(--orange-text)';
      let txt, when = '';
      if (over) txt = 'already over';
      else if (!r.days || !isFinite(r.days)) txt = 'not at this rate';
      else { txt = r.days < 1 ? `in ${Math.round(r.days * 24)} h` : `~${Math.round(r.days)} days`; when = `<small>${esc(new Date(Date.now() + r.days * 864e5).toLocaleDateString([], { month: 'short', day: 'numeric' }))}</small>`; }
      return `<li><span class="cap-th" style="--c:${col}">${th}%</span><span class="cap-when">${esc(txt)}</span>${when}</li>`;
    }).join('')}</ul>`);
  } else {
    $('#cap-caveat').textContent = 'Gathering history\u2026';
  }
  const units = [...d.disks].sort((a, b) => b.pctUsed - a.pctUsed);
  const over = units.filter((u) => u.pctUsed >= THRESHOLDS.disk[0]).length;
  $('#cap-disk-n').textContent = over ? `${over} over ${THRESHOLDS.disk[0]}%` : `All under ${THRESHOLDS.disk[0]}%`;
  patch($('#cap-disks'), `<div class="scroll"><table class="stack"><thead><tr><th>Unit</th><th>Resource</th><th class="num">Capacity</th><th>Used</th><th class="num">Free</th></tr></thead><tbody>${units.map((u) => { const ul = level(u.pctUsed, THRESHOLDS.disk); return `<tr><td>${esc(u.unit)}</td><td class="mono">${esc(u.resource)}</td><td class="num">${esc(gb(u.capacityGB))}</td><td><div class="bar-cell">${meter(u.pctUsed, ul === 'ok' ? '' : ul)}<span class="num">${esc(pct(u.pctUsed))}</span></div></td><td class="num">${esc(gb(u.capacityGB * (1 - u.pctUsed / 100)))}</td></tr>`; }).join('')}</tbody></table></div>`);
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
