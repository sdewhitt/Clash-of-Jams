"""Fabricated-run detection (user story #88). Pure and deterministic; no Firebase.

A person playing a real instrument never lands every note on the same offset from the beat:
their timing deltas spread out by tens of milliseconds. A run written by a script usually
has almost no spread. So a run is flagged when enough notes were matched and the spread
(population standard deviation) of their timing deltas is below JITTER_MS.

Subtracting the mean is what makes this robust to a constant latency offset: a player who is
consistently 40 ms late still has normal spread.

This only catches naive fabrication; a script that adds human-like noise gets through.
"""

from dataclasses import dataclass
from statistics import pstdev

# Runs with fewer matched notes than this are never flagged: too little evidence.
MIN_NOTES = 20
# Spread below this is treated as machine-perfect. Provisional: to be tuned on real human
# runs (story #88 task 4) against the <=10/500 false-positive target.
JITTER_MS = 5.0


@dataclass(frozen=True)
class TimingCheck:
    flagged: bool
    matched_notes: int
    jitter_ms: float  # 0.0 when fewer than two notes were matched


def check_timing(note_results: list[dict]) -> TimingCheck:
    deltas = [_delta(r) for r in note_results if r["verdict"] != "missed"]
    jitter = pstdev(deltas) if len(deltas) >= 2 else 0.0
    return TimingCheck(
        flagged=len(deltas) >= MIN_NOTES and jitter < JITTER_MS,
        matched_notes=len(deltas),
        jitter_ms=jitter,
    )


def _delta(result: dict) -> float:
    """A missing or non-numeric delta counts as 0 ms: no timing evidence of a person playing."""
    value = result.get("timingDeltaMs")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value)
