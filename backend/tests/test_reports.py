"""
User story #87: reporting another player from their public profile.

Runs against the in-memory Firestore from conftest's fake_db.
"""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.routers.reports import (
    DUPLICATE_REPORT,
    OTHER_NEEDS_DETAILS,
    PLAYER_NOT_FOUND,
    SELF_REPORT,
)
from tests.fake_firestore import FakeFirestore

REPORTS = "/api/v1/reports"
TARGET = "target-uid"


@pytest.fixture(autouse=True)
def players(fake_db: FakeFirestore, me: str) -> None:
    for uid in (me, TARGET, "someone-else"):
        fake_db.put(f"users/{uid}", {"uid": uid, "username": uid})


def report(client: TestClient, target: str = TARGET, reason: str = "harassment", **fields):
    return client.post(REPORTS, json={"targetUid": target, "reason": reason, **fields})


def stored_reports(db: FakeFirestore) -> list[dict]:
    return [db.data(path) for path in db.paths("userReports")]


def seed_report(db: FakeFirestore, reporter: str, target: str, state: str) -> None:
    db.put(
        f"userReports/{reporter}-{state}",
        {
            "id": f"{reporter}-{state}",
            "reporterUid": reporter,
            "targetType": "user",
            "targetId": target,
            "reason": "spam",
            "description": "",
            "state": state,
            "createdAt": datetime(2026, 11, 1, tzinfo=UTC),
            "resolvedAt": None,
        },
    )


# ------------------------------------------------------------- filing a report


def test_report_stores_reporter_target_reason_note_timestamp_and_status(
    client, fake_db, me
) -> None:
    before = datetime.now(UTC)
    response = report(client, reason="hate_speech", description="  Slurs in match chat  ")

    assert response.status_code == 201, response.text
    [stored] = stored_reports(fake_db)
    assert stored["reporterUid"] == me
    assert (stored["targetType"], stored["targetId"]) == ("user", TARGET)
    assert stored["reason"] == "hate_speech"
    assert stored["description"] == "Slurs in match chat"
    assert stored["state"] == "open"
    assert stored["resolvedAt"] is None
    assert before <= stored["createdAt"] <= datetime.now(UTC)
    assert fake_db.paths("userReports") == [f"userReports/{stored['id']}"]


def test_note_is_optional(client, fake_db) -> None:
    assert report(client, reason="cheating").status_code == 201
    assert stored_reports(fake_db)[0]["description"] == ""


def test_receipt_echoes_the_report_without_naming_the_reporter(client, fake_db) -> None:
    body = report(client, reason="spam").json()

    stored = stored_reports(fake_db)[0]
    assert body == {
        "id": stored["id"],
        "targetUid": TARGET,
        "reason": "spam",
        "state": "open",
        "createdAt": body["createdAt"],
    }


# ------------------------------------------------------------- rejected reports


def test_a_user_cannot_report_themselves(client, fake_db, me) -> None:
    response = report(client, target=me)

    assert (response.status_code, response.json()["detail"]) == (400, SELF_REPORT)
    assert stored_reports(fake_db) == []


@pytest.mark.parametrize("state", ["open", "reviewing"])
def test_a_second_report_on_the_same_player_is_rejected_while_the_first_is_unresolved(
    client, fake_db, me, state
) -> None:
    seed_report(fake_db, me, TARGET, state)

    response = report(client, reason="spam")

    assert (response.status_code, response.json()["detail"]) == (409, DUPLICATE_REPORT)
    assert len(stored_reports(fake_db)) == 1


def test_reporting_twice_in_a_row_is_rejected(client, fake_db) -> None:
    assert report(client).status_code == 201

    response = report(client, reason="cheating")

    assert (response.status_code, response.json()["detail"]) == (409, DUPLICATE_REPORT)
    assert len(stored_reports(fake_db)) == 1


@pytest.mark.parametrize("state", ["resolved", "dismissed"])
def test_a_player_can_be_reported_again_once_the_earlier_report_is_closed(
    client, fake_db, me, state
) -> None:
    seed_report(fake_db, me, TARGET, state)

    assert report(client).status_code == 201
    assert len(stored_reports(fake_db)) == 2


def test_open_reports_on_other_players_or_by_other_users_do_not_block(
    client, fake_db, me
) -> None:
    seed_report(fake_db, me, "someone-else", "open")
    seed_report(fake_db, "someone-else", TARGET, "open")

    assert report(client).status_code == 201


def test_other_needs_a_description(client, fake_db) -> None:
    for description in ("", "   "):
        response = report(client, reason="other", description=description)
        assert (response.status_code, response.json()["detail"]) == (400, OTHER_NEEDS_DETAILS)

    assert report(client, reason="other", description="Griefing lobbies").status_code == 201


def test_an_unknown_player_cannot_be_reported(client, fake_db) -> None:
    response = report(client, target="nobody")

    assert (response.status_code, response.json()["detail"]) == (404, PLAYER_NOT_FOUND)
    assert stored_reports(fake_db) == []


@pytest.mark.parametrize(
    "body",
    [
        {"targetUid": TARGET, "reason": "rude"},
        {"targetUid": TARGET},
        {"targetUid": "", "reason": "spam"},
        {"targetUid": "users/x", "reason": "spam"},
        {"targetUid": TARGET, "reason": "spam", "description": "x" * 501},
    ],
    ids=["unknown-reason", "missing-reason", "empty-target", "path-target", "long-note"],
)
def test_malformed_reports_are_rejected(client, fake_db, body) -> None:
    assert client.post(REPORTS, json=body).status_code == 422
    assert stored_reports(fake_db) == []
