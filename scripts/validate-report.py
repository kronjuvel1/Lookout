"""Check an Eye for i workbook the way a careful reader would.

    python3 scripts/validate-report.py reports/lookout-*.xlsx

Opens it with openpyxl, checks the sheets, charts and frozen panes, and recomputes the
cached values that Excel, Numbers and Quick Look show before recalculating.
"""
import statistics
import sys

import openpyxl


def fail(msg):
    print(f"FAIL {msg}")
    sys.exit(1)


def check(path):
    wb = openpyxl.load_workbook(path)
    wv = openpyxl.load_workbook(path, data_only=True)
    names = wb.sheetnames
    if names[0] != "Summary" or len(names) < 2:
        fail(f"{path}: unexpected sheets {names}")
    days = names[1:]
    if len(wb["Summary"]._charts) != 4:
        fail("Summary should have 4 charts, one per table")
    checked = 0
    cpu_by_day = {}
    for name in days:
        ws, vs = wb[name], wv[name]
        if len(ws._charts) != 4:
            fail(f"{name}: expected 4 charts (CPU, machine pool, user pools, disk), found {len(ws._charts)}")
        if ws.freeze_panes != "B5":
            fail(f"{name}: header should be frozen at B5, is {ws.freeze_panes}")
        cpu = [row[1] for row in vs.iter_rows(min_row=5, values_only=True) if isinstance(row[1], (int, float))]
        cpu_by_day[name] = cpu
    # The CPU table comes first on the Summary: each date row's cached average and peak must match its day sheet.
    sv = wv["Summary"]
    in_cpu = False
    for row in sv.iter_rows(values_only=True):
        if row[0] == "CPU utilization (%)":
            in_cpu = True
            continue
        if not in_cpu or row[0] in (None, "Date"):
            continue
        if row[0] == "Daily average":
            break
        wd, d, mon = row[0].split()[:3]
        day = f"{wd} {int(d):02d} {mon}"
        if day not in names:
            fail(f"Summary row {row[0]} has no sheet")
        cpu = cpu_by_day[day]
        if cpu:
            if abs(row[1] - statistics.mean(cpu)) > 0.051:
                fail(f"{day}: cached CPU average {row[1]} != {statistics.mean(cpu):.2f}")
            if abs(row[2] - max(cpu)) > 0.051:
                fail(f"{day}: cached CPU peak {row[2]} != {max(cpu)}")
            checked += 2
    if not checked:
        fail("no Summary values checked")
    print(f"ok  {path}: {len(days)} day sheets, {checked} values checked")


for p in sys.argv[1:]:
    check(p)
