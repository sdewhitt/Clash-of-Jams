"""User story #88: the fabricated-run detector and the fake-run factory."""

import random

from algs.anticheat import JITTER_MS, MIN_NOTES, check_timing
from algs.anticheat_fixtures import make_fake_note_results, make_fake_run


def human_note_results(note_count: int, spread_ms: float = 25.0, seed: int = 0) -> list[dict]:
    """Hits with person-sized timing spread around a constant 30 ms latency."""
    rng = random.Random(seed)
    return [
        {
            "expectedNoteIndex": i,
            "verdict": "hit",
            "timingDeltaMs": round(30 + rng.gauss(0, spread_ms), 2),
            "centsDeviation": 0.0,
        }
        for i in range(note_count)
    ]


def test_a_perfect_run_is_flagged() -> None:
    check = check_timing(make_fake_note_results(32))
    assert check.flagged
    assert check.jitter_ms == 0


def test_a_near_perfect_run_is_flagged() -> None:
    for seed in range(20):
        assert check_timing(make_fake_note_results(32, noise_ms=3.0, seed=seed)).flagged


def test_a_very_short_run_is_not_flagged() -> None:
    check = check_timing(make_fake_note_results(MIN_NOTES - 1))
    assert not check.flagged
    assert check.matched_notes == MIN_NOTES - 1


def test_human_timing_is_not_flagged() -> None:
    for seed in range(20):
        assert not check_timing(human_note_results(32, seed=seed)).flagged


def test_a_constant_offset_is_still_machine_perfect() -> None:
    results = make_fake_note_results(32)
    for result in results:
        result["timingDeltaMs"] = 40.0
    assert check_timing(results).flagged


def test_missed_notes_do_not_count() -> None:
    results = human_note_results(MIN_NOTES) + [
        {"expectedNoteIndex": 99, "verdict": "missed", "timingDeltaMs": 0, "centsDeviation": 0}
    ] * 10
    assert check_timing(results).matched_notes == MIN_NOTES


def test_missing_timing_counts_as_no_spread() -> None:
    results = [{"expectedNoteIndex": i, "verdict": "hit"} for i in range(MIN_NOTES)]
    assert check_timing(results).flagged


def test_spread_at_the_threshold_is_not_flagged() -> None:
    # Alternating +/-JITTER_MS has a population standard deviation of exactly JITTER_MS.
    results = make_fake_note_results(MIN_NOTES)
    for i, result in enumerate(results):
        result["timingDeltaMs"] = JITTER_MS if i % 2 else -JITTER_MS
    assert not check_timing(results).flagged


def test_the_factory_is_deterministic() -> None:
    assert make_fake_note_results(32, 3.0, seed=7) == make_fake_note_results(32, 3.0, seed=7)
    assert make_fake_note_results(32, 3.0, seed=7) != make_fake_note_results(32, 3.0, seed=8)


def test_fake_runs_follow_the_chart() -> None:
    version = {"chart": {"parts": [{"partId": "lead", "notes": [{"index": 5}, {"index": 9}]}]}}
    run = make_fake_run(version, part_id="lead", uid="u1")
    indexes = [r["expectedNoteIndex"] for r in run["breakdown"]["noteResults"]]
    assert indexes == [5, 9]
    assert run["finalScore"] == 100_000
    assert run["validation"] == "pending"
