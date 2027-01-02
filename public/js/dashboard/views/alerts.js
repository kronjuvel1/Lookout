// Alerts and Incidents.
import { $, icon } from '../../util.js';
import { patch } from '../patch.js';
import { render } from '../../app.js';
import { renderIncidentList } from '../incident-ui.js';
import { renderNotifyCard, wireNotifyCard } from '../notify-ui.js';
import { alertRow, empty, groupBlocked, segmented } from '../shared.js';
import { S } from '../state.js';

export const views = {
  alerts: {
    title: () => 'Alerts',
    subtitle: (d) => (d.alerts.source === 'alertmanager' ? 'Firing alerts come from Alertmanager, pending ones from Lookout for i’s built-in rules. Resolved alerts come from the alert history Lookout for i keeps.' : 'Lookout for i checks these rules on every collection. The same rules ship for Prometheus in ops/prometheus.'),
    mount(el) {
      el.innerHTML = `<section class="card notify-card" id="al-notify" hidden></section><div class="bar-row"><div id="al-tabs"></div><span class="bar-gap"></span><a class="bar-link" href="#incidents">Acknowledge, assign or resolve in Incidents${icon('chevron', 14)}</a></div><section class="card"><div id="al-list"></div></section>`;
      wireNotifyCard(el, () => renderNotifyCard($('#al-notify'), S.data?.integrations?.notify));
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
      renderNotifyCard($('#al-notify'), d.integrations?.notify);
      const a = { ...d.alerts, firing: groupBlocked(d.alerts.firing) };
      // A link to an alert that is folded into another opens the one it is folded into.
      for (const x of a.firing) for (const f of x._also || []) if (S.openAlerts.delete(f.key)) S.openAlerts.add(x.key);
      patch($('#al-tabs'), segmented('al-seg', [['firing', `Firing ${a.firing.length}`], ['pending', `Pending ${a.pending.length}`], ['resolved', `Resolved ${a.resolved.length}`]], S.alertTab, 'Alert state'));
      const list = a[S.alertTab];
      const none = { firing: ['ok', 'Nothing is firing', 'Every rule is within its limits.'], pending: ['ok', 'Nothing pending', 'No condition is waiting out its duration.'], resolved: ['info', 'No resolved alerts', 'Alerts that fired and recovered in the last 24 hours appear here.'] }[S.alertTab];
      patch($('#al-list'), list.length ? `<ul class="alert-list">${list.map((x) => alertRow(x)).join('')}</ul>` : empty(...none));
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
      patch($('#inc-status'), segmented('inc-status-seg', [['all', `All ${c.all}`], ['open', `Open ${c.open}`], ['acknowledged', `Ack ${c.acknowledged}`], ['resolved', `Resolved ${c.resolved}`]], S.incFilter.status, 'Incident status'));
      patch($('#inc-when'), segmented('inc-when-seg', [['all', 'Any time'], ['24h', '24 h'], ['7d', '7 days']], S.incFilter.when, 'Started'));
      patch($('#inc-sev'), segmented('inc-sev-seg', [['all', 'All severities'], ['critical', 'Critical'], ['warning', 'Warning'], ['informational', 'Info']], S.incFilter.sev, 'Severity'));
      renderIncidentList();
    },
  },
};
