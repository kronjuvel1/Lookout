# Lookout

Lookout is a browser dashboard for IBM i. It shows the system the way an operator thinks about it: CPU, the jobs using it, messages waiting for a reply in QSYSOPR, storage, and subsystems and job queues.

It reads everything from **IBM i SQL services** (`QSYS2.*`) over ODBC. It only reads data and never changes anything on the system.

## What it shows

| View | What you see | IBM i source |
|---|---|---|
| Overview | Live CPU trace, things that need attention, job counts, system ASP, subsystems | `QSYS2.SYSTEM_STATUS` and all of the below |
| Active jobs | Sortable, searchable job list (WRKACTJOB in a browser). Jobs in MSGW are highlighted | `QSYS2.ACTIVE_JOB_INFO` |
| Operator messages | Inquiry messages with no reply yet, then recent QSYSOPR messages | `QSYS2.MESSAGE_QUEUE_INFO` |
| Storage | System ASP use against thresholds, plus every disk unit's fill and busy % | `QSYS2.SYSDISKSTAT` |
| Subsystems and queues | Subsystem status and job counts, held job queues with waiting jobs | `QSYS2.SUBSYSTEM_INFO`, `QSYS2.JOB_QUEUE_INFO` |

**Needs attention** brings the problems an operator would otherwise find with several 5250 commands into one list: unanswered inquiry messages, jobs stuck in MSGW, CPU or ASP over a threshold, full disk units, and held job queues that have jobs waiting.

## Run it

You need Node.js 20.6 or later.

### Demo mode (no IBM i needed)

```bash
npm start
# open http://127.0.0.1:8080
```

With no IBM i settings, the server makes realistic demo data. You can also host just the `public/` folder on any static host, such as GitHub Pages: the page finds no API and creates the demo data in the browser.

### Live mode

1. Install the **IBM i Access ODBC driver** on the machine that runs the server. It is part of IBM i Access Client Solutions, and packages exist for Linux, Windows and macOS.
2. Install the Node ODBC binding: `npm install odbc`
3. Copy `.env.example` to `.env` and fill in your host, user and password.
4. Start it: `npm run live`

#### User profile

Create a profile just for the monitor. It needs:

- `*JOBCTL` special authority, so it can see every active job
- `*USE` on the `QSYSOPR` message queue

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `IBMI_HOST` | | Host name or IP address of the IBM i |
| `IBMI_USER`, `IBMI_PASSWORD` | | Monitor user profile |
| `IBMI_CONNECTION_STRING` | | Use instead of the three above, for example `DSN=PROD01;UID=...;PWD=...` |
| `PORT` | `8080` | HTTP port |
| `BIND` | `127.0.0.1` | Set to `0.0.0.0` to allow other machines to connect |
| `MIN_INTERVAL_MS` | `2000` | Shortest gap between IBM i queries, however many browsers are open |
| `DEMO` | | Set to `1` to force demo data |

Thresholds for CPU, ASP and disk units are at the top of `public/app.js` (`THRESHOLDS`).

## How it works

```
browser (public/)  ── GET /api/snapshot every 2–60 s ──▶  server/server.js
                                                          │  caches for MIN_INTERVAL_MS
                                                          ▼
                                                 server/queries.js ── ODBC ──▶ IBM i SQL services
```

- `server/server.js` uses only Node's built-in `http` module. It serves the page and one JSON endpoint, `/api/snapshot`, and keeps the CPU history for the chart.
- `server/queries.js` holds the SQL and maps the rows into the JSON shape the page uses.
- `public/demo.js` makes demo data in exactly the same shape.
- `public/app.js` draws the page. The charts are plain SVG, with no chart library and no build step.

The CPU and per-job CPU figures use `RESET_STATISTICS => 'YES'`. Each figure covers the time since the previous refresh, as in WRKSYSSTS and WRKACTJOB after F10.

## Security notes

- By default the server listens on `127.0.0.1` only. If you open it up with `BIND=0.0.0.0`, put it behind a reverse proxy that requires a sign-in. The page itself has no login.
- Keep `.env` out of Git (it is in `.gitignore`).
- The monitor profile needs no `*ALLOBJ` and should not have it.

## Compatibility

Written for IBM i 7.4 and 7.5 with current Db2 PTF groups. Most services also exist on 7.3. If a column is missing on your release, the error appears in the dashboard banner and in the server log.

## Ideas for next steps

- Reply to inquiry messages from the browser
- Hold, release or end jobs, with a confirmation step
- Watch more than one partition
- Alerts sent to email, Teams or Slack
- Keep history in a database for trend charts

## License

MIT
