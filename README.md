<p align="center"><img src="public/img/logo.svg" width="96" height="96" alt=""></p>

<h1 align="center">Lookout for i</h1>
<p align="center"><b>Observability for IBM i.</b><br>Know what your IBM i is doing before your users do.</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/dashboard-dark.png">
  <img src="docs/img/dashboard-light.png" alt="The Lookout for i Overview: resource health (CPU with its live trace, system ASP against its threshold, active jobs by type) beside what is blocked on a person, then the Needs attention feed with a link to where each alert is fixed, and the jobs using the most CPU.">
</picture>

Lookout for i is an open-source monitoring and observability stack for IBM i (AS/400). It reads the system through IBM i SQL services and does four things with what it reads:

1. **Shows it** in a browser dashboard designed for triage: what is wrong, what is blocked on a person, and a link straight to where you fix it, across CPU, active jobs, QSYSOPR messages, storage, subsystems, job queues, alerts and trends, in light or dark appearance.
2. **Reports it** as an Excel workbook (an overview, one sheet per day with its own charts, and all the data) or as CSV, for any period and interval.
3. **Exports it** as Prometheus metrics, with alert rules, Alertmanager routing and a Grafana dashboard ready to run.
4. **Watches itself.** Lookout for i measures its own collections against service level objectives (SLOs) and exposes its health to Prometheus and Kubernetes-style probes.

**Live demo:** https://lookout-one-pi.vercel.app (simulated data for a five-partition fleet, runs entirely in your browser). A server deployment watches the one IBM i it is configured for; see [Multi-system](#whats-in-the-box).

