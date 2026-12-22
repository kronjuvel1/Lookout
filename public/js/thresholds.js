// Alert limits, in one place. The dashboard, the alert rules (rules.js), the reports and the landing
// page all read them from here.
//
// Prometheus and Grafana can't import JavaScript, so ops/prometheus/rules/lookout.rules.yml and
// ops/grafana/dashboards/lookout-ibmi.json carry their own copies of these numbers. The test
// test/thresholds.test.js fails if a copy disagrees with this file, so change a limit here first,
// then in those two files (and their copies under deploy/helm/lookout/files/).

/** [warning, critical] percent for each gauge. The CPU alert fires at the critical value. */
export const THRESHOLDS = Object.freeze({
  cpu: Object.freeze([70, 85]),
  asp: Object.freeze([80, 90]),
  disk: Object.freeze([85, 92]),
});

/** The values each alert rule compares against. */
export const ALERT_LIMITS = Object.freeze({
  cpuPct: THRESHOLDS.cpu[1], // IBMiHighCPU
  aspWarnPct: THRESHOLDS.asp[0], // IBMiASPWarning
  aspCriticalPct: THRESHOLDS.asp[1], // IBMiASPCritical
  diskFullPct: THRESHOLDS.disk[0], // IBMiDiskUnitFull
  diskBusyPct: 60, // IBMiDiskUnitBusy
  aspForecastPct: 95, // IBMiASPFillingFast (Prometheus only) and the last capacity forecast line
  messageSeverity: 90, // IBMiSevereMessage: QSYSOPR messages this severe or worse (90 system alert, 99 system integrity)
});

/** The lines drawn on capacity forecasts: warning, critical and the "filling fast" limit. */
export const ASP_FORECAST_LINES = Object.freeze([THRESHOLDS.asp[0], THRESHOLDS.asp[1], ALERT_LIMITS.aspForecastPct]);
