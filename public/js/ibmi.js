// IBM i vocabulary shared by the alert rules, the dashboard and the inspector, so a job is named
// and described the same way everywhere. No DOM: the server loads it too.

/** A job's qualified name, as IBM i writes it: number/user/name. */
export const jobId = (j) => `${j.number}/${j.user}/${j.name}`;

/** What each ACTIVE_JOB_INFO job type means. */
export const JOB_TYPES = { BCH: 'Batch', BCI: 'Batch immediate', INT: 'Interactive', PJ: 'Prestart', ASJ: 'Autostart', SBS: 'Subsystem monitor', SYS: 'System', RDR: 'Spool reader', WTR: 'Spool writer', PDJ: 'Print driver' };
