# 0010. Reports: one dependency-free workbook writer, history from Prometheus

**Status:** Accepted

## Context

Operators and managers ask for "how did the system do last week" as a spreadsheet: a summary, a sheet per day with a chart, and the numbers behind it, the way IBM i performance reports have long been shared. Lookout for i needs to produce that from the dashboard, including on the static demo where there is no server, and from the server for scripts.

## Options

| Option | For | Against |
|---|---|---|
| A spreadsheet library (ExcelJS, SheetJS) | Mature | Neither writes native Excel charts in its free version; a second copy in the browser; Lookout for i has no runtime dependencies today |
| Render charts as images into the workbook | Any library can embed a PNG | Charts stop being charts: no hover, no editing, no recalculation |
| **Write the XLSX ourselves** | Native charts, formulas and conditional formatting; one ES module for browser and server; about 400 lines | We own correctness of the file format |

## Decision

`public/js/report/xlsx.js` writes the ZIP container and the spreadsheet, drawing and chart XML directly, in the element order the OOXML schema requires. Compression uses the platform (CompressionStream in browsers, zlib in Node). `build.js` lays out the Lookout for i report; `series.js` turns raw samples into intervals and whole local days (time zone and daylight-saving aware).

Formulas are written with their computed values cached, so viewers that do not recalculate (Quick Look, some previewers) still show the right numbers, and Excel recalculates on open.

History comes from Prometheus when `PROMETHEUS_URL` is set, queried at exactly the report interval, because Prometheus is already Lookout for i's long-term store (ADR 0001). Without it, reports use the last 24 hours in memory and say so.

## Consequences

- CI generates workbooks for two time zones and intervals, opens them with openpyxl, checks sheets, charts and frozen panes, and recomputes the cached values. LibreOffice renders them identically during development.
- Limits keep files reasonable: 92 days (sheets) and 20,000 rows. Thirty days at five minutes is about 2 MB and builds in about a second in a browser.
- If a future need goes beyond what the writer supports (pivot tables, images), revisit a library for the server side only.
