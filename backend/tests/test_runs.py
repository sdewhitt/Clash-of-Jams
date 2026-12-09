"""Run validation, against an in-memory stand-in for the Firestore client."""

import copy

import pytest
from fastapi.testclient import TestClient

from algs.anticheat import MIN_NOTES
from algs.anticheat_fixtures import make_fake_run
from app.config import get_settings
from app.firebase import firestore
from app.routers import runs
from app.routers.runs import FABRICATED, FABRICATED_AND_BANNED, check_run


class FakeSnapshot:
    def __init__(self, data: dict | None, reference: "FakeRef | None" = None) -> None:
        self._data = data
        self.reference = reference
        self.exists = data is not None

    def to_dict(self) -> dict | None:
        return copy.deepcopy(self._data)


class FakeRef:
    def __init__(self, store: dict, path: str) -> None:
        self.store = store
        self.path = path

    def collection(self, name: str) -> "FakeCollection":
        return FakeCollection(self.store, f"{self.path}/{name}")

    def get(self) -> FakeSnapshot:
        return FakeSnapshot(self.store.get(self.path), self)


class FakeCollection:
    def __init__(self, store: dict, path: str) -> None:
        self.store = store
        self.path = path

    def document(self, doc_id: str) -> FakeRef:
        return FakeRef(self.store, f"{self.path}/{doc_id}")


class FakeBatch:
    def __init__(self, store: dict) -> None:
        self.store = store
        self.pending: list[tuple[str, dict, bool]] = []

    def update(self, ref: FakeRef, data: dict) -> None:
        self.pending.append((ref.path, data, False))

    def set(self, ref: FakeRef, data: dict) -> None:
        self.pending.append((ref.path, data, True))

    def commit(self) -> None:
        for path, data, replace in self.pending:
            if replace:
                self.store[path] = {}
            for key, value in data.items():
                if isinstance(value, firestore.Increment):
                    value = self.store[path].get(key, 0) + value.value
                self.store[path][key] = value


class FakeDb:
    def __init__(self) -> None:
        self.store: dict[str, dict] = {}

    def collection(self, name: str) -> FakeCollection:
        return FakeCollection(self.store, name)

    def batch(self) -> FakeBatch:
        return FakeBatch(self.store)

    def get_all(self, refs: list[FakeRef]) -> list[FakeSnapshot]:
        return [FakeSnapshot(self.store.get(ref.path), ref) for ref in refs]


def make_version() -> dict:
    return {
        "chart": {
            "parts": [
                {
                    "partId": "lead",
                    "notes": [{"index": i, "midiPitch": 60 + i, "startBeat": i} for i in range(4)],
                }
            ]
        },
        "scoringRules": {"pitchWeight": 0.4, "rhythmWeight": 0.4, "completenessWeight": 0.2},
    }


def make_run(uid: str = "someone") -> dict:
    """Three of four notes matched: two clean hits, one out of tune, one missed."""
    return {
        "id": "run1",
        "userUid": uid,
        "scenarioId": "s1",
        "scenarioVersionId": "v1",
        "partId": "lead",
        "speedMultiplier": 1,
        "validation": "pending",
        "finalScore": 65_000,  # (50 * 0.4 + 75 * 0.4 + 75 * 0.2) on the 100,000 scale
        "breakdown": {
            "pitchAccuracy": 50.0,
            "rhythmAccuracy": 75.0,
            "completeness": 75.0,
            "notesHit": 2,
            "notesMissed": 1,
            "extraNotes": 0,
            "noteResults": [
                {"expectedNoteIndex": 0, "verdict": "hit"},
                {"expectedNoteIndex": 1, "verdict": "hit"},
                {"expectedNoteIndex": 2, "verdict": "wrong_pitch"},
                {"expectedNoteIndex": 3, "verdict": "missed"},
            ],
        },
    }


def test_consistent_run_passes() -> None:
    assert check_run(make_run(), make_version()) is None


def test_missing_version_is_rejected() -> None:
    assert check_run(make_run(), None) == "Scenario version not found"


def test_inflated_score_is_rejected() -> None:
    run = make_run()
    run["finalScore"] = 100_000
    assert check_run(run, make_version()) == "Final score does not match the breakdown"


def test_note_results_must_cover_the_chart() -> None:
    run = make_run()
    run["breakdown"]["noteResults"].pop()
    assert check_run(run, make_version()) == "Note results do not match the chart"


def test_counts_must_match_the_verdicts() -> None:
    run = make_run()
    run["breakdown"]["notesMissed"] = 0
    assert check_run(run, make_version()) == "Note counts do not match the note results"


def test_unknown_part_is_rejected() -> None:
    run = make_run()
    run["partId"] = "bass"
    assert check_run(run, make_version()) == "Part is not in this scenario version"


def test_malformed_breakdown_is_rejected() -> None:
    run = make_run()
    run["breakdown"] = {}
    assert check_run(run, make_version()) == "Run is malformed"


@pytest.fixture
def db(monkeypatch: pytest.MonkeyPatch) -> FakeDb:
    fake = FakeDb()
    monkeypatch.setattr(runs, "get_firestore_client", lambda: fake)
    return fake


def seed(db: FakeDb, run: dict) -> None:
    db.store["runs/run1"] = run
    db.store["scenarios/s1"] = {"id": "s1", "playCount": 3}
    db.store["scenarios/s1/versions/v1"] = make_version()


def test_validate_accepts_and_counts_the_play(client: TestClient, db: FakeDb) -> None:
    seed(db, make_run(get_settings().auth_dev_uid))

    response = client.post("/api/v1/runs/run1/validate")

    assert response.status_code == 200
    assert response.json() == {"runId": "run1", "validation": "accepted", "reason": None}
    assert db.store["runs/run1"]["validation"] == "accepted"
    assert db.store["scenarios/s1"]["playCount"] == 4


