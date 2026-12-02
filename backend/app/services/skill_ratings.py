"""Server-only match finalization. Clients can read ratings, never submit a winner."""

from datetime import UTC, datetime
from typing import Literal

from firebase_admin import firestore
from pydantic import Field, FiniteFloat, model_validator

from algs.elo import (
    MODEL_VERSION,
    PROVISIONAL_MATCHES,
    RATING_PRECISION,
    get_expected_score,
    get_k_factor,
    rating_tier,
    updated_elos,
)
from app.schemas import ApiModel, Instrument, RankTier, SkillRating

# Both players' sessions can finalize the same match at once. Firestore locks the
# documents a transaction reads, so the losers of that race queue and retry; the
# SDK default of 5 attempts is not enough under load.
FINALIZE_MAX_ATTEMPTS = 15


class MatchRatingError(ValueError):
    """An invalid or conflicting authoritative result; transaction stays unchanged."""


class FinalMatchResult(ApiModel):
    """Constructed by the trusted session/scoring server; no public POST route."""

    match_id: str = Field(min_length=1, max_length=128, pattern=r"^[^/]+$")
    instrument: Instrument
    participant_uids: tuple[str, str]
    normalized_scores: tuple[FiniteFloat, FiniteFloat]
    reason: Literal["completed", "resigned", "disconnected"] = "completed"
    forfeiting_uid: str | None = None

    @model_validator(mode="after")
    def validate_result(self) -> "FinalMatchResult":
        a, b = self.participant_uids
        if not a or not b or "/" in a or "/" in b or a == b:
            raise ValueError("A versus match requires two distinct valid user IDs")
        if any(score < 0 or score > 1 for score in self.normalized_scores):
            raise ValueError("Normalized scores must be between 0 and 1")
        if self.reason == "completed" and self.forfeiting_uid is not None:
            raise ValueError("A completed performance cannot name a forfeiting player")
        if self.reason != "completed" and self.forfeiting_uid not in self.participant_uids:
            raise ValueError("A forfeit must identify one participant")
        return self

    def winner_number(self) -> int:
        if self.forfeiting_uid is not None:
            return 2 if self.forfeiting_uid == self.participant_uids[0] else 1
        a, b = self.normalized_scores
        return 0 if a == b else (1 if a > b else 2)


class RatingEvent(ApiModel):
    """users/{uid}/skillRatings/{instrument}/history/{matchId}."""

    match_id: str
    uid: str
    opponent_uid: str
    instrument: Instrument
    outcome: Literal["win", "loss", "draw", "forfeit"]
    reason: Literal["completed", "resigned", "disconnected"]
    score: FiniteFloat
    opponent_score: FiniteFloat
    elo_before: FiniteFloat
    opponent_elo_before: FiniteFloat
    elo_after: FiniteFloat
    elo_delta: FiniteFloat
    expected_score: FiniteFloat
    actual_score: FiniteFloat
    k_factor: int
    games_played_before: int
    games_played_after: int
    is_provisional: bool
    tier_after: RankTier
    model_version: str
    applied_at: datetime


