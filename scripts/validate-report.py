"""Check an Lookout for i workbook the way a careful reader would.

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


def blocks(vs, col):
    """Day blocks on a data sheet: the date sits in column A on the first row of each day."""
    out, cur = [], None
    for row in vs.iter_rows(min_row=5):
        if row[1].value is None:
            break
        if row[0].value is not None:
            cur = []
            out.append(cur)
        v = row[col - 1].value
        if isinstance(v, (int, float)):
            cur.append(v)
    return out


def check(path):
    wb = openpyxl.load_workbook(path)
    wv = openpyxl.load_workbook(path, data_only=True)
    if wb.sheetnames != ["Summary", "CPU", "Memory", "Disk"]:
        fail(f"{path}: unexpected sheets {wb.sheetnames}")
    if len(wb["Summary"]._charts) != 3:
        fail("Summary should have 3 charts: CPU, memory and disk")
    for name, heads in (("CPU", ["Date", "Time", "Total (%)", "Interactive (%)", "Response time (sec)"]),
                        ("Memory", ["Date", "Time", "Machine pool (faults/sec)", "User pools (faults/sec)", "Response time (sec)"]),
                        ("Disk", ["Date", "Time", "Disk utilization (%)", "Response time (sec)"])):
        ws = wb[name]
        if len(ws._charts) != 1:
            fail(f"{name}: expected 1 chart, found {len(ws._charts)}")
        if ws.freeze_panes != "C5":
            fail(f"{name}: header should be frozen at C5, is {ws.freeze_panes}")
        got = [c.value for c in ws[4]][: len(heads)]
        if got != heads:
            fail(f"{name}: headers {got} != {heads}")
    cpu = blocks(wv["CPU"], 3)
    checked = 0
    sv = wv["Summary"]
    in_cpu, day = False, 0
    for row in sv.iter_rows(values_only=True):
        if row[0] == "CPU utilization (%)":
            in_cpu = True
            continue
        if not in_cpu or row[0] in (None, "Date"):
            continue
        if row[0] == "Daily average":
            break
        xs = cpu[day]
        day += 1
        if not xs:
            continue
        want = (statistics.mean(xs), sum(x * x for x in xs) / sum(xs), max(xs))
        for got, exp, label in zip(row[1:4], want, ("average", "wavg", "peak")):
            if abs(got - exp) > 0.051:
                fail(f"{row[0]}: cached CPU {label} {got} != {exp:.2f}")
            checked += 1
    if day != len(cpu) or not checked:
        fail(f"Summary has {day} CPU rows for {len(cpu)} days")
    print(f"ok  {path}: {len(cpu)} days, {checked} values checked")


for p in sys.argv[1:]:
    check(p)
