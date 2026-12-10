"""Router for the history of previously played scenarios."""

from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, status
from google.cloud.firestore_v1.base_query import FieldFilter

from app.dependencies import CurrentUserDep
from app.firebase import firestore, get_firestore_client
from app.routers.leaderboards import _as_utc
from app.schemas import (
    Instrument,
    PlayedScenario,
    PlayHistoryEntry,
    PlayHistoryResponse,
    RunValidation,
    ScenarioAttempt,
    ScenarioScoreHistory,
    ScenarioScoreStats,
    ScoreSummary,
    ScoreTrendPoint,
    ScoreTrends,
    Visibility,
)

router = APIRouter(prefix="/history", tags=["history"])
db = get_firestore_client()

PUBLIC_ACTIVITY_LIMIT = 10


@router.get("/public/{uid}")
def get_public_activity(uid: str):
    profile = db.collection("publicProfile").document(uid).get()

    if not profile.exists or profile.to_dict().get("publicHistory") is not True:
        raise HTTPException(status_code=404, detail="Public activity is unavailable")

    runs = db.collection("runs").where(filter=FieldFilter("userUid", "==", uid))
    solo_runs = [
        (snapshot.id, run)
        for snapshot in runs.stream()
        if not (run := snapshot.to_dict()).get("matchId")
        and run.get("validation") == RunValidation.ACCEPTED
    ]

    completed_matches = (
        db.collection("matches")
        .where(filter=FieldFilter("participantUids", "array_contains", uid))
        .where(filter=FieldFilter("state", "==", "complete"))
        .order_by("endedAt", direction=firestore.Query.DESCENDING)
    )
    matches = list(completed_matches.stream())

    # Every scenario title in one batched read, not one round trip per run or match (story #68).
    scenario_ids = {run["scenarioId"] for _, run in solo_runs}
    scenario_ids |= {match.to_dict()["scenarioId"] for match in matches}
    titles = _public_titles(scenario_ids)

    entries = []
    for run_id, run in solo_runs:
        title = titles.get(run["scenarioId"])
        if title is None:
            continue
        entries.append({
            "id": f"run:{run_id}",
            "kind": "solo",
            "scenarioTitle": title,
            "instrument": run["instrument"],
            "playedAt": run["playedAt"],
            "score": run["finalScore"],
        })

    candidates = [
        match for match in matches
        if titles.get(match.to_dict()["scenarioId"]) is not None
        and match.to_dict().get("matchmaking", {}).get("instrument")
    ]
    entries.extend(_public_match_entries(candidates, uid, titles))

    entries.sort(key=lambda entry: (entry["playedAt"], entry["id"]), reverse=True)
    return {"entries": entries[:PUBLIC_ACTIVITY_LIMIT]}


def _public_titles(scenario_ids: set[str]) -> dict[str, str]:
    """Titles of the public scenarios among scenario_ids."""
    refs = [db.collection("scenarios").document(sid) for sid in scenario_ids if "/" not in sid]
    titles = {}
    for snapshot in db.get_all(refs) if refs else []:
        scenario = snapshot.to_dict() or {}
        if scenario.get("visibility") == Visibility.PUBLIC:
            titles[snapshot.id] = scenario.get("title")
    return titles


def _public_match_entries(matches: list, uid: str, titles: dict[str, str]) -> list[dict]:
    """Up to PUBLIC_ACTIVITY_LIMIT finished matches, newest first.

    The caller's participant documents are read a page at a time in one batch each, rather
    than one round trip per match; the first page nearly always fills the list.
    """
    entries = []
    for page_start in range(0, len(matches), PUBLIC_ACTIVITY_LIMIT):
        page = matches[page_start:page_start + PUBLIC_ACTIVITY_LIMIT]
        refs = [match.reference.collection("participants").document(uid) for match in page]
        participants = {snap.reference.path: snap.to_dict() for snap in db.get_all(refs)}
        for match, ref in zip(page, refs, strict=True):
            participant = participants.get(ref.path)
            if participant is None:
                continue
            outcome = participant.get("outcome")
            score = participant.get("finalScore")
            if outcome is None or score is None:
                continue
            data = match.to_dict()
            entries.append({
                "id": f"match:{match.id}",
                "kind": "multiplayer",
                "scenarioTitle": titles[data["scenarioId"]],
                "instrument": data["matchmaking"]["instrument"],
                "playedAt": data["endedAt"],
                "score": score,
                "outcome": outcome,
            })
            if len(entries) == PUBLIC_ACTIVITY_LIMIT:
                return entries
    return entries

