# Changelog

## Unreleased

### The dashboard holds still while you work
- **Refreshes no longer interrupt.** Each refresh rebuilt the lists, so keyboard focus jumped to the top of the page, selected text was cleared, and closing the detail panel did not return to its row. Pages now change only what is different (`dashboard/patch.js`).
- **The demo never stands in for your system.** If the first request failed (no answer, or a proxy's error page), the dashboard switched to the simulated PROD01 and stayed there. Now it says the server is not answering and tries again. Only a 404, as on static hosting, shows the demo, and phones label it.
- **One problem, one row.** A job waiting on an inquiry set off up to three alerts. The severe-message alert now folds into the inquiry as the job already did, on Alerts as well as Overview, and the counts are of the rows listed. Incidents still logs every alert.
- **Assign, Add note and Resolve open a form on the page**, with names already used in the log. What you typed stays if it could not be saved.
- **A failed history request** is reported in Trends and Collector health, not as a lost connection.
- **Before the first reading** the page says it is waiting, and no longer names a system it has not read.
- **Keyboard and screen readers:** focus follows an opened alert or page, job and disk rows open with a button, "Skip to content" no longer leads to Overview, and the time is no longer read out on every refresh.
- **Demo only:** on a live server the menu marks System history, HA / MIMIX and Backups, which it does not collect yet.

### Alert emails
- **Alerts are emailed** through your company's mail server, set with `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `ALERT_EMAIL_TO`, `SMTP_USER` and `SMTP_PASSWORD` in `.env`. `.env` stays out of git, so an update never overwrites the settings and the password never goes into the repository. Alertmanager sends the emails: `ops/alertmanager/start.sh` fills in its configuration from those settings each time it starts and checks the result. If the settings are invalid, Alertmanager starts without email and its log says why. With the settings empty, nothing changes. The Ansible role has matching variables. See [docs/email-alerts.md](docs/email-alerts.md).
- **Emails a client can read:** the system, what is wrong, since when (in the server's time zone), what to do, and a link to Lookout for i. There is one email for each kind of problem on each system, an update at most every 5 minutes, reminders every 4 hours for critical alerts and every 12 hours for warnings, and a "Resolved" email when it clears. Each Prometheus rule carries its title and "what to do" steps from `rules.js` (`scripts/sync-alert-text.js`, checked by a test).
- **Send test email** on the Alerts page, for administrators. It goes through Alertmanager like a real alert, and reports whether the mail server accepted the message. If it didn't, Lookout for i contacts the mail server itself and shows which step failed (connection, encryption, sign-in, sender or a recipient) and what the server answered. The Alerts page and Collector health say clearly when nobody is emailed.
- **New alert, Alert emails failing** (`LookoutEmailFailing`), for when Alertmanager can't hand emails to the mail server.
- **Optional outside check** for when the server itself stops: `scripts/watch-lookout.sh` runs from cron on another machine and emails through the same mail server, or `HEARTBEAT_URL` sends an always-firing `Watchdog` heartbeat every minute to a service that watches for it. Both are off until set.
- **Fix:** alerts about an IBM i job (inquiry waiting, job in MSGW) named the job "lookout", Prometheus's own scrape job. Prometheus renames the IBM i label to `exported_job`; the rules and the dashboard now use it.

## 2.2.0 (2026-12-22)

### Alert history that keeps itself
- **The server records every alert by itself**: when it started firing and when it ended, from Alertmanager when it is set up (else from Lookout for i's own rules). Before, an alert that ended was only remembered if a dashboard happened to be open and someone then acknowledged, noted or resolved something, so the office system showed "Resolved 0" after QBATCH and QINTER recovered. The history is kept in `LOOKOUT_INCIDENTS_FILE` beside the incident notes (no new setting), survives restarts (alerts still firing keep their start time), and holds up to 2,000 alerts or 400 days.
- The Alerts page's **Resolved** tab shows the last day of it, and **Incidents** shows all of it, with the notes made while each alert fired.

### A summary report that only says what was measured
- **The verdict counts firing alerts.** A report no longer says "System healthy" and "Nothing needs attention" while an alert fires: each firing alert is listed under Needs attention and sets the traffic light.
- **Incidents come from the alert history**: alerts opened, resolved and still open in the period, with time to acknowledge and to resolve, instead of "0 alert episodes".
- **The system's real name** (its host name, such as S784C92X) instead of "IBM i", and no "PROD" tag unless one is set.
- **Backups, HA and PTF levels say "Not measured"**: Lookout for i does not read BRMS, MIMIX or PTF groups yet, and the report showed "Not replicated", "0 of 0" and "0 PTF groups behind" as if it had. On a server the Systems picker is gone: a server watches one IBM i.

### Smaller fixes
- **No more made-up labels.** Prometheus added `partition="PROD01"` and `environment="production"` to every series and alert, whatever the system. Every `ibmi_*` series already names its IBM i (`system`); a new optional `LOOKOUT_ENVIRONMENT` (PROD, TEST, DEV, DR...) adds an `environment` label and shows the tag in the dashboard.
- **Severe operator message** alerts open Operator messages, not Collector health.
- **The audit log reads as words**: "Signed in", "Sign-in refused" with "Wrong user name or password", "Lookout for i started: Version 2.2.0, build ..." instead of `auth.login_failed` and "status 401". Searching still finds the recorded names.
- **The version number changes with releases.** Every release so far said 2.1.0. This one is 2.2.0, the Helm chart's `appVersion` follows it, and a test fails if `package.json`, the chart and the newest version heading here disagree.

### Updates take effect everywhere
- **`scripts/update-office.sh`** updates the office deployment: it pulls, rebuilds Lookout for i, and restarts Caddy, Prometheus, Alertmanager or Grafana when their configuration under `ops/` changed (`--all` restarts them anyway). Before, `git pull` and `docker compose up -d` left Prometheus on the old alert rules, so fixed alerts kept firing and new ones never appeared. The Ansible role already restarts the whole stack on a new version; its handler now says why that matters.
- **Open dashboards pick up a new version by themselves.** Every snapshot carries a fingerprint of the dashboard's files; when it changes after an upgrade, the page reloads. If someone is typing in a search, note or form, it waits, says a new version is installed, and offers to reload.

### Fixes from the first run on a real IBM i
- **No more false "Subsystem down" for QBATCH and QINTER** on systems where QBASE is the controlling subsystem. Lookout reads `QCTLSBSD` (and treats an active QSYS/QBASE the same way); with QBASE in control, QBATCH and QINTER are not expected to run. QBATCH is also not expected while another active subsystem serves the QGPL/QBATCH job queue. `/metrics` adds `ibmi_subsystem_required`, and the Prometheus rule uses it. Subsystems and queues shows the controlling subsystem.
- **Install-media subsystems are no longer listed.** QINMEDIA holds never-started copies of the IBM subsystem descriptions, which showed up as ten extra inactive subsystems.
- **Job queues name the right subsystem**, with its library, instead of "served by QBASE (not started)": the IBM i only names a queue's subsystem while that subsystem is active. A queue no active subsystem serves says so.
- **New alert, Severe operator message** (`IBMiSevereMessage`, warning): a QSYSOPR message of severity 90 or more in the last 2 hours, such as CPF9E7C "IBM i grace period expired". Repeats of one message ID are one alert. It ends 2 hours after the last copy.
- **Repeated operator messages are one incident** per message ID, saying how many times it was sent, instead of one incident each (60 of 62 incidents on the office system were two hourly licence messages).
- **Batch and interactive job counts were wrong.** `BATCH_RUNNING` is null unless `SYSTEM_STATUS` is asked for all details, so the Overview always said 0 batch, and `INTERACTIVE_JOBS_IN_SYSTEM` is a percentage of interactive capacity, not a count. Both are now counted from the active job list (job types BCH and INT), as on the Active jobs page.
- **History from before the CPU fix loads as "no data"** instead of a flat 0% for CPU, disk busy, page faults, interactive CPU and response time. Prometheus keeps its old readings; they still show 0% in the 7 to 30 day trends.
- **Unused shared memory pools** (`*SHRPOOL1` to `*SHRPOOL60` with size 0) are left out.
- **Collector health says why a live reading failed**, even after readings work again.

### Live statistics
- With **Live** chosen in the header menu (now the default with a Lookout server), CPU, jobs in the system, the system ASP and temporary storage update about every 2 seconds (`LIVE_INTERVAL_MS`, 1 s at the fastest), pushed from the server instead of polled. Each full collection also appears as soon as the server has it.
- The live readings use one light query on a second connection, so they never disturb the regular collection's CPU interval. They run only while a Live page is open and in front, slow themselves down to keep their database job under 10% busy, and stop when nobody is watching. Collector health shows their measured CPU cost on the IBM i; `/metrics` adds `lookout_live_*` series.
- Alerts, history, reports and the `ibmi_*` metrics still come from the full collection, unchanged.

### CPU and other figures over time are real again
- CPU read 0.0% on every collection. The queries passed `RESET_STATISTICS => 'YES'`, and IBM i resets *before* it gathers the data, so each reading covered no time at all. The same hit CPU per job, interactive CPU and response time, disk busy % and memory pool page faults, everywhere they are used: the dashboard, history, alerts, reports and the Prometheus metrics.
- Now each of the four services is read with `'NO'` and its baseline is reset straight after, so every reading covers the time since the previous collection, at any `COLLECT_INTERVAL_MS` (tested down to 2 s).
- The first reading on a new connection has no interval of its own yet, so its figures are "no data" rather than 0, and so is any reading the IBM i reports as covering 0 seconds.
- Readings taken before this version stay wrong in the history file and in Prometheus; they cannot be recovered.
- The tests now run the real queries against a simulated IBM i that resets statistics, and applies query limits, the way IBM documents.

### Queries refused with SQL0666
- `QUERY_TIMEOUT_MS` was also sent to the ODBC driver as its query timeout. IBM i compares that with the optimizer's *estimate* and refuses a query estimated over it (SQL0666), in milliseconds. It is no longer sent: Lookout for i keeps its own clock limit (it stops waiting and sets the connection aside, as before), and the IBM i's own `QQRYTIMLMT` applies again.
- If the IBM i still refuses a query with SQL0666, Collector health shows every message the driver gave, with its SQLSTATE and code, says it is a limit set on the IBM i and not authority, lists the limits that can do it, and shows the `QQRYTIMLMT` value.
- The banner no longer says "This profile can't read ..." for every failure. It gives the reason: a query limit on the IBM i, missing authority, or another error.

### Missing data is shown as missing, not as zero
- A query that fails (operator messages, jobs, job queues, subsystems, disks, memory pools) is "no data" everywhere: the Overview's blocker counts show a dash, Operator messages and Subsystems and queues say "No data" with the reason instead of "No replies needed", history keeps null instead of 0, charts break their line, and `/metrics` leaves the series out instead of exporting 0.
- While the IBM i cannot be read at all, `/metrics` leaves out every IBM i series except `ibmi_up`, so Prometheus records a gap instead of repeating the last good reading.
- Chart tooltips say "no data" for a series with no reading at that time.

### Longer trends
- Trends adds 7, 14 and 30 days, read from Prometheus (which keeps 30 days in the office setup). Each point is the average over about 1/120 of the range, and Peak is the highest reading in it. The page says where the readings begin when Prometheus has less than the range, marks stretches with nothing recorded, and says when longer ranges are unavailable because `PROMETHEUS_URL` is not set.

### Trends survive a restart
- The live server keeps the last 24 hours of readings in `LOOKOUT_HISTORY_FILE`, one line per reading, and reads them back when it starts. Before, the Trends page and reports started empty every time the server process started. Both compose files keep the file on a new `lookout-data` volume; the office deployment also keeps incidents, the audit log and scheduled reports there.
- With `PROMETHEUS_URL` set (both compose files, the Helm chart), a restarted server also fills in the day before its first kept reading from Prometheus, so an upgrade to this version already shows the last day.
- Charts break their line where readings stop, for example while the server was not running, instead of drawing straight across the gap.
- The Trends page says why readings are missing: the Lookout server was not running, or it ran but could not read the IBM i (with the number of failed reads). `/api/history` returns these as `gaps`.

### Header
- On a live IBM i the Live badge showed a tall green bar instead of a dot: the badge and its dot picked up the styles of the refresh menu, which shared the class name `live`. The refresh menu's class is now `refresh`.
- Refresh menu choices read the same way: Every 2 s, 5 s, 15 s, 1 min (the server's own interval, such as Every 30 s, was already written that way).

### Code structure

No change to what the dashboard, the API or the metrics do.

### Smaller files
- The dashboard's `app.js` (almost 2,000 lines) is split into one file per sidebar section under `public/js/dashboard/views/`, with the sidebar, shared pieces, incident cards and page state beside them. `app.js` keeps data loading, routing and redraws (about 300 lines). Every page was rendered before and after the move with a fixed clock and fixed random numbers, at desktop and phone sizes, and the HTML is identical.
- `server.js` is split into settings (`config.js`), sign-in and roles (`access.js`), the live IBM i collector (`collector.js`), the Alertmanager client (`alertmanager.js`) and the request handler (`routes.js`, `http.js`). `server.js` only wires them together and runs the collection loop.

### Alert limits in one place
- `public/js/thresholds.js` holds every alert limit (CPU 85%, system ASP 80% and 90%, disk units 85% full and 60% busy, the 95% forecast line). The rules, dashboard, reports, demo data and landing page read from it. A test fails if the Prometheus rules or the Grafana dashboard disagree with it.
- The ASP warning rule's expression shown on an alert now matches the real Prometheus rule.

### One definition each
- Names that were defined twice now live in one file: alert titles (`rules.js`), IBM i job types and job ids (`ibmi.js`), minute, hour and day (`time.js`), HTML escaping, the seeded random numbers and rounding. The live executive digest and the demo one share the code that decides the status, what needs attention and the verdict, so they can no longer disagree.
- The Reports page code is split into the executive summary, scheduled reports and data export, one file each. Dashboard names used only inside their own file are no longer exported.
- `scripts/check-ibmi.js` builds the ODBC connection string with the same code as the server.
- Stylesheets: `app.css` and `base.css` no longer carry declarations that `lookout.css` and `tokens.css` always override (about 580 declarations). Every element's computed style on every page, in both themes, at desktop and phone sizes, is the same before and after.

### Checks
- `npm run check` runs ESLint and TypeScript type checking of the JavaScript (no build step, no type annotations required). It replaces the syntax-only check, and found a dashboard bug introduced by the split before it shipped, plus some unused code, which is removed.
- New tests: the server end to end (probes, API, metrics, security headers, static files, sign-in, roles, settings), the live collector against a stand-in ODBC driver (fallbacks, optional queries, time limits, reconnecting), settings, roles, the Alertmanager client, the dashboard's conclusions, and every dashboard page in Chromium with its main controls. 61 tests before, 111 now, plus 45 browser tests.

## 2026-12-22

IBM i review of the live collector. Checked against IBM's documentation for 7.3 to 7.5 and against a simulated ODBC driver; not yet run on a real IBM i.

### Live IBM i data
- Operator messages: each message keeps its own key. `MESSAGE_KEY` is binary, and every key used to read as the same text, so all inquiries shared one alert and one inspector entry. It is now read as hex.
- Operator messages: unanswered inquiries are always among the 60 messages read, so an old one is no longer pushed out by newer informational messages.
- Message ages and job run times are worked out on the IBM i, so they are right whatever time zone the Lookout server runs in (a container is usually UTC).
- Active jobs: *Running for*, the longest-running card and the long-batch count now work on a live system. They need `DETAILED_INFO => 'WORK'`; with `NONE` the start time is empty.
- Active jobs: jobs in MSGW or LCKW are always in the list. They use almost no CPU, so on a system with more than 300 active jobs they could fall outside it and their alerts never fired.
- Disk busy % covers the time since the last reading (the `SYSDISKSTAT` table function). The view it used averages since the statistics were last reset, which flattens over hours. Older systems still use the view, and Collector health says so.
- `SYSTEM_STATUS` and the release query no longer fail on every system before falling back: `DETAILED_INFO => 'NONE'` is not a valid value, and `ENV_SYS_INFO` has no machine model column. The model comes from `QMODEL`.
- System ASP capacity is converted from millions of bytes correctly (it was divided by 1,024, about 2% low).

### Query timeouts
- A query that runs past `QUERY_TIMEOUT_MS` is also given to the driver as its query timeout. If it still doesn't return, Lookout for i sets that connection aside, closes it when the query ends, and doesn't connect again until then, so a struggling IBM i never collects a pile of abandoned queries. A timeout no longer triggers the older-release variants.

### Refresh menu
- On a live system the header menu only offers screen refreshes at or above the server's collection interval (15 s by default), and the header says when the IBM i was last read. The demo keeps 2 s and 5 s, since it simulates a new reading on every refresh.
- The error banner says which retry it means: this screen retrying the server, or the server retrying the IBM i.

### Alerts and metrics
- An alert is kept, not resolved, while the query behind it fails. Before, a QSYSOPR read that failed once resolved every inquiry alert.
- `ibmi_message_waiting_reply` has a `key` label, so two inquiries with the same ID from the same job no longer produce a duplicate series (which makes Prometheus drop the whole scrape).
- `ibmi_temporary_storage_bytes` is converted from millions of bytes (it used 1,048,576).
- Runbooks: the ports, `QSTGLOWLMT`/`QSTGLOWACN` instead of "the system stops at 100%", saving detached journal receivers before deleting them, `WRKDSKSTS` before `STRASPBAL TYPE(*CAPACITY)`, and `STRSBS SBSD(library/name)`. The same in the README and the Prometheus rules.
- Trends uses the same ASP forecast as Capacity planning, so the two pages no longer disagree.

### Server
- A malformed address (`/%E0%A4%A`) stopped the server. It now answers 400, and any unexpected error in a request answers 500 instead of stopping it.
- Changes to incidents and schedules must come from the site's own pages, as JSON.
- Incident changes were refused once the incident history passed 4 KB, which on a live system is after the first reading, so acknowledgements, notes and assignments were never saved on the server. The limit is now 2 MB, and a change that isn't saved says so.
- Incident state is read again before each change and every 30 seconds, so two people no longer overwrite each other's changes, and each sees what the other did.
- A schedule's "created by" is the signed-in user, not what the browser sends.

### Phone layout and landing page
- Stacked table rows on phones have an inner margin, so a highlighted MSGW row's labels no longer touch its edge.
- Incident titles wrap on phones instead of cutting off the job they name.
- The landing page's day heading names the day it shows ("Last Friday on PROD01.") when that isn't yesterday, and the "Also as CSV" link is underlined.

### Documentation
- Ports: 449, 8476 and 8471 (9476 and 9471 with TLS), not only 8471, and 8471 is the database host server, not DRDA. The Helm NetworkPolicy now allows 449, 8470, 8471 and 8476.
- Authorities per service, what the collector costs the IBM i, and collection versus screen refresh.
- Multi-system, System history, HA / MIMIX and Backups are marked as demo only for now.

## 2026-12-15

### Type
- Text is set in **Archivo** (Omnibus-Type, SIL OFL), self-hosted as one variable file with weight 100–900 and width 62–125%. It replaces Inter on the landing page, sign-in, the dashboard and the summary report. IBM Plex Mono stays for job names, message IDs and commands.
- Landing headlines use Archivo's wider cut (112% for the hero, 108% for section headings), which gives them more presence. The dashboard keeps the normal width with slightly opened tracking so dense rows stay easy to scan.

### Accessibility
- The quiet text colour (`--label-3`), used for timestamps, notes, table headers and sidebar group names, now has at least 4.5:1 contrast on every surface and tint. It was 4.1:1 in dark mode and 2.3:1 in light.
- The PROD environment tag in light mode goes from 4.4:1 to 5.1:1.
- Subsystem and job-queue rows are no longer `<li role="button">` inside a `<ul>`; they are rows that still work as buttons, including with the keyboard.

### Touch screens
- In the dashboard header, the menu, pause, search and theme buttons are now 40×44 px (were 30 px), and the refresh-interval menu is 44 px tall.
- The compact Overview filters and the "Blocked on a person" buttons are 36 px tall, and the page tabs are 44 px.
- The GitHub and "Open dashboard" buttons in the landing header are 44 px.

### Layout
- The landing hero shows the eye logo above "Lookout for i". The header no longer shows the wordmark at the top of the page; it fades and rises in once the hero logo scrolls under the header, and fades out again on the way back up (instantly with reduced motion).
- A card's filter now drops below its title when there isn't room, instead of running past the card edge (for example on Subsystems and queues with the inspector open).

### Landing page
- The small uppercase labels above section headings and inside capability cells are gone.
- The capability readings are set off by a hairline instead of a box inside each cell.
- The footer has a capped line length and no lone last word.
