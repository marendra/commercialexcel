#!/usr/bin/env python3
"""Inspect Weekly Data Nominasi Excel layout (row 2 headers, sample rows)."""
import json
import sys
from pathlib import Path

import openpyxl

XLSX = Path(__file__).resolve().parents[1] / (
    "Weekly Data Nominasi dan Realisasi update Juli 2026.xlsx"
)


def cell_str(v):
    if v is None:
        return ""
    return str(v).strip()


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else XLSX
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    out = {"filename": path.name, "sheets": []}
    for sn in wb.sheetnames:
        ws = wb[sn]
        rows = list(ws.iter_rows(min_row=1, max_row=8, values_only=True))
        row2 = [cell_str(c) for c in (rows[1] if len(rows) > 1 else [])]
        row1 = [cell_str(c) for c in (rows[0] if rows else [])]
        # first data column often A = date; sample row 3-6
        samples = []
        for i, row in enumerate(rows[2:6], start=3):
            samples.append({"row": i, "values": [cell_str(c) for c in row[:25]]})
        out["sheets"].append(
            {
                "name": sn,
                "row1_preview": row1[:20],
                "row2_headers": row2,
                "sample_rows": samples,
            }
        )
    wb.close()
    print(json.dumps(out, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