@router.get("", response_model=PlayHistoryResponse)
def get_play_history(
    user: CurrentUserDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    before: datetime | None = None
) -> PlayHistoryResponse:
    """history of runs, sorted by newest"""
    query = db.collection("runs").where(filter=FieldFilter("userUid", "==", user.uid))
    if before is not None:
        query = query.where(filter=FieldFilter("playedAt", "<", _as_utc(before)))
    docs = (
        query.order_by("playedAt", direction=firestore.Query.DESCENDING)
        .limit(limit + 1)
        .stream()
    )

    runs = [{**doc.to_dict(), "id": doc.id} for doc in docs]
    has_more = len(runs) > limit
    runs = runs[:limit]

    scenario_ids = {run["scenarioId"] for run in runs if "/" not in run["scenarioId"]}
    refs = [db.collection("scenarios").document(scenario_id) for scenario_id in scenario_ids]
    scenarios = {snap.id: snap.to_dict() for snap in db.get_all(refs) if snap.exists}

    entries = [_to_entry(run, scenarios.get(run["scenarioId"]), user.uid) for run in runs]
    return PlayHistoryResponse(
        entries=entries,
        next_before=entries[-1].played_at if has_more else None,
    )

@router.get("/matches")
def get_recent_matches(
    user: CurrentUserDep,
    instrument: Instrument | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
):
    matches = (
        db.collection("matches")
        .where(filter=FieldFilter("participantUids", "array_contains", user.uid))
        .where(filter=FieldFilter("state", "==", "complete"))
    )

    if instrument is not None:
        matches = matches.where(
            filter=FieldFilter("matchmaking.instrument", "==", instrument.value)
        )

    matches = matches.order_by("endedAt", direction=firestore.Query.DESCENDING).limit(limit)

    # Both players' participant documents for every match in one batched read, rather than
    # a query per match (story #68).
    pairs = []
    for match in matches.stream():
        data = match.to_dict()
        opponent_uid = next(
            (uid for uid in data["participantUids"] if uid != user.uid),
            None,
        )
        if opponent_uid is None:
            continue
        participants = match.reference.collection("participants")
        pairs.append((match, participants.document(user.uid), participants.document(opponent_uid)))

    refs = [ref for _, own_ref, opponent_ref in pairs for ref in (own_ref, opponent_ref)]
    snapshots = {snap.reference.path: snap.to_dict() for snap in db.get_all(refs)} if refs else {}

    entries = []
    for match, own_ref, opponent_ref in pairs:
        data = match.to_dict()
        own = snapshots.get(own_ref.path)
        opponent = snapshots.get(opponent_ref.path)
        if own is None or opponent is None:
            continue

        entries.append({
            "matchId": match.id,
            "scenarioTitle": data["matchmaking"]["scenarioTitle"],
            "endedAt": data["endedAt"],
            "isRated": data.get("isRated", True),
            "outcome": own.get("outcome"),
            "score": own.get("finalScore"),
            "opponentScore": opponent.get("finalScore"),
        })

    return entries

@router.get("/scenarios/{scenario_id}", response_model=ScenarioScoreHistory)
def get_scenario_score_history(
    user: CurrentUserDep,
    scenario_id: str,
    sort: Literal["date", "score"] = "date",
    order: Literal["asc", "desc"] = "desc",
) -> ScenarioScoreHistory:
    """all attempts of caller w/ summary stats"""
    snapshot = db.collection("scenarios").document(scenario_id).get()
    if not _is_visible(snapshot.to_dict() if snapshot.exists else None, user.uid):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scenario not found")

    docs = (
        db.collection("runs")
        .where(filter=FieldFilter("userUid", "==", user.uid))
        .where(filter=FieldFilter("scenarioId", "==", scenario_id))
        .stream()
    )
    attempts = [_to_attempt(doc.id, doc.to_dict()) for doc in docs]

    # sorted by score, newest for consistency
    attempts.sort(key=lambda attempt: attempt.played_at, reverse=True)
    if sort == "score":
        attempts.sort(key=lambda attempt: attempt.final_score, reverse=order == "desc")
    elif order == "asc":
        attempts.reverse()

    return ScenarioScoreHistory(
        scenario_id=scenario_id, stats=summarize_attempts(attempts), attempts=attempts
    )


