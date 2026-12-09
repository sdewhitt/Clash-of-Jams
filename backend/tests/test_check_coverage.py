"""The CI coverage gate (scripts/check_coverage.py) passes or fails on line coverage alone."""

import json
from pathlib import Path

import pytest

from scripts.check_coverage import main


def write_report(
    tmp_path: Path,
    *,
    covered_lines: int,
    num_statements: int,
    covered_branches: int = 0,
    num_branches: int = 0,
) -> str:
    report = tmp_path / "coverage.json"
    totals = {
        "covered_lines": covered_lines,
        "num_statements": num_statements,
        "covered_branches": covered_branches,
        "num_branches": num_branches,
    }
    report.write_text(json.dumps({"totals": totals}))
    return str(report)


@pytest.mark.parametrize(
    ("covered_lines", "expected_exit"),
    [(84, 1), (85, 0), (90, 0)],
    ids=["below-target-fails", "at-target-passes", "above-target-passes"],
)
def test_gate_compares_line_coverage_to_target(tmp_path, capsys, covered_lines, expected_exit):
    report = write_report(tmp_path, covered_lines=covered_lines, num_statements=100)

    assert main([report, "--min-line", "85"]) == expected_exit
    assert ("FAIL" in capsys.readouterr().out) == (expected_exit == 1)


def test_low_branch_coverage_is_reported_but_does_not_fail_the_gate(tmp_path, capsys):
    report = write_report(
        tmp_path, covered_lines=90, num_statements=100, covered_branches=10, num_branches=100
    )

    assert main([report, "--min-line", "85"]) == 0
    assert "Branch coverage: 10.0%" in capsys.readouterr().out


def test_empty_report_does_not_divide_by_zero(tmp_path):
    report = write_report(tmp_path, covered_lines=0, num_statements=0)

    assert main([report, "--min-line", "85"]) == 0