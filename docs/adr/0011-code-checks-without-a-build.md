# 0011. Plain ES modules, checked by ESLint and TypeScript, still with no build step

**Status:** Accepted

## Context

The dashboard had grown to one 2,000-line `app.js`, and `server.js` mixed settings, the IBM i connection, the collection loop and every endpoint. The only check was `node --check`, which finds syntax errors and nothing else, and there were no tests for the web server or the dashboard pages. Alert limits were written out in several files, so a change could miss one.

Lookout for i deliberately has no build step: `public/` is served as it is, from the server, Vercel or a file share, and the server runs with Node.js alone.

## Options

| Option | For | Against |
|---|---|---|
| Rewrite in TypeScript with a bundler | Full type safety | A build step for every deployment, and a rewrite of working code |
| A framework for the dashboard | Components, conventions | A large dependency and a rewrite, for pages that work |
| **Split into ES modules; check the JavaScript with ESLint and TypeScript (`checkJs`)** | No build step, the browser loads the modules directly; type checking finds wrong names and arguments; only dev dependencies | Types are inferred, not declared everywhere, so some mistakes still slip through |

## Decision

- The dashboard is split into one module per sidebar section (`public/js/dashboard/views/`) plus its frame and shared parts. The server is split into settings, sign-in, the collector, the Alertmanager client and the routes. The code is moved, not rewritten.
- `npm run check` runs ESLint (recommended rules plus unused names) and `tsc` with `checkJs` and `strict: false`. JSDoc annotates the option objects that inference gets wrong; `types/dom.d.ts` tells the checker that the pages use looked-up elements as HTML elements.
- Alert limits live in `public/js/thresholds.js`. Prometheus and Grafana can't import it, so a test compares their copies with it.
- Tests start the real server on a free port and talk HTTP to it, so they keep passing whatever the files inside `server/` look like. Browser tests (Playwright) open every dashboard page, both served by Lookout and as the static demo.

## Consequences

- Runtime is unchanged: still Node.js alone, the optional `odbc` package and no build. ESLint, TypeScript and Playwright are dev dependencies; the container image installs none of them.
- A view module can import from `app.js` (to redraw), which is a module cycle. It is safe because nothing runs on import, but a new top-level statement in a view must not call into `app.js`.
- Turning on `strict` later is possible file by file with `// @ts-check` comments and more JSDoc.
