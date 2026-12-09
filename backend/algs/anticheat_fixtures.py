"""Test-only factory for fabricated runs (user story #88).

Builds the kind of run a cheater would write straight to runs/{runId}: every note hit, in
tune, and within a few milliseconds of the beat. The run is internally consistent, so it
passes check_run and only the timing check in algs.anticheat can catch it. Seeded, so the
same arguments always give the same run.
"""

import random

MAX_SCORE = 100_000


def make_fake_note_results(note_count: int, noise_ms: float = 0.0, seed: int = 0) -> list[dict]:
    """All-hit note results whose timing deltas are uniform in [-noise_ms, noise_ms]."""
    rng = random.Random(seed)
    return [
        {
            "expectedNoteIndex": index,
            "verdict": "hit",
            "timingDeltaMs": round(rng.uniform(-noise_ms, noise_ms), 2),
            "centsDeviation": 0.0,
        }
        for index in range(note_count)
    ]


def make_fake_run(
    version: dict,
    *,
    part_id: str,
    uid: str,
    run_id: str = "run1",
    scenario_id: str = "s1",
    version_id: str = "v1",
    noise_ms: float = 0.0,
    seed: int = 0,
) -> dict:
    """A pending, perfect-score run on one part of a scenario version."""
    part = next(p for p in version["chart"]["parts"] if p["partId"] == part_id)
    results = make_fake_note_results(len(part["notes"]), noise_ms, seed)
    for result, note in zip(results, part["notes"], strict=True):
        result["expectedNoteIndex"] = note["index"]
    return {
        "id": run_id,
        "userUid": uid,
        "scenarioId": scenario_id,
        "scenarioVersionId": version_id,
        "partId": part_id,
        "speedMultiplier": 1,
        "validation": "pending",
        "finalScore": MAX_SCORE,
        "breakdown": {
            "pitchAccuracy": 100.0,
            "rhythmAccuracy": 100.0,
            "completeness": 100.0,
            "notesHit": len(results),
            "notesMissed": 0,
            "extraNotes": 0,
            "noteResults": results,
        },
    }
