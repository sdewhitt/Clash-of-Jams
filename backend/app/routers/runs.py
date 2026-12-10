"""
Run validation: the server-side half of submitting a run.

The browser scores a performance and writes runs/{runId} itself, which firestore.rules only
allow with validation == 'pending'. This router is what moves a run on from there: it checks
the run against the scenario version it claims to be on, then marks it 'accepted' or
'rejected'. Leaderboards only read accepted runs.

The audio never leaves the browser, so the server can confirm a run is coherent and points
at a real chart, not that it was played. On top of that, a consistent run whose timing is too
precise for a person (algs.anticheat, user story #88) is rejected and its player is banned
automatically; the ban shows in the admin dashboard's history, where an admin can lift it.
"""

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status

from algs.anticheat import TimingCheck, check_timing
from app.dependencies import CurrentUserDep
from app.firebase import firestore, get_firestore_client
from app.schemas import ADMIN_ROLES, ModerationKind, RunValidation, RunValidationResult
from app.services import moderation

router = APIRouter(prefix="/runs", tags=["runs"])

# Scores are rounded to two decimals client-side, so recomputed values can differ slightly.
SCORE_TOLERANCE = 0.02
# Mirrors MIN_SPEED and MAX_SPEED in frontend/src/lib/play/speed.ts.
MIN_SPEED = 0.3
MAX_SPEED = 3.0
# Mirrors MAX_SCORE in frontend/src/scoring/score.ts: finalScore is on a 0-100,000 scale,
# while the breakdown accuracies stay 0-100.
MAX_SCORE = 100_000

# Mirrors DEFAULT_SCORING_RULES in frontend/src/lib/schema/collections.ts.
DEFAULT_WEIGHTS = {"pitchWeight": 0.4, "rhythmWeight": 0.4, "completenessWeight": 0.2}

FABRICATED = "Timing too precise for a live performance."
FABRICATED_AND_BANNED = (
    FABRICATED + " Your account has been banned. Contact an admin if you think this is a mistake."
)


def check_run(run: dict, version: dict | None) -> str | None:
    """Return why a run cannot be accepted, or None if it is consistent with its version."""
    if version is None:
        return "Scenario version not found"
    try:
        return _check_against_version(run, version)
    except (KeyError, TypeError, AttributeError):
        return "Run is malformed"


def _check_against_version(run: dict, version: dict) -> str | None:
    parts = version["chart"]["parts"]
    part = next((p for p in parts if p["partId"] == run["partId"]), None)
    if part is None:
        return "Part is not in this scenario version"

    expected = {note["index"] for note in part["notes"]}
    if not expected:
        return "Part has no notes"

    if not MIN_SPEED <= run["speedMultiplier"] <= MAX_SPEED:
        return "Speed multiplier is out of range"

    breakdown = run["breakdown"]
    results = breakdown["noteResults"]
    if len(results) != len(expected) or {r["expectedNoteIndex"] for r in results} != expected:
        return "Note results do not match the chart"

    verdicts = [r["verdict"] for r in results]
    missed = verdicts.count("missed")
    if (
        breakdown["notesMissed"] != missed
        or breakdown["notesHit"] != verdicts.count("hit")
        or breakdown["extraNotes"] < 0
    ):
        return "Note counts do not match the note results"

    pitch = breakdown["pitchAccuracy"]
    rhythm = breakdown["rhythmAccuracy"]
    completeness = breakdown["completeness"]
    if not all(0 <= value <= 100 for value in (pitch, rhythm, completeness)):
        return "Accuracy is out of range"

    total = len(expected)
    if abs(completeness - (total - missed) / total * 100) > SCORE_TOLERANCE:
        return "Completeness does not match the note results"
    # Only matched notes earn pitch or rhythm credit.
    if max(pitch, rhythm) > completeness + SCORE_TOLERANCE:
        return "Accuracy exceeds completeness"

    rules = {**DEFAULT_WEIGHTS, **(version.get("scoringRules") or {})}
    weights = (rules["pitchWeight"], rules["rhythmWeight"], rules["completenessWeight"])
    if sum(weights) <= 0:
        return "Scenario version has no scoring weights"
    final = sum(v * w for v, w in zip((pitch, rhythm, completeness), weights, strict=True))
    expected_score = final / sum(weights) / 100 * MAX_SCORE
    if abs(run["finalScore"] - expected_score) > SCORE_TOLERANCE / 100 * MAX_SCORE:
        return "Final score does not match the breakdown"

    return None