Lookout for i runs from the same container image on a laptop, on one office server (Docker Compose, deployed by Ansible), on a free single-node k3s server ([lite environment](docs/lite.md)), or on AWS EKS (Terraform and Argo CD). See [Deploying to Kubernetes and AWS](#deploying-to-kubernetes-and-aws).

Lookout for i only reads from IBM i. It never changes anything on the system.

---

## Architecture

```mermaid
flowchart LR
  subgraph IBMi["IBM i partition"]
    SQL["SQL services<br/>QSYS2.SYSTEM_STATUS<br/>ACTIVE_JOB_INFO<br/>MESSAGE_QUEUE_INFO<br/>SYSDISKSTAT ..."]
  end
  subgraph Lookout for i["Lookout for i (Node.js)"]
    C["Collector<br/>every 15 s"] --> E["Engine<br/>history, alert rules, SLOs"]
    E --> UI["Dashboard + JSON API"]
    E --> M["/metrics"]
    E --> H["/healthz /readyz"]
  end
  SQL -- ODBC --> C
  M --> P["Prometheus<br/>30 days of history"]
  P --> AM["Alertmanager<br/>routing, grouping, inhibition"]
  P --> G["Grafana<br/>provisioned dashboard"]
  AM -. firing alerts .-> UI
  AM --> N["Slack, Teams, email,<br/>webhooks"]
```

The same engine (`public/js/engine.js`) runs in the server against a real IBM i and in the browser against demo data. The demo behaves exactly like the real thing.

## What's in the box

| Area | What you get |
|---|---|
| Landing page | `/` opens on a sonar watching the partition (depth contours that ripple under the cursor, a sweep that changes the line under the headline). Below it: what it watches, a screenshot of the real dashboard on demo data, yesterday on the demo partition, the report summary sheet, and how a reading travels read-only from the IBM i. Nothing holds the scroll. A sample workbook built from demo data can be downloaded from the Reports section (`/samples/`); `/app` is the dashboard |
| Design | Lookout for i's own look, shared by the landing page, sign-in and dashboard through one token file (`public/css/tokens.css`): Archivo for text and IBM Plex Mono for job names, message IDs and commands (both self-hosted, SIL OFL); one corner scale (2 px bars, 4 px controls, 8 px cards and menus, 12 px large previews); flat surfaces with no gradients, and shadows only on things that float. The dashboard is a compact, Linear-style dark UI on an abyssal slate palette with 1 px hairlines and tabular numbers: sonar cyan marks the current page, live indicators and the one primary action; amber marks thresholds and held queues; red marks inquiry messages and jobs in MSGW; normal data stays gray until it crosses a line. A 44 px header carries the breadcrumb, data source, live polling, pause, a Ctrl+K / ⌘K quick jump and the theme menu. Clicking a message, job, subsystem, job queue or disk unit opens a detail inspector on the right with its metadata, the steps to clear it and the IBM i command to look at it. Every text colour passes WCAG AA, with 44 px touch targets on touch screens. The landing page is always dark; the dashboard starts dark and can be switched to light or to follow the system. The logo is a black eye cut by horizontal bars that blinks every few seconds and turns white on dark backgrounds.. Every page starts with the partition's environment tag (PROD, UAT, DR, DEV) and name; the update time and an amber paused state sit in the header. Keyboard: Ctrl/⌘K quick jump, / to search the page, P to pause, Ctrl/⌘\ for the sidebar |
| Triage links | Every number and alert opens the view where it is worked, already filtered: `#jobs?type=MSGW`, `#jobs?q=INVSYNC`, `#alerts?open=…`. The Overview's blocker counts filter its feed in place. The header always shows the partition's environment tag and name, when the data was last read, and an amber state when updates are paused |
| Dashboard | Light, dark or automatic appearance, a collapsible sidebar (icon rail on desktop, drawer on phones) in four folding groups, with Reports (Summary, Scheduled, Export data) and Storage and capacity as tabbed pages. Systems (a fleet overview grouped by environment, with per-partition drill-down), Overview built for triage (resource health beside what is blocked on a person, a Needs attention feed with a fix-it link per alert, and the jobs using the most CPU), Alerts with runbooks, Incidents (acknowledge, assign, note, resolve, silence; filter by status, severity and start time, sort by newest, oldest, severity or duration), Trends (1 h, 6 h, 24 h from Lookout for i itself, and 7, 14 and 30 days from Prometheus, with the alerts that started in the range marked on the CPU chart and listed), Capacity planning (ASP growth rate and days-to-threshold forecast for 80/90/95%), Active jobs with top-CPU / longest-running / MSGW / LCKW insights and search, type, status and subsystem filters, Operator messages (inquiries with their valid replies), Storage, Subsystems and queues, System history, HA / MIMIX, Backups, Audit log (search and kind filters), Users, Collector health. Rows open a side panel with the details, runbook steps and copyable IBM i commands |
| Reports | An at-a-glance **Summary** (verdict, traffic lights and an exception list, with capacity, SLO and incidents) as print-ready PDF, CSV or JSON, in daily, weekly and monthly types, and **scheduled** to generate on a cadence. Plus **Export data**: Excel workbooks with native charts and live formulas, or CSV, for any period from one day to three months |
| Metrics | 30+ Prometheus metric families for IBM i and for Lookout for i itself, written to the text exposition format with no dependencies |
| Alerting | 10 IBM i rules built in, mirrored as Prometheus rules, plus SLO burn-rate alerts. Alertmanager config with severity routing and inhibition |
| Incident management | Acknowledge, assign, annotate, resolve and silence alerts, with a searchable history across Critical, Warning and Informational. Kept entirely in Lookout for i — it never runs anything on the IBM i. Shared across users on the server, per-browser on the static demo |
| Capacity & job analytics | System ASP growth rate and an estimated days-to-threshold forecast (80/90/95%) from recent history, shown with the data period and fit confidence and never as a guarantee. Active jobs surfaces top-CPU, longest-running, high-temp and MSGW/LCKW jobs, with run time and long-running batch flagged |
| Multi-system | **Demo only for now.** A Systems view for several IBM i partitions at once: an infrastructure health summary, environment groups (PROD/UAT/DEV/TEST/DR), per-partition cards with status and key metrics, a side-by-side comparison, and drill-down into any one. The static demo ships a five-partition fleet; a server instance monitors its configured IBM i, and a per-system collector is the next step |
| IBM i infrastructure | **System history** (OS and PTF levels, IPLs, and a maintenance timeline), **HA / MIMIX** (replication role, data groups, lag and backlog), and **Backups** (save history, schedule and coverage). **Demo only for now**: a live server does not collect them yet. Each view says so on a server and names what it would read: QHST and `QSYS2.PTF_INFO` / `GROUP_PTF_INFO` (history), MIMIX (HA), and BRMS (backups) |
| Security & access | Sign-in (scrypt password hashes, HMAC session cookies, a login rate limit) with **roles**: administrators can act, read-only viewers can't (incident changes return 403). A **Users** view lists accounts and roles, and an **Audit log** records sign-ins, incident changes and exports — in memory, and in a file when `LOOKOUT_AUDIT_FILE` is set. IBM i credentials are never sent to the browser |
| Dashboards | A Grafana dashboard provisioned automatically, including a 3-day forecast of the system ASP |
| Reliability | Background collector, query timeouts, reconnect on failure, graceful shutdown, liveness and readiness probes |
| Logging | Structured JSON logs, one object per line, with request timing |
| Delivery | Multi-stage Dockerfile with the IBM i Access ODBC driver, Docker Compose stack, GitHub Actions CI, image published to GHCR, demo deployed to Vercel, Dependabot |
| Tests | Unit tests for alert state changes, SLO maths, metrics format, SQL mapping, reports, the executive summary digest and scheduled reports (`node --test`); generated workbooks are opened and checked with openpyxl in CI |

## What this project demonstrates

Lookout for i is a portfolio project, built to exercise the full path from an IBM i partition to a running, observable, deployable service. The skills it shows, with where to find them:

- **Observability / SRE** — a from-scratch Prometheus exposition endpoint (no client library), alert rules with severity routing and inhibition ([`ops/`](ops/)), service level objectives with burn-rate alerts ([SLOs](#service-level-objectives)), self-monitoring, written runbooks ([Alerts and runbooks](#alerts-and-runbooks)), and a [game-day exercise](docs/gameday.md) and [postmortems](docs/postmortems/).
- **Platform / DevOps** — one multi-arch image deployed four ways: laptop, Docker Compose, single-node k3s ([lite](docs/lite.md)), and AWS EKS via Terraform, a Helm chart and Argo CD GitOps. CI/CD, container scanning and an end-to-end install into a throwaway cluster live in [`.github/workflows/`](.github/workflows/).
- **Backend** — a dependency-free Node.js collector and HTTP/JSON API over IBM i SQL services (ODBC), scrypt password hashing, HMAC session cookies, server-side RBAC, structured JSON logging, and liveness/readiness probes.
- **Frontend** — a no-build-step dashboard in vanilla ES modules with its own design tokens (Inter and IBM Plex Mono, one cyan accent, red, amber and green only for state): light/dark, responsive to a phone, charts drawn as inline SVG, deep links that carry filters, and accessibility (WCAG AA contrast, ARIA, a skip link, keyboard operation, reduced-motion) under a hash-locked Content-Security-Policy.
- **Security** — read-only by design (Lookout for i never writes to the IBM i), a documented control set ([security-controls.md](docs/security-controls.md)), and defence in depth from the SQL user profile to the browser CSP.
- **Engineering practice** — [architecture decision records](docs/adr/), config validated in CI (Prometheus, Alertmanager, Caddy, Helm, Terraform), unit tests, and cost notes ([cost.md](docs/cost.md)).

## Quick start

### Requirements

| For | You need |
|---|---|
| **Demo / evaluation** | Node.js 20.6+ (no IBM i, no database). Or Docker, for the full stack. |
| **A live IBM i** | The [IBM i Access ODBC driver](https://www.ibm.com/support/pages/ibm-i-access-client-solutions) on the Lookout for i host, network access to the partition's host servers (ports below), and a monitor user profile (below). |
| **Network** | From the Lookout for i host to the IBM i: **449** (server mapper), **8476** (sign-on server) and **8471** (database host server). With `SSL=1`: **9476** and **9471** instead, plus 449. **8470** (central server) is only used if the driver lacks a conversion table. Port 446 (DRDA) is not used. The host servers must be running (`STRHOSTSVR *ALL`, and `QUSRWRK` for the `QZDASOINIT` database jobs). |
| **Supported releases** | IBM i **7.4** and **7.5** with current Db2 PTF groups (SF99704 / SF99705) are the targets. **7.3** works where its Db2 PTF group has the same services. Where a service or column is missing (the `SYSDISKSTAT` table function, for example), Lookout for i uses an older variant, says so on Collector health, and keeps running. Checked against IBM's documentation; not yet run on a customer system. |
| **Authorities** | A profile with `*JOBCTL` special authority and `*USE` on the `QSYSOPR` message queue. **Never** `*ALLOBJ`. See [IBM i user profile](#ibm-i-user-profile). |

Lookout for i only ever runs `SELECT` against the system's own SQL services (QSYS2, and SYSIBMADM for system information). It cannot change anything on the IBM i.


### 1. Demo on your machine (no IBM i)

```bash
npm start
# open http://127.0.0.1:8080
```

### 2. The full stack with Docker Compose

```bash
cp .env.example .env      # add your IBM i details, or leave them out for demo data
docker compose up -d
```

| Service | URL |
|---|---|
| Lookout for i | http://localhost:8080 |
| Grafana (dashboard opens on the home page) | http://localhost:3000 |
| Prometheus | http://localhost:9090 |
| Alertmanager | http://localhost:9093 |

Every port is bound to `127.0.0.1`. Put a reverse proxy with sign-in in front before you expose anything.

### 3. Live IBM i without Docker

1. Install the IBM i Access ODBC driver. On Debian or Ubuntu:
   ```bash
   curl https://public.dhe.ibm.com/software/ibmi/products/odbc/debs/dists/1.1.0/ibmi-acs-1.1.0.list | sudo tee /etc/apt/sources.list.d/ibmi-acs-1.1.0.list
   sudo apt update && sudo apt install ibm-iaccess
   ```
2. `npm install odbc`
3. Fill in `.env`, then `npm run live`.

**ODBC configuration.** Lookout for i builds its own connection string from `IBMI_HOST`, `IBMI_USER` and `IBMI_PASSWORD`, so no DSN is required. To set driver options yourself (a non-default driver name, or TLS), use `IBMI_CONNECTION_STRING` instead, for example:

```
IBMI_CONNECTION_STRING=DRIVER=IBM i Access ODBC Driver;SYSTEM=prod01.example.com;UID=LOOKOUT;PWD=…;SSL=1;
```

Confirm the driver is installed with `odbcinst -q -d` — you should see `[IBM i Access ODBC Driver]`.

### Test the connection first

```bash
npm install odbc
npm run check-ibmi
```

This connects with the details in `.env`, runs every query Lookout for i uses and reports which ones work. If the profile is not authorized for some of them (QSYSOPR, SYSDISKSTAT), Lookout for i still runs and leaves those parts empty, and the dashboard and Collector health say why.

### Trying it on PUB400

[PUB400](https://pub400.com) is a free public IBM i for learning. Put `IBMI_HOST=pub400.com`, your PUB400 user and password in `.env`, and set `COLLECT_INTERVAL_MS=60000` so you poll gently, since connections per IP are limited. A normal PUB400 profile has no `*JOBCTL`, so some job queues and job details are hidden, and QSYSOPR is probably not readable. Follow PUB400's rules: it is for learning, not for anything commercial.

### IBM i user profile

Create a profile just for Lookout for i. It needs:

- `*USE` on the `QSYSOPR` message queue (`MESSAGE_QUEUE_INFO`; `*EXECUTE` on QSYS is public by default)
- `*JOBCTL` special authority, so every job queue is readable (`JOB_QUEUE_INFO` accepts `*JOBCTL` for queues created with `OPRCTL(*YES)`, the default) and every job's details are complete
- `*USE` on the subsystem descriptions (`SUBSYSTEM_INFO`); the IBM-supplied ones are public `*USE`
- nothing else: `SYSTEM_STATUS` (basic columns), `ACTIVE_JOB_INFO` with `DETAILED_INFO => 'WORK'`, `MEMORY_POOL`, `SYSDISKSTAT` and the `QMODEL` system value need no special authority

It does not need `*ALLOBJ` and should not have it. A query the profile is not authorized for leaves that part of the dashboard empty and is named on Collector health.

### What it costs the IBM i

One connection (one `QZDASOINIT` job in `QUSRWRK`) runs eight read-only queries one after another, then waits `COLLECT_INTERVAL_MS`. After each of the four that report figures over time (CPU, jobs, disks, memory pools) it runs a short statement that starts the next interval, so every reading covers the time since the one before. The number of people watching the dashboard does not change this. The heaviest query is usually `ACTIVE_JOB_INFO`, which grows with the number of active jobs; a large, uncleared `QSYSOPR` also costs more. Measure it on your system before you commit to a number: the CPU of that `QZDASOINIT` job in `WRKACTJOB`, and the query timings on Collector health. Raising `COLLECT_INTERVAL_MS` from 15 to 60 seconds cuts the load to about a quarter, and alerts arrive later.

**Live readings.** While at least one dashboard is open with **Live** chosen in the header menu (the default), the server also reads CPU, jobs in the system, the system ASP and temporary storage every `LIVE_INTERVAL_MS` (2 s by default, 1 s at the fastest) and pushes each reading to the open pages. They come from one light query (`SYSTEM_STATUS`, about 50 ms on an idle system) plus its reset, on a second connection: IBM i keeps the statistics baseline per connection, so the live readings and the regular collection never shorten each other's interval. They stop as soon as the last such page closes, is paused or goes to a background tab, and the second connection closes a minute later, so a system nobody is watching carries no extra load. If readings get slower, they space themselves out so their database job is busy at most 10% of the time, and back off after a failure. Collector health shows, measured on the IBM i, how much CPU their own `QZDASOINIT` job used. Alerts, history, reports and the `ibmi_*` metrics still come from the full collection every `COLLECT_INTERVAL_MS`; the live readings only make the figures on screen current. Set `LIVE_INTERVAL_MS=0` to turn them off.

**Collection versus screen refresh.** The server reads the IBM i every `COLLECT_INTERVAL_MS`. With **Live**, the page fetches each collection as soon as the server has it (the server announces it on `/api/live`), with the live readings in between. The timed choices in the menu only set how often your screen asks the server for its latest reading, so on a live system they offer nothing faster than the collection interval, and the header shows when the IBM i was last read. The browser demo has no server, so it has no Live choice; it simulates a new reading on every refresh and offers 2 and 5 seconds too.

Behind your own reverse proxy, don't buffer or compress `/api/live` (a server-sent event stream). The office Caddy setup leaves it uncompressed, and Lookout for i sends `X-Accel-Buffering: no` for nginx.

## Office deployment

Run Lookout for i on one always-on machine (a small Linux VM, or a RHEL LPAR) so your team opens a web page instead of a 5250 session. `compose.office.yml` sets this up:

- **HTTPS** through Caddy, at the name you choose (`LOOKOUT_HOSTNAME`)
- **Sign-in required** for Lookout for i. Grafana at `/grafana` has its own sign-in, with anonymous access off
- **Prometheus and Alertmanager** reachable only on the server itself. `/metrics` is blocked at the proxy
- **Alert emails** through your mail server, with a test button on the Alerts page, and an optional outside check for when the server itself stops: see [docs/email-alerts.md](docs/email-alerts.md). Nobody is emailed until `SMTP_HOST` is set

```bash
cp .env.example .env
# Fill in IBMI_HOST, IBMI_USER, IBMI_PASSWORD, LOOKOUT_HOSTNAME, GRAFANA_ADMIN_PASSWORD
# and SESSION_SECRET (openssl rand -hex 32)

docker compose -f compose.office.yml run --rm lookout node scripts/add-user.js roberto
# paste the printed line into LOOKOUT_USERS (separate users with commas)

docker compose -f compose.office.yml up -d --build
```

**Updating.** Run `scripts/update-office.sh` in the Lookout folder. It pulls the latest version, rebuilds Lookout for i, and restarts Caddy, Prometheus, Alertmanager or Grafana when their files under `ops/` changed: they read those files only when they start, so `git pull` and `docker compose up -d` alone leave them on the old alert rules or proxy settings. `--all` restarts all four anyway. Open dashboards switch to the new version by themselves; one where someone is typing waits and says so. With Ansible, the playbook does the same (it restarts the whole stack when the version changes).

Ask IT to point `LOOKOUT_HOSTNAME` at the server in DNS. With `LOOKOUT_TLS=internal` (the default), Caddy issues its own certificate. Install its root on office PCs so browsers trust it:

```bash
docker compose -f compose.office.yml cp caddy:/data/caddy/pki/authorities/local/root.crt ./lookout-root.crt
```

To use a company certificate instead, put `cert.pem` and `key.pem` in `ops/caddy/certs/` and set `LOOKOUT_TLS=/certs/cert.pem /certs/key.pem`.

**How sign-in works.** Passwords are stored only as scrypt hashes in `LOOKOUT_USERS`. Sessions are HMAC-signed, HttpOnly, SameSite=Lax cookies, Secure over HTTPS, and last 12 hours (`SESSION_HOURS`). After 10 failed attempts from one address in 15 minutes, sign-in is refused for that address. Every sign-in, and every failed attempt, is logged with the user name and client address, never the password. To remove someone, delete their entry from `LOOKOUT_USERS` and restart: their session stops working at once.

Lookout for i reads only. To act on what it shows (reply to a message, end or hold a job), use 5250 or ACS.

## Deploying to Kubernetes and AWS

| Piece | Where | What it shows |
|---|---|---|
| Helm chart | [`deploy/helm/lookout`](deploy/helm/lookout) | Non-root, read-only root filesystem, NetworkPolicy, ServiceMonitor, PrometheusRule, Grafana dashboard, ExternalSecret, `helm test` |
| Free live demo | [`deploy/lite`](deploy/lite), [`envs/lite-oci`](infra/terraform/envs/lite-oci), [`envs/lite-aws`](infra/terraform/envs/lite-aws) | One VM: k3s, Argo CD, Let's Encrypt, public read-only Grafana. Oracle Always Free or AWS free plan; booted end to end in CI |
| AWS infrastructure | [`infra/terraform`](infra/terraform) | VPC across two AZs with flow logs; EKS with KMS-encrypted Secrets, audit logs and access entries; IRSA; Secrets Manager; GitHub OIDC; a budget |
| GitOps | [`deploy/argocd`](deploy/argocd) | App of apps: External Secrets, kube-prometheus-stack, Lookout for i, ordered by sync waves |
| Office server | [`ansible/`](ansible) | RHEL 9: Docker CE, systemd, SELinux labels, firewalld, secrets from Ansible Vault |
| CI | [`.github/workflows/platform.yml`](.github/workflows/platform.yml) | Helm lint, kubeconform, Terraform validate/tflint/checkov, ansible-lint, Trivy, install on kind, OIDC plan, Infracost |

Quick try on any cluster (kind, k3d, minikube), with demo data:

```bash
# The chart defaults to the image tagged with its appVersion (pushed when v2.0.0 is tagged);
# until then, use latest from main.
helm install lookout deploy/helm/lookout -n lookout --create-namespace --set image.tag=latest
helm test lookout -n lookout
kubectl -n lookout port-forward svc/lookout 8080:8080
```

- [Free live demo](docs/lite.md): Oracle Cloud Always Free or AWS free plan, one VM
- [Lookout for i on AWS](docs/cloud.md): EKS architecture and the step-by-step walkthrough
- [Architecture decisions](docs/adr/README.md): why one replica, why readiness ignores the IBM i, EKS vs ECS, GitOps, secrets, NAT, OIDC
- [Cost](docs/cost.md) and how to tear it all down
- [Security controls](docs/security-controls.md), mapped to SOC 2 criteria (design only, not audited)
- [Failure tests](docs/gameday.md) and the [postmortem template](docs/postmortems/TEMPLATE.md)

## Reports

Lookout for i has two kinds of report: an at-a-glance **Summary** for reading, and **Export data** for the full history.

### Summary — the glanceable report

The **Summary** page answers one question in about ten seconds: *does anything need me today?* It leads with a verdict and a traffic light per partition, then lists only the exceptions — so a healthy fleet is one green banner, and a troubled one is a short, ranked to-do list.

| Section | What it shows |
|---|---|
| Verdict & fleet status | One headline (healthy / needs attention / action required) and a coloured tile per partition, each lit by its single worst metric |
| Needs attention | Only the real problems, most severe first: high CPU, ASP over the line, availability misses, HA held, failed or missed backups, capacity running out |
| Capacity outlook | Days until each partition's ASP crosses the warning line, from a least-squares fit — the forward-looking part |
| Availability & SLO | Uptime and error budget against target, with downtime minutes |
| Incidents | Opened / resolved / still-open, with MTTA and MTTR when the incident store is connected |
| Trends, protection, changes | CPU/ASP/jobs over the period, backup and HA posture, and PTF/OS/IPL changes |

Three **report types** choose the cadence and the sections: **Daily health** (a compact morning read for administrators), **Weekly infrastructure** (everything), and **Monthly availability** (uptime-led, for infrastructure managers). You can scope a report to one environment, open it as a **print-ready PDF** (Print → Save as PDF) or download it as **CSV**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/summary-dark.png">
  <img src="docs/img/summary-light.png" alt="The Summary page: a verdict banner, a traffic-light tile per partition, a ranked needs-attention list, and capacity, availability and incident sections below.">
</picture>

**Scheduled reports.** The **Scheduled** tab of the Reports page defines reports that generate on a cadence (daily, weekly, monthly). A running server checks them each cycle and, when `LOOKOUT_REPORT_DIR` is set, writes each due report to that directory as it comes due; otherwise it stamps the run time. Delivery to the recipients (email, a shared drive, a ticket) is the one integration a deployment adds. Schedules are persisted when `LOOKOUT_SCHEDULES_FILE` points somewhere writable, and managing them needs an administrator. On the static demo they live in the browser so the workflow still works.

<img src="docs/img/scheduled-light.png" alt="The Scheduled tab of the Reports page: a list of schedules with their cadence, scope, format and last run, and a form to add a new one.">

### Export data

The **Export data** tab of the Reports page builds a performance report for any period and interval:

| | |
|---|---|
| Period | Today, yesterday, the last 7 or 30 days, this or last month, or any dates (whole days in your time zone, up to 92) |
| Interval | 5, 15 or 30 minutes, 1, 3 or 6 hours. Each row holds the average of every collection in the interval and the highest CPU |
| Excel workbook | In the shape of the classic IBM i performance report. **Summary**: per day, CPU utilization (Average, Wavg, Peak), memory (the share of intervals with the machine pool under 10 faults a second, and the user pools' highest fault rate) and disk high utilization (Average, Wavg, Peak), all formulas over the data sheets. Wavg is `SUMPRODUCT(x,x)/SUM(x)`, which weights busy intervals more. **CPU**: Date, Time, Total, Interactive, Response time. **Memory**: Date, Time, Machine pool, User pools, Response time. **Disk**: Date, Time, Disk utilization (busiest unit), Response time. Each data sheet has one chart, with response time on the right-hand axis. For every measure, use the CSV |
| CSV | One table, with local and UTC times, starting with a byte order mark so Excel reads it as UTF-8 |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/reports-dark.png">
  <img src="docs/img/reports-light.png" alt="The Export data tab of the Reports page: period, interval, format and time zone, a list of the sheets in the workbook, and a preview chart and daily table.">
</picture>

<img src="docs/img/report-day-sheet.png" alt="A day sheet in Excel: the hourly table on the left, four charts on the right.">

Where the history comes from:

| Lookout for i is running | Reports read |
|---|---|
| On demo data (and on the static demo) | Generated history, the same for the same period every time |
| With `PROMETHEUS_URL` set (Docker Compose and the Helm environments set it) | Prometheus, at exactly the report interval (`avg_over_time`, `max_over_time`), so weeks of history |
| Without Prometheus | The last 24 hours Lookout for i keeps in memory (and in `LOOKOUT_HISTORY_FILE`, so a restart keeps them); older intervals stay empty and the page says so |

The same files come from the server, for scripts and schedules:

```bash
curl -OJ 'http://lookout:8080/api/report?period=7d&interval=60&tz=Asia/Manila'               # Excel
curl -OJ 'http://lookout:8080/api/report?period=custom&from=2026-11-01&to=2026-11-30&format=csv'  # CSV
```

To try it without a server: `npm run sample-report` writes a week of demo data as Excel and CSV to `reports/`. The workbook is written by `public/js/report/` with no dependencies (ZIP, spreadsheet XML and DrawingML charts), so the browser and the server share it. See [ADR 0010](docs/adr/0010-reports.md).

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `IBMI_HOST`, `IBMI_USER`, `IBMI_PASSWORD` | | IBM i connection. Leave out for demo data |
| `IBMI_CONNECTION_STRING` | | Full ODBC connection string, instead of the three above |
| `COLLECT_INTERVAL_MS` | `15000` | How often the server reads the IBM i. The dashboard's refresh menu doesn't change it |
| `LIVE_INTERVAL_MS` | `2000` | Live readings of CPU, jobs and the system ASP while a dashboard is open with Live chosen, on a second connection (at least `1000`; `0` turns them off). See [What it costs the IBM i](#what-it-costs-the-ibm-i) |
| `QUERY_TIMEOUT_MS` | `10000` | How long Lookout for i waits, on the clock, for a connection and for each query. If a query hasn't returned by then, Lookout for i stops waiting, sets that connection aside, closes it once the query ends, and doesn't connect again until it has, so a slow IBM i never piles up queries. It is not passed to the ODBC driver: there it would be the query time limit (SQL_ATTR_QUERY_TIMEOUT), which IBM i checks against the optimizer's *estimate* before a query runs, refusing it with SQL0666, and which overrides the system's own `QQRYTIMLMT` |
| `PORT`, `BIND` | `8080`, `127.0.0.1` | Where the server listens |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `LOOKOUT_ENVIRONMENT` | | What this IBM i is: `PROD`, `TEST`, `DEV`, `DR`... Shown beside its name in the dashboard and reports, and added to every `ibmi_*` series (so to every alert) as an `environment` label. Unset, no environment is shown or labelled. Every series already names the system (`system`, its host name) |
| `ALERTMANAGER_URL` | | Show Alertmanager's firing alerts in the dashboard |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `ALERT_EMAIL_TO`, `SMTP_USER`, `SMTP_PASSWORD` | `SMTP_PORT` `587` | Alert emails (office setup). Alertmanager sends them; Lookout for i shows whether they are set up and runs the test button. Empty `SMTP_HOST`: nobody is emailed. See [docs/email-alerts.md](docs/email-alerts.md) |
| `SMTP_REQUIRE_TLS`, `SMTP_TLS_SKIP_VERIFY` | `true`, `false` | Refuse to send without encryption; accept a mail server certificate nobody vouches for |
| `HEARTBEAT_URL` | | Optional outside check: Alertmanager POSTs to it every minute, so a service there can tell you when the server or alerting stops |
| `PROMETHEUS_URL` | | Where reports, and the 7, 14 and 30 day Trends, read history. Without it, reports cover only the last 24 hours that Lookout for i keeps in memory, and Trends says longer ranges need it. Docker Compose and the Helm environments set it |
| `GRAFANA_URL` | | Link to the Grafana dashboard from Collector health |
| `LOOKOUT_USERS` | | Users allowed to sign in, `name=s1.<salt>.<hash>`, comma separated. Empty means no sign-in |
| `SESSION_SECRET` | random at start | Signs session cookies. Set it, or everyone is signed out on restart |
| `SESSION_HOURS` | `12` | How long a sign-in lasts |
| `AUTH_REQUIRED` | | `true` refuses to start without users (the office deployment sets it) |
| `TRUST_PROXY`, `COOKIE_SECURE` | | Set behind an HTTPS proxy (the office deployment sets both) |
| `LOOKOUT_HOSTNAME`, `LOOKOUT_TLS` | `lookout.local`, `internal` | Office deployment: site name and certificate |
| `METRICS_DENY_PROXIED` | | `true` answers 404 to `/metrics` requests that carry `X-Forwarded-For` or `Forwarded`, so an ingress does not publish metrics (the Helm chart sets it) |
| `DEMO` | | `1` forces demo data |
| `LOOKOUT_HISTORY_FILE` | | Path where the last 24 hours of readings are kept, one line per reading, so the Trends page and reports still have them after a restart. Both compose files set it to a volume. Unset keeps them in memory; with `PROMETHEUS_URL` set, a restarted server fills the day back in from Prometheus. Nothing can fill in the time when the server itself was not running |
| `LOOKOUT_INCIDENTS_FILE` | | Path where incident state (acknowledgements, notes, resolutions) and the alert history (every alert, when it started and ended, recorded by the server itself) are saved. Unset keeps it in memory for the life of the process. Set it to a writable/mounted path to persist across restarts (the production container runs read-only) |
| `LOOKOUT_ADMINS` | | Comma-separated user names who are administrators. Unset means every signed-in user is an administrator; once set, everyone else is a read-only viewer |
| `LOOKOUT_AUDIT_FILE` | | Path where the audit log is persisted. Unset keeps it in memory. Set it to a writable/mounted path to keep history across restarts |
| `LOOKOUT_SCHEDULES_FILE` | | Path where scheduled-report definitions are saved. Unset keeps them in memory for the life of the process |
| `LOOKOUT_REPORT_DIR` | | Directory where due scheduled reports are written. Unset stamps the run time without writing a file. Delivery (email, a shared drive) is wired per deployment |

## Endpoints

| Path | Purpose |
|---|---|
| `/` | Landing page |
| `/app` | Dashboard |
| `/metrics` | Prometheus metrics |
| `/healthz` | Liveness: the process is up |
| `/readyz` | Readiness: 200 when the last successful collection is less than three intervals old, 503 otherwise |
| `/api/snapshot` | Current state, alerts and health as JSON |
| `/api/live` | Server-sent events for an open dashboard: `collected` when a collection finishes, `reading` for each live reading. Live readings run only while a stream is open |
| `/api/history?range=1h\|6h\|24h` | Bucketed history for charts |
| `/api/incidents` | Incident state as JSON (GET); POST the full state to save it. Lookout for i's own workflow data — never touches the IBM i |
| `/api/audit` | Recent audit entries as JSON (administrators only) |
| `/api/users` | Accounts and their roles as JSON (administrators only) |
| `/api/report?period=7d&interval=60&format=xlsx&tz=…` | A report file. `period`: today, yesterday, 7d, 30d, month, lastMonth or custom with `from` and `to` (YYYY-MM-DD). `interval` in minutes: 5, 15, 30, 60, 180 or 360. `format`: xlsx or csv |
| `/api/report/data?…` | The raw samples behind a report, as JSON (the dashboard builds the file from these) |
| `/api/report/summary?type=weekly&env=all&format=json\|csv\|pdf` | The executive summary digest. `type`: daily, weekly or monthly. `env`: all or a single environment. `format`: json, csv or pdf (a print-ready HTML document) |
| `/api/schedules` | Scheduled-report definitions as JSON (GET, any signed-in user). POST to create or update one, or `{"action":"run","id":…}` to run it now; DELETE `?id=` to remove one (administrators only) |

## Metrics

All IBM i series carry a `system` label.

| Metric | Type | Description |
|---|---|---|
| `ibmi_up` | gauge | 1 if the last collection succeeded |
| `ibmi_cpu_utilization_percent` | gauge | CPU used since the previous collection. Left out (no sample) when there is no reading, such as the first collection after a reconnect |
| `ibmi_jobs_in_system`, `ibmi_active_jobs`, `ibmi_interactive_jobs`, `ibmi_batch_jobs_running`, `ibmi_active_threads` | gauge | Job counts |
| `ibmi_jobs_by_status{status}` | gauge | Active jobs by status (RUN, MSGW, LCKW ...) |
| `ibmi_job_cpu_percent{job,subsystem,type}` | gauge | CPU of the 20 busiest jobs (bounded to keep cardinality low) |
| `ibmi_job_msgw{job,subsystem}`, `ibmi_jobs_msgw` | gauge | Jobs stopped in message wait |
| `ibmi_message_waiting_reply{msgid,job}`, `ibmi_messages_waiting_reply` | gauge | QSYSOPR inquiry messages with no reply |
| `ibmi_system_asp_used_percent`, `ibmi_system_asp_capacity_bytes`, `ibmi_temporary_storage_bytes` | gauge | Storage |
| `ibmi_disk_used_percent`, `ibmi_disk_busy_percent`, `ibmi_disk_capacity_bytes` `{asp,unit,resource}` | gauge | Disk units |
| `ibmi_memory_pool_faults_per_second`, `ibmi_memory_pool_size_bytes` `{pool,pool_id}` | gauge | Memory pools, from `QSYS2.MEMORY_POOL`. Pool 1 is the machine pool |
| `ibmi_interactive_cpu_percent`, `ibmi_interactive_response_seconds` | gauge | CPU used by interactive jobs, and the average interactive response time per transaction, from `ACTIVE_JOB_INFO` |
| `ibmi_subsystem_active`, `ibmi_subsystem_jobs` `{subsystem,library}` | gauge | Subsystems |
| `ibmi_job_queue_waiting`, `ibmi_job_queue_held` `{queue,library}` | gauge | Job queues |
| `lookout_collections_total{result}` | counter | Collections by result |
| `lookout_collection_duration_seconds` | histogram | Time per collection |
| `lookout_query_duration_seconds{query}` | gauge | Time per SQL query, last collection |
| `lookout_last_success_timestamp_seconds` | gauge | Time of the last successful collection |
| `lookout_alerts{alertname,severity,state}` | gauge | Built-in alerts that are pending or firing |
| `lookout_build_info`, `process_*` | gauge | Version and process stats |

## Service level objectives

Lookout for i holds itself to two objectives over a rolling 24 hours:

| SLO | Objective | Measured by |
|---|---|---|
| Availability | 99% of collections succeed | `lookout_collections_total` |
| Speed | 95% of collections finish within 2 s | `lookout_collection_duration_seconds` |

Collector health shows how much of each error budget is left. Prometheus pages on budget burn: `LookoutErrorBudgetFastBurn` (14.4× burn over 5 min and 1 h) and `LookoutErrorBudgetSlowBurn` (6× over 1 h).

## Alerts and runbooks

The dashboard evaluates these rules itself, so alerts work without Prometheus. The same rules are in `ops/prometheus/rules/lookout.rules.yml`. Each rule has to hold for its duration before it fires.

| Alert | Severity | Fires when | For |
|---|---|---|---|
| IBMiDown | critical | Lookout for i cannot read from IBM i | 30 s |
| IBMiInquiryWaiting | critical | An inquiry message in QSYSOPR has no reply | 2 min |
| IBMiSevereMessage | warning | A QSYSOPR message of severity 90 or more arrived in the last 2 hours (repeats of one message ID are one alert) | at once |
| IBMiJobInMSGW | warning | A job is in message wait | 5 min |
| IBMiHighCPU | warning | CPU above 85% | 10 min |
| IBMiASPWarning | warning | System ASP above 80% | 15 min |
| IBMiASPCritical | critical | System ASP above 90% | 5 min |
| IBMiASPFillingFast | warning | Linear forecast passes 95% within 3 days (Prometheus only) | 1 h |
| IBMiDiskUnitFull | warning | A disk unit above 85% | 15 min |
| IBMiDiskUnitBusy | warning | A disk unit above 60% busy | 15 min |
| IBMiJobQueueHeld | warning | A held job queue has jobs waiting | 15 min |
| IBMiSubsystemDown | critical | QUSRWRK, QSYSWRK or QSERVER is not active, or QBATCH or QINTER when QCTL is the controlling subsystem | 2 min |

Alertmanager inhibits every other IBM i alert while `IBMiDown` fires, because their data is stale.

**Changing a limit.** The limits live in `public/js/thresholds.js`; the dashboard, the rules, the reports and the landing page all read them from there. Prometheus and Grafana can't read JavaScript, so change the same number in `ops/prometheus/rules/lookout.rules.yml` and `ops/grafana/dashboards/lookout-ibmi.json` (and their copies in `deploy/helm/lookout/files/`). `npm test` fails until all of them agree.

### IBMiDown
Check that the IBM i is reachable from the Lookout for i host (ping, ports 449, 8476 and 8471, or 9476 and 9471 with TLS), and that the host servers are up (`NETSTAT *CNN`, `STRHOSTSVR *ALL`). Check that the monitor profile is enabled and its password has not expired. Read the Lookout for i log for the ODBC error.

### IBMiInquiryWaiting
Open the message with `WRKMSG QSYSOPR` or in Navigator for i. Read the second-level help (F1) before you answer. If the reply is routine, consider a reply list entry (`WRKRPYLE`).

### IBMiSevereMessage
Open the message with `WRKMSG QSYSOPR` and read its second-level help (F1). Licence messages such as CPF9E7C (grace period expired) and CPF9E7F (usage limit exceeded) mean a product is used beyond its licence: check `WRKLICINF`, then add the licence key with `ADDLICKEY` or call IBM. The alert ends two hours after the last such message.

### IBMiJobInMSGW
Find the job in `WRKACTJOB` and use option 7 to see the message. Answer it, or end the job if it cannot recover. Then fix the cause so the next run does not stop.

### IBMiHighCPU
Sort Active jobs by CPU. Check whether a batch window or a runaway query explains it. Lower the job's priority (`CHGJOB RUNPTY`) or hold it if it is hurting users.

### IBMiASPWarning
Check Storage and capacity to see how fast the ASP is filling. Clean up old spooled files, save files, detached journal receivers and logs (`GO CLEANUP` sets up the automatic cleanup). Plan more disk if growth is steady.

### IBMiASPCritical
Act now. When free space falls below the `QSTGLOWLMT` system value the system takes the `QSTGLOWACN` action, and a full system ASP stops the system. Find the largest objects (`RTVDSKINF`, then `PRTDSKINF`) and save off or delete what is not needed. Save, then delete, journal receivers that are detached and no longer needed (`WRKJRNRCV`).

### IBMiJobQueueHeld
Ask the team why the queue was held: it is often held on purpose for a backup or a change window. Release it with `RLSJOBQ` when it is safe.

### IBMiSubsystemDown
Lookout reads the controlling subsystem from the `QCTLSBSD` system value. When it is QBASE (or QSYS/QBASE is active), QBASE runs batch and interactive work and QBATCH and QINTER are not expected, so they never raise this alert. Install-media copies in QINMEDIA are not listed.

Check QSYSOPR and the history log (`DSPLOG`) for the reason it ended, then start it with `STRSBS SBSD(library/name)`.

## Working on Lookout

Lookout runs with Node.js alone; the development tools are dev dependencies.

```bash
npm install                      # ESLint, TypeScript and Playwright (the optional odbc package too, if it builds)
npm run check                    # ESLint and type checking
npm test                         # unit tests and the server end to end
npx playwright install chromium  # once
npm run test:browser             # every dashboard page in a real browser
```

## CI/CD

`.github/workflows/ci.yml` runs on every push and pull request:

1. **Lint and test:** ESLint, TypeScript type checking of the JavaScript (`npm run check`) and the unit and server tests (`npm test`).
2. **Dashboard in a browser:** every dashboard page in Chromium, served by Lookout and as the static demo, plus the main controls (`npm run test:browser`).
3. **Validate monitoring config:** `promtool check rules` and `check config`, `amtool check-config`, `promtool check metrics` against a running server, the Grafana JSON and `docker compose config`.
4. **Build container image:** multi-stage build with layer caching. Pushes `ghcr.io/kronjuvel1/lookout:latest` and `:sha-…` from `main`.
5. **Deploy demo:** deploys `public/` to Vercel from `main` when the `VERCEL_TOKEN` secret is set.

## Project layout

```
public/            web pages, no build step
  index.html       landing page;  app.html  dashboard;  login.html  sign-in
  css/             base.css (reset and shared defaults), tokens.css (design tokens), app.css (dashboard layout),
                   lookout.css (dashboard and sign-in look, loaded last), landing.css
  js/engine.js     collector engine: history, alert rules, SLOs (shared with the server)
  js/rules.js      alert rules and runbooks
  js/demo.js       demo data and a day of back-filled history
  js/thresholds.js alert limits, in one place;  js/time.js  MIN, HOUR, DAY;  js/ibmi.js  job ids and job types
  js/app.js        dashboard entry: data loading, routing, redraws, sidebar
  js/dashboard/    state.js (page state and page map), chrome.js (sidebar and header), shared.js and model.js
                   (shared pieces and conclusions), incident-ui.js, views/ (one file per sidebar section)
  js/landing.js    landing page;  js/theme.js  appearance
  js/report/       series.js (intervals, days, time zones), xlsx.js (workbook writer), build.js (export layout), summary.js (executive digest), summary-html.js (print-ready report and CSV)
  img/             logo, icons, social preview image
server/
  server.js        wires the parts together; the collection loop and shutdown
  config.js        settings from the environment
  access.js        sign-in and roles (auth.js: password hashes, session cookies)
  collector.js     the live IBM i data source over ODBC: fallbacks, time limits, reconnects
  alertmanager.js  optional Alertmanager client
  notify.js        alert emails: what is set up, the test button; smtp-check.js explains a failed test
  routes.js        the request handler; http.js has security headers, static files and helpers
  queries.js       IBM i SQL and row mapping
  metrics.js       Prometheus exposition
  report.js        /api/report and /api/report/summary: history and the executive digest
  schedules.js     scheduled-report definitions and the in-process generator
  log.js           structured JSON logging
ops/               Prometheus, Alertmanager (start.sh fills in email from .env; templates/ has the email) and Grafana configuration
scripts/           add-user, check-ibmi, sample-report, validate-report.py, sync-alert-text.js (titles and steps
                   into the rule files), watch-lookout.sh (outside check, run on another machine)
test/              unit and server tests; test/browser/ drives the dashboard in Chromium
types/            type-checking help for npm run typecheck (not shipped)
deploy/
  helm/lookout/    Helm chart (files/ holds copies of the rules and dashboard; CI checks they match)
  argocd/          Argo CD app of apps
  environments/    per-environment values and manifests
infra/terraform/   AWS: bootstrap (state), modules, envs/demo
ansible/           office server playbook
docs/              email alerts, cloud walkthrough, ADRs, cost, security controls, game day
```

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `Can't open lib 'IBM i Access ODBC Driver'` | The driver is not installed or is named differently. Install it (see *Live IBM i without Docker*) and check `odbcinst -q -d`. Override the name with `IBMI_CONNECTION_STRING` if it differs. |
| Connection refused / timeout | The IBM i host servers (ports 449, 8476 and 8471) are unreachable. Check the host name, that the partition is up, and any firewall between Lookout for i and the IBM i. Start the host servers on the IBM i with `STRHOSTSVR *ALL` if they are down (the ODBC driver needs the sign-on server as well as the database server). |
| Signed in but most panels are empty | The monitor profile lacks `*JOBCTL` (job queues and job details hidden) or `*USE` on `QSYSOPR`. Run `npm run check-ibmi` to see exactly which queries are refused; Collector health shows the same. |
| `SQL0666 - SQL query exceeds specified limit or threshold` in milliseconds | Not authority. The IBM i refused the query before running it, because a limit set on the IBM i is under the optimizer's estimate for it: the `QQRYTIMLMT` system value, `CHGQRYA QRYTIMLMT` or `QRYSTGLMT` for the job, a `QAQQINI` options file used by the `QZDASOINIT` jobs, or a Query Supervisor threshold. Lookout for i sets no limit itself (earlier versions passed `QUERY_TIMEOUT_MS` to the driver, which could cause this on its own). Check `QQRYTIMLMT` with `SELECT CURRENT_CHARACTER_VALUE, CURRENT_NUMERIC_VALUE FROM QSYS2.SYSTEM_VALUE_INFO WHERE SYSTEM_VALUE_NAME = 'QQRYTIMLMT'`; the `QZDASOINIT` joblog names the limit. |
| Alert emails do not arrive | Open Alerts and press **Send test email**: it says which step fails. See [docs/email-alerts.md](docs/email-alerts.md#when-something-goes-wrong) |
| New alert rules or Caddy settings have no effect after an update | Prometheus, Alertmanager and Caddy read their files only at start. Update with `scripts/update-office.sh`, or restart them: `docker compose -f compose.office.yml restart prometheus alertmanager caddy`. |
| CPU reads 0.0% all the time | Fixed. Earlier versions of Lookout for i asked the IBM i to reset its statistics on every read, and IBM i resets before it measures, so every reading covered no time. Readings from before the upgrade (CPU, job CPU, disk busy, page faults, interactive response) stay wrong in history and in Prometheus. |
| `SQL0204 … in QSYS2 type *FILE not found` | A service is missing on your release. Apply the current Db2 PTF group, or accept that panel staying empty on an older release. |
| The *Running for* column is empty on a live system | `ACTIVE_JOB_INFO` with `DETAILED_INFO => 'WORK'` failed, so Lookout for i fell back to the general columns. Collector health shows why; apply the current Db2 PTF group. |
| The header shows a *Demo* pill against a real IBM i | `IBMI_HOST`/`IBMI_USER`/`IBMI_PASSWORD` are not set, or `DEMO=1` is forcing demo mode. Fill them in (or unset `DEMO`) and restart. |
| Browser warns the certificate is untrusted | With `LOOKOUT_TLS=internal`, Caddy issues its own certificate — install its root (see *Office deployment*), or supply a company certificate. |
| Everyone is signed out after a restart | `SESSION_SECRET` is regenerating each start. Set it to a fixed value (`openssl rand -hex 32`). |

Turn up detail with `LOG_LEVEL=debug`. `npm run check-ibmi` is the fastest way to confirm a live connection and see which services the profile can read.

## Compatibility

Written for IBM i 7.4 and 7.5 with current Db2 PTF groups. Most services also exist on 7.3. If a column is missing on your release, the error appears in the dashboard and in the log.

## License

MIT
