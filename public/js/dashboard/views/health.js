// Collector health: how Lookout for i itself is doing.
import { $, $$, ago, badge, dayTime, esc, glyph, hm, icon, ms, n0, pct2, span } from '../../util.js';
import { patch } from '../patch.js';
import { lineChart } from '../../charts.js';
import { loadHistory, render } from '../../app.js';
import { empty, meter, segmented } from '../shared.js';
import { RANGE_LABEL, S, remember } from '../state.js';

export const views = {
  health: {
    title: () => 'Collector health',
    subtitle: () => 'How well Lookout for i itself is doing its job, measured against its service level objectives.',
    mount(el) {
      el.innerHTML = `<div class="grid">
        <section class="card s6" id="hl-avail"></section><section class="card s6" id="hl-speed"></section>
        <section class="card s12"><div class="card-head"><h2>Collection time</h2>${segmented('hl-range', Object.entries(RANGE_LABEL), RANGE_LABEL[S.range] ? S.range : '24h', 'Time range')}</div><p class="card-note" id="hl-chart-note" hidden></p><div class="chart short" id="hl-chart"></div>
          <div class="legend"><span><i style="background:var(--blue)"></i>Slowest collection in each interval</span><span><i style="background:var(--red)"></i>Failed collection</span></div></section>
        <section class="card s4"><div class="card-head"><h2>Query time</h2><p>Last collection</p></div><div id="hl-q"></div></section>
        <section class="card s4"><div class="card-head"><h2>Service</h2></div><ul class="list kv" id="hl-svc"></ul></section>
        <section class="card s4"><div class="card-head"><h2>Integrations</h2></div><ul class="list" id="hl-int"></ul></section>
        <section class="card s12" id="hl-live-card" hidden><div class="card-head"><h2>Live readings</h2><p>CPU, jobs and the system ASP, read about every second while a dashboard is open</p></div><ul class="list kv" id="hl-live"></ul></section>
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
      patch($('#hl-avail'), sloCard('Availability', h.availability, slo.availabilityTarget, h.availabilityBudget, `of ${n0(h.collections)} collections succeeded`));
      patch($('#hl-speed'), sloCard('Speed', h.latency, slo.latencyTarget, h.latencyBudget, `finished within ${ms(slo.latencyMs)}`));
      const c = S.history?.collector, note = $('#hl-chart-note');
      note.hidden = !S.historyError;
      if (S.historyError) note.textContent = `The history could not be loaded: ${S.historyError.replace(/\.$/, '')}. Lookout for i tries again on the next update.`;
      if (c?.length) {
        S.charts.coll.update({ from: Date.now() - S.history.range, to: Date.now(), series: [{ name: 'Slowest', color: 'var(--blue)', values: c.filter((x) => x.worstMs > 0).map((x) => ({ t: x.t, v: x.worstMs })) }], marks: c.filter((x) => x.fails).map((x) => ({ t: x.t, color: 'var(--red)' })) });
      }
      const q = Object.entries(h.queryMs || {}).sort((a, b) => b[1] - a[1]);
      const qmax = Math.max(1, ...q.map(([, v]) => v));
      const qe = h.queryErrors || {}, qf = h.queryFallbacks || {};
      patch($('#hl-q'), q.length ? `<ul class="list">${q.map(([k, v]) => (qe[k] || qf[k]
        ? `<li>${glyph(qe[k] ? 'warning' : 'info')}<div class="grow"><p class="title mono">${esc(k)}</p><p class="sub">${esc(qe[k] || qf[k])}</p></div><span class="end">${esc(ms(v))}</span></li>`
        : `<li><span class="mono" style="width:92px">${esc(k)}</span><div class="grow">${meter((v / qmax) * 100)}</div><span class="end">${esc(ms(v))}</span></li>`)).join('')}</ul>` : empty('info', 'No timings yet', 'Timings appear after the first collection.'));
      const it = d.integrations || {};
      liveCard(S.lane || it.live);
      patch($('#hl-svc'), [
        ['Version', h.version], ['Mode', d.source === 'live' ? 'Live IBM i' : 'Demo data'],
        ['Started', dayTime(h.startedAt)], ['Uptime', span(Date.now() - h.startedAt)],
        ['Collects every', span(it.intervalMs || S.interval || 5000)],
        ['Last collection', h.lastSuccess ? ago(h.lastSuccess) : 'Not yet'],
        ['Last error', h.lastError ? `${ago(h.lastError.t)}: ${h.lastError.message}` : 'None'],
      ].map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join(''));
      const demo = it.simulated;
      const scrape = it.prometheus?.lastScrape;
      const am = it.alertmanager || {};
      const rows = [
        ['Prometheus', demo ? 'Runs in the Docker Compose stack, not in this demo.' : scrape ? `Last scraped ${ago(scrape)}.` : 'Has not scraped /metrics yet.', demo ? 'pending' : scrape && Date.now() - scrape < 120e3 ? 'ok' : 'warning', demo ? 'Demo' : scrape ? 'Scraping' : 'Waiting'],
        ['Alertmanager', !am.configured ? 'Not configured. Set ALERTMANAGER_URL to show its alerts here.' : am.ok ? 'Connected. Firing alerts come from Alertmanager.' : `Not reachable: ${am.error || 'no answer yet'}.`, !am.configured ? 'pending' : am.ok ? 'ok' : 'critical', !am.configured ? 'Off' : am.ok ? 'Connected' : 'Error'],
        ...(it.notify ? [emailRow(it.notify.email)] : []),
        ['Grafana', it.grafana?.url ? 'Dashboards for 30 days of history.' : 'Set GRAFANA_URL to link the Lookout for i dashboard.', it.grafana?.url ? 'ok' : 'pending', it.grafana?.url ? 'Linked' : 'Off'],
      ];
      patch($('#hl-int'), rows.map(([n, text, st, word]) => `<li><div class="grow"><p class="title">${n === 'Grafana' && it.grafana?.url ? `<a href="${esc(it.grafana.url)}" target="_blank" rel="noopener">${n} ${icon('external', 14)}</a>` : n}</p><p class="sub">${esc(text)}</p></div>${badge(st, word)}</li>`).join(''));
      const eps = [['/metrics', 'Prometheus metrics: IBM i and Lookout for i itself'], ['/healthz', 'Liveness: the process is up'], ['/readyz', 'Readiness: the last collection is recent'], ['/api/snapshot', 'Everything on this dashboard, as JSON'], ['/api/live', 'Live stream for open dashboards (server-sent events)'], ['/api/history?range=24h', 'Bucketed history for charts']];
      patch($('#hl-ep'), demo
        ? `<li><div class="grow"><p class="title">Not available in the demo</p><p class="sub">These endpoints are served by the Lookout for i server. Run it with npm start or Docker Compose.</p></div></li>`
        : eps.map(([p, t]) => `<li><div class="grow"><p class="title mono">${esc(p)}</p><p class="sub">${esc(t)}</p></div><button class="copy" type="button" data-copy="${esc(p.slice(1))}">${icon('copy', 14)}<span>Copy</span></button></li>`).join(''));
    },
  },
};

// The fast lane (server/live.js): whether it runs, how often, and what it costs the IBM i, as measured.
function liveCard(lane) {
  $('#hl-live-card').hidden = !lane;
  if (!lane) return;
  const share = (x) => `${(x * 100).toLocaleString(undefined, { maximumFractionDigits: x < 0.001 ? 3 : 2 })}%`;
  const rows = !lane.enabled ? [['Status', 'Off. Set LIVE_INTERVAL_MS (at least 1000) to turn them on.']] : [
    ['Status', lane.running ? `Running for ${n0(lane.viewers)} open ${lane.viewers === 1 ? 'dashboard' : 'dashboards'}` : 'Paused: no dashboard has the live stream open, so the IBM i is not read for it'],
    ['Every', lane.everyMs ? `${span(lane.everyMs)}${lane.slowed ? `, slowed from ${span(lane.intervalMs)} to keep its load low` : ''}` : span(lane.intervalMs)],
    ['Query time', lane.avgMs != null ? `${ms(lane.avgMs)} on average, last ${ms(lane.lastMs)}` : 'No readings yet'],
    ['Database job busy', lane.busyShare != null ? `${share(lane.busyShare)} of the time (at most 10%)` : 'No readings yet'],
    ['IBM i CPU used', lane.cost ? `${ms(lane.cost.cpuMs)} in the last ${span(lane.cost.overMs)}: ${share(lane.cost.partitionShare)} of the partition, measured on the IBM i` : 'Measured every 30 s while it runs'],
    ['Readings', `${n0(lane.reads)} since the server started${lane.errors ? `, ${n0(lane.errors)} failed` : ''}`],
    ...(lane.lastError ? [['Last error', `${ago(lane.lastError.t)}: ${lane.lastError.message}`]]
      : lane.lastFailure ? [['Last failed reading', `${ago(lane.lastFailure.t)}: ${lane.lastFailure.message}. Readings worked again after it.`]] : []),
  ];
  patch($('#hl-live'), rows.map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(v)}</span></li>`).join(''));
}

// Alert emails (server/notify.js): set up, and loaded by Alertmanager? The Alerts page has the details and the test button.
function emailRow(e) {
  if (e.state === 'off') return ['Email', 'Not set up: nobody is emailed about alerts. See the Alerts page.', 'warning', 'Off'];
  if (e.state === 'incomplete') return ['Email', `Not fully set up: ${e.missing.join(', ')} empty in .env.`, 'warning', 'Incomplete'];
  if (e.loaded === false) return ['Email', 'Set in .env, but Alertmanager has not loaded it. Restart Alertmanager.', 'warning', 'Not loaded'];
  return ['Email', `Alerts go to ${e.to.join(', ')} through ${e.server}.`, e.loaded ? 'ok' : 'pending', e.loaded ? 'On' : 'Unknown'];
}