@router.post("/{run_id}/validate", response_model=RunValidationResult)
def validate_run(run_id: str, user: CurrentUserDep) -> RunValidationResult:
    """Accept or reject the caller's pending run. Already-decided runs are returned as is."""
    db = get_firestore_client()
    run_ref = db.collection("runs").document(run_id)
    snapshot = run_ref.get()
    if not snapshot.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    run = snapshot.to_dict()
    if run.get("userUid") != user.uid:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not your run")

    if run.get("validation") != RunValidation.PENDING:
        return RunValidationResult(run_id=run_id, validation=run["validation"])

    scenario_id = run.get("scenarioId")
    version_id = run.get("scenarioVersionId")
    scenario_ref = None
    version = None
    # Ids come from the client; an empty one or one with a slash is not a document path.
    if _is_document_id(scenario_id) and _is_document_id(version_id):
        scenario_ref = db.collection("scenarios").document(scenario_id)
        version_ref = scenario_ref.collection("versions").document(version_id)
        # One batched read for both, not two round trips (story #68).
        snapshots = {snap.reference.path: snap for snap in db.get_all([scenario_ref, version_ref])}
        if snapshots[scenario_ref.path].exists and snapshots[version_ref.path].exists:
            version = snapshots[version_ref.path].to_dict()

    reason = check_run(run, version)
    timing = None
    if reason is None:
        timing = check_timing(run["breakdown"]["noteResults"])
        if timing.flagged:
            reason = FABRICATED
    validation = RunValidation.REJECTED if reason else RunValidation.ACCEPTED

    batch = db.batch()
    batch.update(run_ref, {"validation": validation.value})
    if validation is RunValidation.ACCEPTED:
        batch.update(scenario_ref, {"playCount": firestore.Increment(1)})
    banned = timing is not None and timing.flagged and _queue_ban(
        db, batch, user.uid, run_id, timing
    )
    batch.commit()
    # After the commit, so the isBanned flag an admin unbans from always exists.
    if banned:
        moderation.set_sign_in_disabled(user.uid, True)
        reason = FABRICATED_AND_BANNED

    return RunValidationResult(run_id=run_id, validation=validation, reason=reason)


def _queue_ban(db, batch, uid: str, run_id: str, timing: TimingCheck) -> bool:
    """Add an automatic ban to the batch. False for staff, as in the admin API, or no profile."""
    user_ref = db.collection("users").document(uid)
    snapshot = user_ref.get()
    profile = snapshot.to_dict() if snapshot.exists else None
    if profile is None or profile.get("isBanned") or profile.get("role") in ADMIN_ROLES:
        return False

    now = datetime.now(UTC)
    action_id = f"anticheat-{run_id}"
    batch.update(user_ref, {"isBanned": True, "updatedAt": now})
    batch.set(
        db.collection("moderationActions").document(action_id),
        {
            "id": action_id,
            "moderatorUid": moderation.SYSTEM_MODERATOR,
            "reportId": None,
            "targetType": "user",
            "targetId": uid,
            "action": ModerationKind.BAN.value,
            "notes": (
                f"Automatic: run {run_id} had {timing.jitter_ms:.2f} ms timing spread over "
                f"{timing.matched_notes} notes."
            ),
            "createdAt": now,
        },
    )
    return True


def _is_document_id(value: object) -> bool:
    return isinstance(value, str) and value != "" and "/" not in value
