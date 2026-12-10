"""Story #68: guard the round-trip fixes against regressing.

Timing is noisy in CI, so these tests count Firestore round trips instead: an endpoint that
reads once per row gets slower as the data grows, and that is what these tests catch. They
call the route functions directly, because a TestClient also runs the app's background loops,
whose reads would be counted too.
"""

from datetime import UTC, datetime, timedelta

import pytest

from app.routers import history
from app.schemas import CurrentUser
from tests.fake_firestore import FakeDocRef, FakeFirestore, FakeQuery

START = datetime(2026, 11, 1, tzinfo=UTC)


@pytest.fixture
def round_trips(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Each top-level document read, query or batched read, in order.

    Reads the fake makes internally (a query reading its documents) are not counted again.
    """
    calls: list[str] = []
    depth = [0]

    def counted(name, original):
        def wrapper(*args, **kwargs):
            if depth[0] == 0:
                calls.append(name)
            depth[0] += 1
            try:
                return original(*args, **kwargs)
            finally:
                depth[0] -= 1

        return wrapper

    for cls, name in ((FakeDocRef, "get"), (FakeQuery, "stream"), (FakeQuery, "get"),
                      (FakeFirestore, "get_all")):
        monkeypatch.setattr(cls, name, counted(name, getattr(cls, name)))
    return calls


def seed_matches(db: FakeFirestore, uid: str, count: int) -> None:
    db.put("scenarios/s1", {"id": "s1", "title": "Scales", "visibility": "public"})
    for i in range(count):
        match_id = f"m{i}"
        db.put(f"matches/{match_id}", {
            "participantUids": [uid, "rival"],
            "state": "complete",
            "scenarioId": "s1",
            "endedAt": START + timedelta(minutes=i),
            "isRated": True,
            "matchmaking": {"instrument": "piano", "scenarioTitle": "Scales"},
        })
        db.put(f"matches/{match_id}/participants/{uid}", {"outcome": "win", "finalScore": 900 + i})
        db.put(f"matches/{match_id}/participants/rival", {"outcome": "loss", "finalScore": 500})


def seed_solo_runs(db: FakeFirestore, uid: str, count: int) -> None:
    for i in range(count):
        scenario_id = f"solo{i}"
        db.put(f"scenarios/{scenario_id}", {"title": f"Song {i}", "visibility": "public"})
        db.put(f"runs/r{i}", {
            "userUid": uid,
            "scenarioId": scenario_id,
            "matchId": None,
            "validation": "accepted",
            "instrument": "piano",
            "playedAt": START + timedelta(hours=i),
            "finalScore": 1000 + i,
        })


@pytest.mark.parametrize("count", [1, 12])
def test_recent_matches_cost_the_same_however_many_there_are(fake_db, round_trips, count):
    seed_matches(fake_db, "player", count)

    entries = history.get_recent_matches(CurrentUser(uid="player"), instrument=None, limit=20)

    assert len(entries) == count
    assert entries[0]["score"] == 900 + count - 1  # newest first
    assert entries[0]["opponentScore"] == 500
    # The matches query, then one batched read for every participant document.
    assert round_trips == ["stream", "get_all"]


@pytest.mark.parametrize("count", [1, 12])
def test_public_activity_costs_the_same_however_much_there_is(fake_db, round_trips, count):
    fake_db.put("publicProfile/player", {"publicHistory": True})
    seed_solo_runs(fake_db, "player", count)
    seed_matches(fake_db, "player", count)

    entries = history.get_public_activity("player")["entries"]

    assert len(entries) == min(10, 2 * count)
    assert entries[0]["playedAt"] == max(entry["playedAt"] for entry in entries)
    # Profile, runs query, matches query, every scenario title, then one page of participants.
    assert round_trips == ["get", "stream", "stream", "get_all", "get_all"]


def test_public_activity_skips_private_scenarios(client, fake_db):
    uid = "player"
    fake_db.put(f"publicProfile/{uid}", {"publicHistory": True})
    seed_solo_runs(fake_db, uid, 2)
    fake_db.put("scenarios/solo0", {"title": "Secret", "visibility": "private"})

    entries = client.get(f"/api/v1/history/public/{uid}").json()["entries"]

    assert [entry["scenarioTitle"] for entry in entries] == ["Song 1"]
