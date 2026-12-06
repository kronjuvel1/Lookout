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
    if names[0] != "Overview" or names[-1] != "All data" or len(names) < 3:
        fail(f"{path}: unexpected sheets {names}")
    days = names[1:-1]
    if len(wb["Overview"]._charts) != 4:
        fail("Overview should have 4 charts")
    if len(wb["All data"]._charts) != 2:
        fail("All data should have 2 charts")
    checked = 0
    for name in days:
        ws, vs = wb[name], wv[name]
        if len(ws._charts) != 4:
            fail(f"{name}: expected 4 charts, found {len(ws._charts)}")
        if ws.freeze_panes != "B5":
            fail(f"{name}: header should be frozen at B5, is {ws.freeze_panes}")
        cpu = []
        for row in vs.iter_rows(min_row=5, values_only=True):
            if not isinstance(row[0], (int, float)) and not hasattr(row[0], "hour"):
                break
            if isinstance(row[1], (int, float)):
                cpu.append(row[1])
        for row in vs.iter_rows(min_row=5):
            if row[0].value == "Average" and cpu:
                checked += 1
                if abs(row[1].value - statistics.mean(cpu)) > 0.051:
                    fail(f"{name}: cached CPU average {row[1].value} != {statistics.mean(cpu):.2f}")
            if row[0].value == "Peak" and cpu:
                checked += 1
                if abs(row[1].value - max(cpu)) > 0.051:
                    fail(f"{name}: cached highest CPU average {row[1].value} != {max(cpu)}")
    ov = wv["Overview"]
    header = None
    for row in ov.iter_rows(values_only=True):
        if row and row[0] == "Date":
            header = row
            continue
        if header and row[0] and row[0] != "Whole period" and isinstance(row[0], str) and row[0][:3] in ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"):
            wd, d, mon = row[0].split()[:3]
            day = f"{wd} {int(d):02d} {mon}"
            if day not in names:
                fail(f"Overview row {row[0]} has no sheet")
            checked += 1
    print(f"ok  {path}: {len(days)} day sheets, {checked} values checked")


for p in sys.argv[1:]:
    check(p)
