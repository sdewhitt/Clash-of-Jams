"""Fail when backend line coverage drops below a target.

coverage.py's own fail_under checks one combined line+branch number when branch
coverage is on. Story #85's target is *line* coverage, so this reads the JSON
report and checks lines alone, while still reporting branches alongside.

Usage (from backend/):
    pytest --cov --cov-report=json
    python scripts/check_coverage.py coverage.json --min-line 75
"""

import argparse
import json
import sys
from pathlib import Path


def line_percent(totals: dict) -> float:
    if totals["num_statements"] == 0:
        return 100.0
    return 100 * totals["covered_lines"] / totals["num_statements"]


def branch_percent(totals: dict) -> float:
    if totals.get("num_branches", 0) == 0:
        return 100.0
    return 100 * totals["covered_branches"] / totals["num_branches"]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path, help="coverage JSON report")
    parser.add_argument("--min-line", type=float, required=True, help="minimum line coverage %%")
    args = parser.parse_args(argv)

    totals = json.loads(args.report.read_text())["totals"]
    line = line_percent(totals)
    branch = branch_percent(totals)

    print(f"Line coverage:   {line:.1f}% (target {args.min_line:.1f}%)")
    print(f"Branch coverage: {branch:.1f}%")

    if line < args.min_line:
        print(f"FAIL: line coverage {line:.1f}% is below {args.min_line:.1f}%")
        return 1
    print("PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())