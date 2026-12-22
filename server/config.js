// Settings, read once from the environment. Every variable is described in .env.example and the README.
const on = (v) => v === '1' || v === 'true';
const trimSlash = (v) => v?.replace(/\/$/, '') || null;

/**
 * The ODBC connection string: IBMI_CONNECTION_STRING as given, or one built from IBMI_HOST,
 * IBMI_USER and IBMI_PASSWORD. Null when neither is set. Also used by scripts/check-ibmi.js.
 * @param {Record<string, string | undefined>} env
 */
export function connectionStringFrom(env) {
  return env.IBMI_CONNECTION_STRING || (env.IBMI_HOST
    ? [
        'DRIVER=IBM i Access ODBC Driver', `SYSTEM=${env.IBMI_HOST}`,
        `UID=${env.IBMI_USER || ''}`, `PWD=${env.IBMI_PASSWORD || ''}`,
        'NAM=1', 'CCSID=1208', 'TRANSLATE=1',
      ].join(';')
    : null);
}

/**
 * Read Lookout for i's settings from an environment object.
 * @param {Record<string, string | undefined>} env usually process.env
 */
export function readConfig(env) {
  const connectionString = connectionStringFrom(env);
  return {
    port: Number(env.PORT || 8080),
    // What this IBM i is (PROD, TEST, DEV, DR...), shown beside its name and added to its metrics as
    // an "environment" label. Unset, nothing claims one.
    environment: (env.LOOKOUT_ENVIRONMENT || '').trim().toUpperCase().slice(0, 16) || null,
    host: env.BIND || '127.0.0.1',
    intervalMs: Number(env.COLLECT_INTERVAL_MS || 15000),
    queryTimeoutMs: Number(env.QUERY_TIMEOUT_MS || 10000),
    // Live readings (server/live.js): CPU, jobs and the system ASP, read this often (ms, at least 1000)
    // while a dashboard is open, on a connection of their own. 0 turns them off.
    liveIntervalMs: env.LIVE_INTERVAL_MS === undefined || env.LIVE_INTERVAL_MS === '' ? 2000 : Math.max(0, Number(env.LIVE_INTERVAL_MS) || 0),
    connectionString,
    ibmiHost: env.IBMI_HOST || null,
    live: Boolean(connectionString) && env.DEMO !== '1',
    alertmanagerUrl: trimSlash(env.ALERTMANAGER_URL),
    grafanaUrl: env.GRAFANA_URL || null,
    // Reports read weeks of history from Prometheus when it is set; otherwise the last 24 hours in memory.
    prometheusUrl: trimSlash(env.PROMETHEUS_URL),
    trustProxy: on(env.TRUST_PROXY),
    cookieSecure: on(env.COOKIE_SECURE),
    // Behind an ingress, refuse /metrics on requests that came through the proxy, so
    // Prometheus can scrape inside the cluster while the internet cannot.
    metricsDenyProxied: on(env.METRICS_DENY_PROXIED),
    users: env.LOOKOUT_USERS || '',
    admins: (env.LOOKOUT_ADMINS || '').split(',').map((x) => x.trim()).filter(Boolean),
    sessionSecret: env.SESSION_SECRET || '',
    sessionHours: Number(env.SESSION_HOURS || 12),
    authRequired: on(env.AUTH_REQUIRED),
    incidentsFile: env.LOOKOUT_INCIDENTS_FILE || null,
    auditFile: env.LOOKOUT_AUDIT_FILE || null,
    schedulesFile: env.LOOKOUT_SCHEDULES_FILE || null,
    // The last 24 hours of readings, so trends survive a restart. Unset keeps them in memory only.
    historyFile: env.LOOKOUT_HISTORY_FILE || null,
    reportDir: env.LOOKOUT_REPORT_DIR || null,
  };
}
