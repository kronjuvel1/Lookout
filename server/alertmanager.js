// Optional Alertmanager client: when ALERTMANAGER_URL is set, the dashboard shows Alertmanager's
// firing alerts instead of Lookout for i's own rule results.
import { withTimeout } from './collector.js';

const HIDDEN = new Set(['Watchdog', 'LookoutTestEmail']);

// Prometheus renames an IBM i "job" label to "exported_job", because "job" is its own scrape job
// ("lookout"). Give the dashboard the IBM i job back under its own name.
function labelsOf(l) {
  const out = Object.fromEntries(Object.entries(l).filter(([k]) => !['alertname', 'severity', 'exported_job'].includes(k)));
  if (l.exported_job) out.job = l.exported_job;
  else if (l.job === 'lookout') delete out.job;
  return out;
}

/** @param {{ url: string | null, log: import('./log.js').Logger, fetchImpl?: (url: string) => Promise<any> }} o */
export function createAlertmanager({ url, log, fetchImpl = fetch }) {
  let state = { configured: Boolean(url), ok: null, error: null, alerts: [] };

  async function poll() {
    if (!url) return;
    try {
      const res = await withTimeout(fetchImpl(`${url}/api/v2/alerts?active=true&silenced=false&inhibited=false`), 5000, 'Alertmanager');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = await res.json();
      state = {
        ...state, ok: true, error: null,
        // The heartbeat (always firing) and the test email are not problems, so they are not shown.
        alerts: list.filter((a) => !HIDDEN.has(a.labels.alertname)).map((a) => ({
          key: a.fingerprint, name: a.labels.alertname, severity: a.labels.severity || 'warning', state: 'firing',
          labels: labelsOf(a.labels),
          summary: a.annotations?.summary || a.annotations?.description || '', since: Date.parse(a.startsAt), startsAt: Date.parse(a.startsAt),
        })),
      };
    } catch (e) {
      state = { ...state, ok: false, error: e.message };
      log.warn('alertmanager poll failed', { error: e.message });
    }
  }

  return { poll, state: () => state };
}
