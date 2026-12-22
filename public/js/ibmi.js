// IBM i vocabulary shared by the alert rules, the dashboard and the inspector, so a job is named
// and described the same way everywhere. No DOM: the server loads it too.

/** A job's qualified name, as IBM i writes it: number/user/name. */
export const jobId = (j) => `${j.number}/${j.user}/${j.name}`;

/** What each of Lookout for i's queries reads, in words, for "could not read ..." messages. */
export const PART_LABELS = { system: 'the system status', release: 'the release', jobs: 'active jobs', messages: 'operator messages', disks: 'disk units', pools: 'memory pools', subsystems: 'subsystems', jobQueues: 'job queues' };

/**
 * Why a query failed, in a few words, from the error text the server reports. Only an authority
 * error is called one: SQL0666 is a limit set on the IBM i.
 * @param {string} msg
 * @returns {'limit' | 'authority' | 'error'}
 */
export function failureKind(msg) {
  if (/SQL0666/.test(msg || '')) return 'limit';
  if (/SQL0551|SQL0552|CPF2189|CPF9802|not authori[sz]ed/i.test(msg || '')) return 'authority';
  return 'error';
}
export const FAILURE_WORDS = { limit: 'the IBM i refused the query under a query limit or threshold set there (SQL0666)', authority: 'the profile Lookout for i signs on with is not authorized', error: 'the query failed' };

/** What each ACTIVE_JOB_INFO job type means. */
export const JOB_TYPES = { BCH: 'Batch', BCI: 'Batch immediate', INT: 'Interactive', PJ: 'Prestart', ASJ: 'Autostart', SBS: 'Subsystem monitor', SYS: 'System', RDR: 'Spool reader', WTR: 'Spool writer', PDJ: 'Print driver' };