def calculate_rating_events(
    result: FinalMatchResult, ratings: tuple[SkillRating, SkillRating], at: datetime
) -> tuple[RatingEvent, RatingEvent]:
    """Pure transformation used by the transaction and replay tests."""
    a, b = ratings
    if (a.uid, b.uid) != result.participant_uids:
        raise MatchRatingError("Rating identities do not match the participants")
    if any(r.instrument != result.instrument or r.games_played < 0 for r in ratings):
        raise MatchRatingError("Invalid instrument rating")
    winner = result.winner_number()
    new_elos = updated_elos(a.elo, b.elo, winner)
    expectations = get_expected_score(a.elo, b.elo)
    k = get_k_factor(a.elo, b.elo)
    events = []
    for i, rating in enumerate(ratings):
        opponent = ratings[1 - i]
        actual = 0.5 if winner == 0 else float(winner == i + 1)
        outcome = "draw" if winner == 0 else ("win" if actual == 1 else "loss")
        if rating.uid == result.forfeiting_uid:
            outcome = "forfeit"
        after = round(new_elos[i], RATING_PRECISION)
        games = rating.games_played + 1
        events.append(
            RatingEvent(
                match_id=result.match_id,
                uid=rating.uid,
                opponent_uid=opponent.uid,
                instrument=result.instrument,
                outcome=outcome,
                reason=result.reason,
                score=result.normalized_scores[i],
                opponent_score=result.normalized_scores[1 - i],
                elo_before=rating.elo,
                opponent_elo_before=opponent.elo,
                elo_after=after,
                elo_delta=round(after - rating.elo, RATING_PRECISION),
                expected_score=expectations[i],
                actual_score=actual,
                k_factor=k,
                games_played_before=rating.games_played,
                games_played_after=games,
                is_provisional=games < PROVISIONAL_MATCHES,
                tier_after=rating_tier(after),
                model_version=MODEL_VERSION,
                applied_at=at,
            )
        )
    return tuple(events)