def test_validate_rejects_without_counting_the_play(client: TestClient, db: FakeDb) -> None:
    run = make_run(get_settings().auth_dev_uid)
    run["finalScore"] = 100_000
    seed(db, run)

    response = client.post("/api/v1/runs/run1/validate")

    assert response.json()["validation"] == "rejected"
    assert response.json()["reason"] == "Final score does not match the breakdown"
    assert db.store["scenarios/s1"]["playCount"] == 3


def test_validate_is_idempotent(client: TestClient, db: FakeDb) -> None:
    seed(db, make_run(get_settings().auth_dev_uid))

    client.post("/api/v1/runs/run1/validate")
    again = client.post("/api/v1/runs/run1/validate")

    assert again.json()["validation"] == "accepted"
    assert db.store["scenarios/s1"]["playCount"] == 4


def test_validate_refuses_someone_elses_run(client: TestClient, db: FakeDb) -> None:
    seed(db, make_run("another-player"))

    assert client.post("/api/v1/runs/run1/validate").status_code == 403
    assert db.store["runs/run1"]["validation"] == "pending"


def test_validate_unknown_run_is_404(client: TestClient, db: FakeDb) -> None:
    assert client.post("/api/v1/runs/nope/validate").status_code == 404


def test_speeds_from_0_3x_to_3x_are_accepted() -> None:
    for speed in (0.3, 0.5, 1, 2.5, 3.0):
        run = make_run()
        run["speedMultiplier"] = speed
        assert check_run(run, make_version()) is None


def test_speeds_outside_0_3x_to_3x_are_rejected() -> None:
    for speed in (0.29, 3.01):
        run = make_run()
        run["speedMultiplier"] = speed
        assert check_run(run, make_version()) == "Speed multiplier is out of range"


def test_validate_reads_scenario_and_version_in_one_round_trip(
    client: TestClient, db: FakeDb, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Story #68: the run, then one batched read for its scenario and version."""
    seed(db, make_run(get_settings().auth_dev_uid))
    reads: list[str] = []
    original_get, original_get_all = FakeRef.get, FakeDb.get_all
    monkeypatch.setattr(FakeRef, "get", lambda ref: reads.append("get") or original_get(ref))
    monkeypatch.setattr(
        FakeDb, "get_all", lambda db, refs: reads.append("get_all") or original_get_all(db, refs)
    )

    response = client.post("/api/v1/runs/run1/validate")

    assert response.json()["validation"] == "accepted"
    assert reads == ["get", "get_all"]



# --- User story #88: fabricated runs are rejected and their player is banned ---


def long_version(note_count: int = 32) -> dict:
    version = make_version()
    version["chart"]["parts"][0]["notes"] = [
        {"index": i, "midiPitch": 60 + i % 12, "startBeat": i} for i in range(note_count)
    ]
    return version


@pytest.fixture
def sign_in_changes(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, bool]]:
    calls: list[tuple[str, bool]] = []
    monkeypatch.setattr(
        runs.moderation, "set_sign_in_disabled", lambda uid, off: calls.append((uid, off))
    )
    return calls


def seed_fake(db: FakeDb, note_count: int = 32, role: str = "user") -> str:
    uid = get_settings().auth_dev_uid
    version = long_version(note_count)
    db.store["runs/run1"] = make_fake_run(version, part_id="lead", uid=uid, noise_ms=2.0)
    db.store["scenarios/s1"] = {"id": "s1", "playCount": 3}
    db.store["scenarios/s1/versions/v1"] = version
    db.store[f"users/{uid}"] = {"uid": uid, "username": "me", "role": role, "isBanned": False}
    return uid


def test_a_fabricated_run_passes_the_consistency_checks() -> None:
    version = long_version()
    assert check_run(make_fake_run(version, part_id="lead", uid="u1"), version) is None


def test_a_fabricated_run_is_rejected_and_its_player_banned(
    client: TestClient, db: FakeDb, sign_in_changes: list[tuple[str, bool]]
) -> None:
    uid = seed_fake(db)

    response = client.post("/api/v1/runs/run1/validate")

    assert response.json() == {
        "runId": "run1",
        "validation": "rejected",
        "reason": FABRICATED_AND_BANNED,
    }
    assert db.store["runs/run1"]["validation"] == "rejected"
    assert db.store["scenarios/s1"]["playCount"] == 3
    assert db.store[f"users/{uid}"]["isBanned"] is True
    assert sign_in_changes == [(uid, True)]
    action = db.store["moderationActions/anticheat-run1"]
    assert action["moderatorUid"] == "system"
    assert action["action"] == "ban"
    assert action["targetId"] == uid
    assert action["notes"].startswith("Automatic: run run1 had ")


def test_a_short_perfect_run_is_accepted(
    client: TestClient, db: FakeDb, sign_in_changes: list[tuple[str, bool]]
) -> None:
    uid = seed_fake(db, note_count=MIN_NOTES - 1)

    response = client.post("/api/v1/runs/run1/validate")

    assert response.json()["validation"] == "accepted"
    assert db.store[f"users/{uid}"]["isBanned"] is False
    assert sign_in_changes == []


def test_staff_fabricated_runs_are_rejected_without_a_ban(
    client: TestClient, db: FakeDb, sign_in_changes: list[tuple[str, bool]]
) -> None:
    uid = seed_fake(db, role="admin")

    response = client.post("/api/v1/runs/run1/validate")

    assert response.json()["validation"] == "rejected"
    assert response.json()["reason"] == FABRICATED
    assert db.store[f"users/{uid}"]["isBanned"] is False
    assert "moderationActions/anticheat-run1" not in db.store
    assert sign_in_changes == []