@router.get("/trends", response_model=ScoreTrends)
def get_score_trends(
    user:CurrentUserDep,
    scenario_id: str | None = None,
    instrument: Instrument | None = None,
    played_after: datetime | None = None,
    played_before: datetime | None = None,
    utc_offset_minutes: Annotated[int, Query(ge=-14 * 60, le=14 * 60)] = 0,
) -> ScoreTrends:
    """each scenario's best and average score per day"""


    docs = db.collection("runs").where(filter=FieldFilter("userUid", "==", user.uid)).stream()
    runs = [doc.to_dict() for doc in docs]
    runs = [run for run in runs if run["validation"] != RunValidation.REJECTED]

    played_after = _as_utc(played_after)
    played_before = _as_utc(played_before)
    offset = timedelta(minutes=utc_offset_minutes)
    # key: scenario_id, date.  value: list of scores
    scores_by_day: dict[tuple[str,date],list[float]] = defaultdict(list)
    for run in runs:
        played_at = run["playedAt"]
        # filters
        if scenario_id is not None and run["scenarioId"] != scenario_id:
            continue
        if instrument is not None and run["instrument"] != instrument:
            continue
        if played_after is not None and played_at < played_after:
            continue
        if played_before is not None and played_at > played_before:
            continue
        scores_by_day[(run["scenarioId"], (played_at + offset).date())].append(run["finalScore"])

    points = [
        ScoreTrendPoint(
            scenario_id=run_scenario_id,
            day=day,
            best_score=max(scores),
            average_score=round(sum(scores) / len(scores), 2),
            attempts=len(scores),
        )
        for (run_scenario_id, day), scores in sorted(
            scores_by_day.items(), key=lambda item: (item[0][1], item[0][0])
        )
    ]
    return ScoreTrends(scenarios=_played_scenarios(runs, user.uid), points=points)



def _played_scenarios(runs: list[dict], uid: str) -> list[PlayedScenario]:
    """all scenarios in runs, most recent first, titled unless it is private or deleted"""
    last_played: dict[str, datetime] = {}
    # find date of most recent run for each scenario
    for run in runs:
        sid, played_at = run["scenarioId"], run["playedAt"]
        last_played[sid] = max(last_played.get(sid, played_at), played_at)

    refs = [db.collection("scenarios").document(sid) for sid in last_played if "/" not in sid]
    scenarios = {snap.id: snap.to_dict() for snap in db.get_all(refs) if snap.exists}

    return [
        PlayedScenario(
            scenario_id=sid,
            title=scenarios[sid]["title"] if _is_visible(scenarios.get(sid), uid) else None,
            last_played_at=played_at,
        )
        for sid, played_at in sorted(last_played.items(), key=lambda item: item[1], reverse=True)
    ]

def summarize_attempts(attempts: list[ScenarioAttempt]) -> ScenarioScoreStats | None:
    """stats of all non-rejected runs"""
    counted = sorted(
        (attempt for attempt in attempts if attempt.validation != RunValidation.REJECTED),
        key=lambda attempt: attempt.played_at,
    )

    if not counted:
        return None

    scores = [attempt.final_score for attempt in counted]
    return ScenarioScoreStats(
        attempt_count=len(scores),
        best_score=max(scores),
        average_score=round(sum(scores) / len(scores), 2),
        most_recent_score=scores[-1],
        first_score=scores[0],
        improvement=round(scores[-1] - scores[0], 2) if len(scores) > 1 else None,
    )


def _is_visible(scenario: dict | None, uid: str) -> bool:
    """if scenario exists and the user can view it"""
    return scenario is not None and (
        scenario["visibility"] != Visibility.PRIVATE or scenario["authorUid"] == uid
    )


def _to_attempt(run_id: str, run: dict) -> ScenarioAttempt:
    return ScenarioAttempt(
        run_id=run_id,
        scenario_version_id=run["scenarioVersionId"],
        instrument=run["instrument"],
        final_score=run["finalScore"],
        played_at=run["playedAt"],
        validation=run["validation"],
        match_id=run.get("matchId"),
        # Pydantic ignores the extra noteResults key.
        breakdown=ScoreSummary.model_validate(run["breakdown"]),
    )


def _to_entry(run: dict, scenario: dict | None, uid: str) -> PlayHistoryEntry:
    available = _is_visible(scenario, uid)
    return PlayHistoryEntry(
        run_id=run["id"],
        scenario_id=run["scenarioId"],
        scenario_version_id=run["scenarioVersionId"],
        scenario_title=scenario["title"] if available else None,
        instrument=run["instrument"],
        final_score=run["finalScore"],
        played_at=run["playedAt"],
        validation=run["validation"],
        match_id=run.get("matchId"),
        scenario_available=available,
        is_current_version=available and scenario["currentVersionId"] == run["scenarioVersionId"],
    )
