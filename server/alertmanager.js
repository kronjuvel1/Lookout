// Optional Alertmanager client: when ALERTMANAGER_URL is set, the dashboard shows Alertmanager's
// firing alerts instead of Lookout for i's own rule results.
import { withTimeout } from './collector.js';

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
        alerts: list.map((a) => ({
          key: a.fingerprint, name: a.labels.alertname, severity: a.labels.severity || 'warning', state: 'firing',
          labels: Object.fromEntries(Object.entries(a.labels).filter(([k]) => !['alertname', 'severity'].includes(k))),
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
