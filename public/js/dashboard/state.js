// Dashboard state: what is on screen, what this browser remembers, and the page map.

export const store = (() => { try { return window.localStorage; } catch { return null; } })();
export const remember = (k, v) => { try { store?.setItem(`lookout:${k}`, JSON.stringify(v)); } catch {} };
export const recall = (k, d) => { try { const v = store?.getItem(`lookout:${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } };

export const S = {
  view: 'overview', mounted: null, data: null, provider: null, error: null,
  paused: false, interval: recall('interval', 5000), timer: null,
  range: recall('range', '6h'), hoverSync: recall('hover-sync', 'one'), history: null, historyKey: '', historyAt: 0,
  alertTab: 'firing', openAlerts: new Set(),
  incStore: null, incidents: [], incById: new Map(), openIncidents: new Set(), incFilter: { status: 'all', sev: 'all', q: '', when: 'all', sort: 'recent' },
  fleet: [], envFilter: 'all',
  sort: recall('sort', { key: 'cpuPct', dir: -1 }), q: '', jobSbs: '', type: recall('type', 'all'),
  charts: {}, ringsShown: false,
  sidebar: recall('sidebar', 'expanded'), ovHistory: null, ovHistoryAt: 0,
  report: { period: recall('report.period', '7d'), interval: recall('report.interval', 60), format: recall('report.format', 'xlsx'), tz: recall('report.tz', Intl.DateTimeFormat().resolvedOptions().timeZone), fromDate: recall('report.from', ''), toDate: recall('report.to', '') },
  summary: { type: recall('summary.type', 'weekly'), env: recall('summary.env', 'all'), data: null, at: 0, key: '', loading: false, error: null },
  schedules: null,
};

/** Sidebar groups: [group name, [[page, label], ...]]. @type {[string, [string, string][]][]} */
export const NAV = [
  ['Monitor', [['systems', 'Systems'], ['overview', 'Overview'], ['alerts', 'Alerts'], ['incidents', 'Incidents'], ['trends', 'Trends'], ['summary', 'Reports']]],
  ['IBM i', [['jobs', 'Active jobs'], ['messages', 'Operator messages'], ['work', 'Subsystems and queues'], ['capacity', 'Storage and capacity']]],
  ['Infrastructure', [['history', 'System history'], ['ha', 'HA / MIMIX'], ['backup', 'Backups']]],
  ['Admin', [['users', 'Users'], ['audit', 'Audit log'], ['health', 'Collector health']]],
];
// Pages that share one sidebar entry and switch with tabs. Every view keeps its own address, so old links
// (#reports, #storage, #scheduled) still open the right tab.
export const TAB_GROUPS = [
  { nav: 'summary', title: 'Reports', tabs: [['summary', 'Summary'], ['scheduled', 'Scheduled'], ['reports', 'Export data']] },
  { nav: 'capacity', title: 'Storage and capacity', tabs: [['capacity', 'Capacity forecast'], ['storage', 'Disks and ASP']] },
];
export const tabGroup = (view) => TAB_GROUPS.find((g) => g.tabs.some(([k]) => k === view));
export const navKey = (view) => tabGroup(view)?.nav ?? view;
export const NAV_ICON = { systems: 'systems', overview: 'overview', alerts: 'alerts', incidents: 'incidents', trends: 'trends', capacity: 'capacity', history: 'history', ha: 'ha', backup: 'backup', audit: 'audit', users: 'users', jobs: 'jobs', messages: 'messages', storage: 'storage', work: 'work', summary: 'report', scheduled: 'calendar', reports: 'download', health: 'health' };

export const ALERT_TITLES = {
  IBMiDown: 'IBM i unreachable', LookoutNotScraped: 'Lookout for i not scraped', IBMiInquiryWaiting: 'Inquiry message waiting',
  IBMiJobInMSGW: 'Job stopped on a message', IBMiHighCPU: 'High CPU', IBMiASPWarning: 'System ASP over threshold',
  IBMiASPCritical: 'System ASP critically full', IBMiASPFillingFast: 'System ASP filling fast', IBMiDiskUnitFull: 'Disk unit filling up',
  IBMiDiskUnitBusy: 'Disk unit busy', IBMiJobQueueHeld: 'Job queue held', IBMiSubsystemDown: 'Subsystem down',
  LookoutErrorBudgetFastBurn: 'Error budget burning fast', LookoutErrorBudgetSlowBurn: 'Error budget burning', LookoutSlowCollections: 'Slow collections',
};
export const alertTitle = (a) => ALERT_TITLES[a.name] || a.name;
// The view where an alert is investigated, opened at the right filter.
export const jobName = (id) => String(id || '').split('/').pop();
export function alertTarget(a) {
  const n = a.name || '';
  if (n === 'IBMiInquiryWaiting') return { href: '#messages', label: 'Open QSYSOPR' };
  if (n === 'IBMiJobInMSGW') return { href: `#jobs?q=${encodeURIComponent(jobName(a.labels?.job))}`, label: 'Open job' };
  if (n === 'IBMiHighCPU') return { href: '#jobs?type=all', label: 'Jobs by CPU' };
  if (n.startsWith('IBMiASP')) return { href: '#capacity', label: 'Capacity' };
  if (n.startsWith('IBMiDiskUnit')) return { href: '#storage', label: 'Disk units' };
  if (n === 'IBMiJobQueueHeld' || n === 'IBMiSubsystemDown') return { href: '#work', label: n === 'IBMiJobQueueHeld' ? 'Job queues' : 'Subsystems' };
  return { href: '#health', label: 'Collector health' };
}
export const JOB_TYPES = { BCH: 'Batch', BCI: 'Batch immediate', INT: 'Interactive', PJ: 'Prestart', ASJ: 'Autostart', SBS: 'Subsystem monitor', SYS: 'System', RDR: 'Spool reader', WTR: 'Spool writer', PDJ: 'Print driver' };
export const TYPE_FILTERS = [['all', 'All'], ['BCH', 'Batch'], ['INT', 'Interactive'], ['PJ', 'Prestart'], ['SYS', 'System'], ['MSGW', 'In MSGW'], ['LCKW', 'In LCKW']];
export const JOB_STATUS_FILTERS = new Set(['MSGW', 'LCKW']);
export const LONG_RUNNING_MS = 2 * 60 * 60 * 1000; // a batch job active over two hours is worth a look
export const RANGE_LABEL = { '1h': '1 hour', '6h': '6 hours', '24h': '24 hours' };