def finalize_match(db, result: FinalMatchResult) -> tuple[RatingEvent, RatingEvent]:
    """Atomically persist the result, both ratings, and immutable history.

    A retry returns the original history; a conflicting retry is rejected.
    Read every document before writing so Firestore can safely retry races.
    """
    at = datetime.now(UTC)
    match_ref = db.collection("matches").document(result.match_id)
    rating_refs = [
        db.collection("users")
        .document(uid)
        .collection("skillRatings")
        .document(result.instrument.value)
        for uid in result.participant_uids
    ]
    history_refs = [ref.collection("history").document(result.match_id) for ref in rating_refs]
    participant_refs = [
        match_ref.collection("participants").document(uid) for uid in result.participant_uids
    ]

    @firestore.transactional
    def commit(transaction):
        match = match_ref.get(transaction=transaction)
        if not match.exists:
            raise MatchRatingError("Match does not exist")

        data = match.to_dict()
        if data.get("mode") != "versus_1v1" or data.get("participantUids") != list(
            result.participant_uids
        ):
            raise MatchRatingError("Result does not match the registered versus participants")

        is_rated = data.get("isRated", True)
        winner = result.winner_number()
        winner_uid = None if winner == 0 else result.participant_uids[winner - 1]
        state = data.get("state")
        histories = [ref.get(transaction=transaction) for ref in history_refs] if is_rated else []

        # Completed matches return before any writes, including friendship counters.
        if state == "complete":
            if is_rated:
                if not all(history.exists for history in histories):
                    raise MatchRatingError("Completed match is missing its rating history")

                events = tuple(RatingEvent(**history.to_dict()) for history in histories)
                for i, event in enumerate(events):
                    if (
                        event.uid != result.participant_uids[i]
                        or event.match_id != result.match_id
                        or event.instrument != result.instrument
                        or event.opponent_uid != result.participant_uids[1 - i]
                        or event.score != result.normalized_scores[i]
                        or event.opponent_score != result.normalized_scores[1 - i]
                        or event.reason != result.reason
                        or (event.outcome == "forfeit") != (event.uid == result.forfeiting_uid)
                    ):
                        raise MatchRatingError("Match has already been finalized with another result")
                return events

            participants = [ref.get(transaction=transaction) for ref in participant_refs]
            same_scores = all(
                snapshot.exists
                and snapshot.to_dict().get("uid") == uid
                and snapshot.to_dict().get("finalScore") == score
                for snapshot, uid, score in zip(
                    participants, result.participant_uids, result.normalized_scores, strict=True
                )
            )
            if (
                not same_scores
                or data.get("matchmaking", {}).get("instrument") != result.instrument.value
                or data.get("winnerUid") != winner_uid
                or data.get("completionReason") != result.reason
                or data.get("forfeitingUid") != result.forfeiting_uid
            ):
                raise MatchRatingError("Match has already been finalized with another result")
            return ()

        if state != "in_progress" or any(history.exists for history in histories):
            raise MatchRatingError("Only an active, unfinalized match may be completed")

        friendship_ref = None
        friendship_data = None
        if data.get("matchOrigin") == "friend":
            friendship_id = data.get("friendshipId")
            if not friendship_id:
                raise MatchRatingError("Friend match is missing its friendship ID")

            friendship_ref = db.collection("friendships").document(friendship_id)
            friendship = friendship_ref.get(transaction=transaction)
            if not friendship.exists:
                raise MatchRatingError("Friendship record does not exist")

            friendship_data = friendship.to_dict()
            if {friendship_data.get("uidA"), friendship_data.get("uidB")} != set(
                result.participant_uids
            ):
                raise MatchRatingError("Friendship participants do not match the match participants")

        scenario_ref = db.collection("scenarios").document(data["scenarioId"])
        scenario = scenario_ref.get(transaction=transaction)
        if not scenario.exists or scenario.to_dict().get("instrument") != result.instrument.value:
            raise MatchRatingError("Result instrument does not match the scenario")

        participants = [ref.get(transaction=transaction) for ref in participant_refs]
        for uid, participant in zip(result.participant_uids, participants, strict=True):
            if not participant.exists or participant.to_dict().get("uid") != uid:
                raise MatchRatingError("Participant identity mismatch")

        events = ()
        if is_rated:
            stored_ratings = [ref.get(transaction=transaction) for ref in rating_refs]
            if not all(snapshot.exists for snapshot in stored_ratings):
                raise MatchRatingError("Both instrument ratings must exist")

            ratings = tuple(SkillRating(**snapshot.to_dict()) for snapshot in stored_ratings)
            events = calculate_rating_events(result, ratings, at)

            # All Firestore reads are complete by this point.
            for i, event in enumerate(events):
                updated = ratings[i].model_copy(
                    update={
                        "elo": event.elo_after,
                        "tier": event.tier_after,
                        "games_played": event.games_played_after,
                        "is_provisional": event.is_provisional,
                        "updated_at": at,
                    }
                )
                transaction.set(rating_refs[i], updated.model_dump(by_alias=True))
                transaction.create(history_refs[i], event.model_dump(by_alias=True))

        for i, uid in enumerate(result.participant_uids):
            if uid == result.forfeiting_uid:
                outcome = "forfeit"
            elif winner_uid is None:
                outcome = "draw"
            else:
                outcome = "win" if uid == winner_uid else "loss"

            fields = {"outcome": outcome, "finalScore": result.normalized_scores[i]}
            if is_rated:
                event = events[i]
                fields.update({
                    "eloDelta": event.elo_delta,
                    "eloBefore": event.elo_before,
                    "eloAfter": event.elo_after,
                })
            transaction.update(participant_refs[i], fields)

        match_fields = {
            "state": "complete",
            "winnerUid": winner_uid,
            "forfeitingUid": result.forfeiting_uid,
            "endedAt": at,
            "completionReason": result.reason,
        }
        if is_rated:
            match_fields["ratingModelVersion"] = MODEL_VERSION
        transaction.update(match_ref, match_fields)

        if friendship_ref is not None and friendship_data is not None:
            updates = {
                "totalFriendlies": firestore.Increment(1),
                "matchHistory": firestore.ArrayUnion([result.match_id]),
            }
            if winner_uid == friendship_data["uidA"]:
                updates["uidAWins"] = firestore.Increment(1)
            elif winner_uid == friendship_data["uidB"]:
                updates["uidBWins"] = firestore.Increment(1)
            transaction.update(friendship_ref, updates)

        return events

    return commit(db.transaction(max_attempts=FINALIZE_MAX_ATTEMPTS))