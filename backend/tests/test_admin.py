"""
User story #3: admins review reports, then restrict or ban players.

Runs against the in-memory Firestore from conftest's fake_db. Requests are made as an
admin unless a test says otherwise; Firebase sign-in changes are recorded, not made.
"""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.routers import admin
from app.routers.admin import (
    NOT_YOURSELF,
    PLAYER_NOT_FOUND,
    REPORT_CLOSED,
    REPORT_NOT_FOUND,
    STAFF_PROTECTED,
)
from tests.fake_firestore import FakeFirestore

API = "/api/v1/admin"
BOB = "bob"
CAROL = "carol"
MOD = "mod-uid"
START = datetime(2026, 12, 1, tzinfo=UTC)


@pytest.fixture(autouse=True)
def as_admin(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AUTH_DEV_ROLE", "admin")
    get_settings.cache_clear()


@pytest.fixture
def sign_in_changes(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, bool]]:
    """Every call the router makes to block or restore a Firebase sign-in."""
    calls: list[tuple[str, bool]] = []
    monkeypatch.setattr(admin, "set_sign_in_disabled", lambda uid, off: calls.append((uid, off)))
    return calls


@pytest.fixture(autouse=True)
def players(fake_db: FakeFirestore, me: str) -> None:
    fake_db.put(f"users/{me}", {"uid": me, "username": "boss", "role": "admin"})
    fake_db.put(f"users/{BOB}", {"uid": BOB, "username": "bob", "displayName": "Bob"})
    fake_db.put(f"users/{CAROL}", {"uid": CAROL, "username": "carol"})
    fake_db.put(f"users/{MOD}", {"uid": MOD, "username": "mod", "role": "moderator"})


def seed_report(
    db: FakeFirestore, report_id: str, reporter: str, target: str, state="open", minutes=0
) -> None:
    db.put(
        f"userReports/{report_id}",
        {
            "id": report_id,
            "reporterUid": reporter,
            "targetType": "user",
            "targetId": target,
            "reason": "harassment",
            "description": "Rude in chat",
            "state": state,
            "createdAt": START + timedelta(minutes=minutes),
            "resolvedAt": None,
        },
    )


def actions(db: FakeFirestore) -> list[dict]:
    return [db.data(path) for path in db.paths("moderationActions")]


def moderate(client: TestClient, uid: str, action: str, notes: str | None = None):
    body = {} if notes is None else {"notes": notes}
    return client.post(f"{API}/users/{uid}/{action}", json=body)


class TestAdminOnly:
    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("get", "/reports"),
            ("get", "/moderation"),
            ("post", "/reports/r1/dismiss"),
            ("post", f"/users/{BOB}/ban"),
        ],
    )
    def test_players_are_refused(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch, method: str, path: str
    ) -> None:
        monkeypatch.setenv("AUTH_DEV_ROLE", "user")
        get_settings.cache_clear()

        response = client.request(method, f"{API}{path}", json={})

        assert response.status_code == 403

    def test_moderators_count_as_admins(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("AUTH_DEV_ROLE", "moderator")
        get_settings.cache_clear()

        assert client.get(f"{API}/reports").status_code == 200


class TestReportQueue:
    def test_is_empty_with_no_reports(self, client: TestClient) -> None:
        assert client.get(f"{API}/reports").json() == []

    def test_groups_unresolved_reports_by_player_with_names(
        self, client: TestClient, fake_db: FakeFirestore
    ) -> None:
        seed_report(fake_db, "r1", CAROL, BOB, minutes=1)
        seed_report(fake_db, "r2", MOD, BOB, state="reviewing", minutes=2)
        seed_report(fake_db, "r3", BOB, CAROL)
        seed_report(fake_db, "old", CAROL, BOB, state="resolved")
        seed_report(fake_db, "nope", BOB, CAROL, state="dismissed")

        queue = client.get(f"{API}/reports").json()

        assert [(p["uid"], p["name"]) for p in queue] == [(BOB, "Bob"), (CAROL, "carol")]
        bob = queue[0]
        assert bob["isBanned"] is False and bob["isSocialRestricted"] is False
        assert [r["id"] for r in bob["reports"]] == ["r2", "r1"]  # newest first
        assert bob["reports"][1] == {
            "id": "r1",
            "reporterUid": CAROL,
            "reporterName": "carol",
            "reason": "harassment",
            "description": "Rude in chat",
            "state": "open",
            "createdAt": "2026-12-01T00:01:00Z",
        }

    def test_shows_current_restrictions(self, client: TestClient, fake_db: FakeFirestore) -> None:
        fake_db.put(f"users/{BOB}", {"uid": BOB, "username": "bob", "isSocialRestricted": True})
        seed_report(fake_db, "r1", CAROL, BOB)

        (bob,) = client.get(f"{API}/reports").json()

        assert bob["isSocialRestricted"] is True
        assert bob["name"] == "bob"

    def test_falls_back_to_the_uid_for_a_deleted_player(
        self, client: TestClient, fake_db: FakeFirestore
    ) -> None:
        seed_report(fake_db, "r1", "gone-reporter", "gone-target")

        (target,) = client.get(f"{API}/reports").json()

        assert target["name"] == "gone-target"
        assert target["reports"][0]["reporterName"] == "gone-reporter"


class TestDismiss:
    def test_closes_the_report_and_records_why(
        self, client: TestClient, fake_db: FakeFirestore, me: str
    ) -> None:
        seed_report(fake_db, "r1", CAROL, BOB)

        response = client.post(
            f"{API}/reports/r1/dismiss", json={"notes": "  Banter between friends  "}
        )

        assert response.status_code == 200, response.text
        report = fake_db.data("userReports/r1")
        assert report["state"] == "dismissed"
        assert report["resolvedAt"] is not None
        (action,) = actions(fake_db)
        assert action | {"id": None, "createdAt": None} == {
            "id": None,
            "moderatorUid": me,
            "reportId": "r1",
            "targetType": "user",
            "targetId": BOB,
            "action": "dismiss",
            "notes": "Banter between friends",
            "createdAt": None,
        }
        body = response.json()
        assert body["action"] == "dismiss"
        assert (body["moderatorName"], body["targetName"]) == ("boss", "Bob")
        assert body["id"] == action["id"]

    def test_leaves_the_player_alone(self, client: TestClient, fake_db: FakeFirestore) -> None:
        seed_report(fake_db, "r1", CAROL, BOB)

        client.post(f"{API}/reports/r1/dismiss", json={})

        assert "isBanned" not in fake_db.data(f"users/{BOB}")
        assert "isSocialRestricted" not in fake_db.data(f"users/{BOB}")

    def test_unknown_report(self, client: TestClient, fake_db: FakeFirestore) -> None:
        response = client.post(f"{API}/reports/missing/dismiss", json={})

        assert response.status_code == 404
        assert response.json()["detail"] == REPORT_NOT_FOUND
        assert actions(fake_db) == []

    @pytest.mark.parametrize("state", ["resolved", "dismissed"])
    def test_closed_report(self, client: TestClient, fake_db: FakeFirestore, state: str) -> None:
        seed_report(fake_db, "r1", CAROL, BOB, state=state)

        response = client.post(f"{API}/reports/r1/dismiss", json={})

        assert response.status_code == 409
        assert response.json()["detail"] == REPORT_CLOSED
        assert fake_db.data("userReports/r1")["state"] == state

    def test_notes_are_capped(self, client: TestClient, fake_db: FakeFirestore) -> None:
        seed_report(fake_db, "r1", CAROL, BOB)

        response = client.post(f"{API}/reports/r1/dismiss", json={"notes": "x" * 501})

        assert response.status_code == 422
        assert fake_db.data("userReports/r1")["state"] == "open"


class TestRestrict:
    def test_restricts_and_resolves_their_reports(
        self, client: TestClient, fake_db: FakeFirestore, sign_in_changes: list
    ) -> None:
        seed_report(fake_db, "r1", CAROL, BOB)
        seed_report(fake_db, "r2", MOD, BOB, state="reviewing")
        seed_report(fake_db, "r3", BOB, CAROL)

        response = moderate(client, BOB, "restrict", "Repeated harassment")

        assert response.status_code == 200, response.text
        assert fake_db.data(f"users/{BOB}")["isSocialRestricted"] is True
        assert fake_db.data("userReports/r1")["state"] == "resolved"
        assert fake_db.data("userReports/r2")["state"] == "resolved"
        assert fake_db.data("userReports/r3")["state"] == "open"
        assert sign_in_changes == []  # they can still sign in and play
        (action,) = actions(fake_db)
        assert (action["action"], action["targetId"], action["reportId"]) == (
            "restrict_social",
            BOB,
            None,
        )
        assert action["notes"] == "Repeated harassment"

    def test_lifting_a_restriction(self, client: TestClient, fake_db: FakeFirestore) -> None:
        fake_db.put(f"users/{BOB}", {"uid": BOB, "username": "bob", "isSocialRestricted": True})
        seed_report(fake_db, "r1", CAROL, BOB)

        response = moderate(client, BOB, "unrestrict")

        assert response.status_code == 200
        assert fake_db.data(f"users/{BOB}")["isSocialRestricted"] is False
        assert fake_db.data("userReports/r1")["state"] == "open"  # lifting resolves nothing
        assert [a["action"] for a in actions(fake_db)] == ["unrestrict_social"]

    @pytest.mark.parametrize(
        ("flags", "action", "detail"),
        [
            ({"isSocialRestricted": True}, "restrict", "That player is already restricted."),
            ({}, "unrestrict", "That player isn't restricted."),
            ({"isBanned": True}, "ban", "That player is already banned."),
            ({}, "unban", "That player isn't banned."),
        ],
    )
    def test_no_op_actions_are_conflicts(
        self,
        client: TestClient,
        fake_db: FakeFirestore,
        sign_in_changes: list,
        flags: dict,
        action: str,
        detail: str,
    ) -> None:
        fake_db.put(f"users/{BOB}", {"uid": BOB, "username": "bob", **flags})

        response = moderate(client, BOB, action)

        assert response.status_code == 409
        assert response.json()["detail"] == detail
        assert actions(fake_db) == []
        assert sign_in_changes == []


class TestBan:
    def test_bans_blocks_sign_in_and_resolves_reports(
        self, client: TestClient, fake_db: FakeFirestore, sign_in_changes: list
    ) -> None:
        seed_report(fake_db, "r1", CAROL, BOB)

        response = moderate(client, BOB, "ban")

        assert response.status_code == 200, response.text
        assert fake_db.data(f"users/{BOB}")["isBanned"] is True
        assert sign_in_changes == [(BOB, True)]
        assert fake_db.data("userReports/r1")["state"] == "resolved"
        assert response.json()["action"] == "ban"

    def test_unban_restores_sign_in(
        self, client: TestClient, fake_db: FakeFirestore, sign_in_changes: list
    ) -> None:
        fake_db.put(f"users/{BOB}", {"uid": BOB, "username": "bob", "isBanned": True})

        response = moderate(client, BOB, "unban")

        assert response.status_code == 200
        assert fake_db.data(f"users/{BOB}")["isBanned"] is False
        assert sign_in_changes == [(BOB, False)]
        assert response.json()["action"] == "unban"

    def test_nothing_changes_if_firebase_refuses(
        self, client: TestClient, fake_db: FakeFirestore, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def refuse(uid: str, disabled: bool) -> None:
            raise RuntimeError("Firebase Auth is down")

        monkeypatch.setattr(admin, "set_sign_in_disabled", refuse)
        seed_report(fake_db, "r1", CAROL, BOB)

        with pytest.raises(RuntimeError):
            moderate(client, BOB, "ban")

        assert "isBanned" not in fake_db.data(f"users/{BOB}")
        assert fake_db.data("userReports/r1")["state"] == "open"
        assert actions(fake_db) == []


class TestProtectedAccounts:
    @pytest.mark.parametrize("action", ["restrict", "ban", "unban", "unrestrict"])
    def test_not_yourself(
        self, client: TestClient, fake_db: FakeFirestore, me: str, action: str
    ) -> None:
        response = moderate(client, me, action)

        assert response.status_code == 400
        assert response.json()["detail"] == NOT_YOURSELF
        assert actions(fake_db) == []

    @pytest.mark.parametrize("staff", [MOD, "other-admin"])
    @pytest.mark.parametrize("action", ["restrict", "ban"])
    def test_staff_cannot_be_restricted_or_banned(
        self, client: TestClient, fake_db: FakeFirestore, staff: str, action: str
    ) -> None:
        fake_db.put("users/other-admin", {"uid": "other-admin", "role": "admin"})

        response = moderate(client, staff, action)

        assert response.status_code == 403
        assert response.json()["detail"] == STAFF_PROTECTED
        assert actions(fake_db) == []

    def test_a_flag_set_before_promotion_can_still_be_lifted(
        self, client: TestClient, fake_db: FakeFirestore
    ) -> None:
        fake_db.put(f"users/{MOD}", {"uid": MOD, "role": "moderator", "isSocialRestricted": True})

        response = moderate(client, MOD, "unrestrict")

        assert response.status_code == 200
        assert fake_db.data(f"users/{MOD}")["isSocialRestricted"] is False

    def test_unknown_player(self, client: TestClient, fake_db: FakeFirestore) -> None:
        response = moderate(client, "nobody", "ban")

        assert response.status_code == 404
        assert response.json()["detail"] == PLAYER_NOT_FOUND
        assert fake_db.data("users/nobody") is None

    def test_unknown_action(self, client: TestClient, fake_db: FakeFirestore) -> None:
        response = moderate(client, BOB, "delete")

        assert response.status_code == 422
        assert fake_db.data(f"users/{BOB}") == {"uid": BOB, "username": "bob", "displayName": "Bob"}


class TestModerationOverview:
    def test_empty(self, client: TestClient) -> None:
        assert client.get(f"{API}/moderation").json() == {
            "restricted": [],
            "banned": [],
            "history": [],
        }

    def test_lists_restricted_and_banned_players_by_name(
        self, client: TestClient, fake_db: FakeFirestore
    ) -> None:
        fake_db.put(f"users/{BOB}", {"uid": BOB, "username": "bob", "isSocialRestricted": True})
        fake_db.put(f"users/{CAROL}", {"uid": CAROL, "username": "Carol", "isBanned": True})
        fake_db.put("users/al", {"uid": "al", "username": "al", "isSocialRestricted": True})

        overview = client.get(f"{API}/moderation").json()

        assert overview["restricted"] == [
            {"uid": "al", "name": "al"},
            {"uid": BOB, "name": "bob"},
        ]
        assert overview["banned"] == [{"uid": CAROL, "name": "Carol"}]

    def test_history_is_newest_first_with_names(
        self, client: TestClient, fake_db: FakeFirestore, sign_in_changes: list
    ) -> None:
        seed_report(fake_db, "r1", CAROL, BOB)
        assert client.post(f"{API}/reports/r1/dismiss", json={}).status_code == 200
        assert moderate(client, BOB, "ban", "Final warning ignored").status_code == 200
        assert moderate(client, BOB, "unban").status_code == 200

        history = client.get(f"{API}/moderation").json()["history"]

        assert [h["action"] for h in history] == ["unban", "ban", "dismiss"]
        assert history[1]["notes"] == "Final warning ignored"
        assert history[2]["reportId"] == "r1"
        assert {(h["moderatorName"], h["targetName"]) for h in history} == {("boss", "Bob")}

    def test_history_is_capped(
        self, client: TestClient, fake_db: FakeFirestore, me: str, monkeypatch
    ) -> None:
        monkeypatch.setattr(admin, "HISTORY_LIMIT", 2)
        for i in range(3):
            fake_db.put(
                f"moderationActions/a{i}",
                {
                    "id": f"a{i}",
                    "moderatorUid": me,
                    "reportId": None,
                    "targetType": "user",
                    "targetId": BOB,
                    "action": "dismiss",
                    "notes": "",
                    "createdAt": START + timedelta(minutes=i),
                },
            )

        history = client.get(f"{API}/moderation").json()["history"]

        assert [h["id"] for h in history] == ["a2", "a1"]

    def test_an_automatic_ban_can_be_reviewed_and_lifted(
        self, client: TestClient, fake_db: FakeFirestore, sign_in_changes: list
    ) -> None:
        """Story #88's appeal path: the anti-cheat ban shows up here and unbans as usual."""
        fake_db.put(f"users/{BOB}", {"uid": BOB, "username": "bob", "isBanned": True})
        fake_db.put(
            "moderationActions/anticheat-run1",
            {
                "id": "anticheat-run1",
                "moderatorUid": "system",
                "reportId": None,
                "targetType": "user",
                "targetId": BOB,
                "action": "ban",
                "notes": "Automatic: run run1 had 0.80 ms timing spread over 32 notes.",
                "createdAt": START,
            },
        )

        overview = client.get(f"{API}/moderation").json()
        assert overview["banned"] == [{"uid": BOB, "name": "bob"}]
        assert overview["history"][0]["moderatorName"] == "system"
        assert overview["history"][0]["notes"].startswith("Automatic:")

        assert moderate(client, BOB, "unban").status_code == 200
        assert fake_db.data(f"users/{BOB}")["isBanned"] is False
        assert sign_in_changes == [(BOB, False)]


class TestSignIn:
    """set_sign_in_disabled, with the Firebase Auth calls recorded instead of made."""

    @pytest.fixture
    def auth_calls(self, monkeypatch: pytest.MonkeyPatch) -> list[tuple]:
        from firebase_admin import auth

        calls: list[tuple] = []
        monkeypatch.setattr(
            auth, "update_user", lambda uid, **kw: calls.append(("update", uid, kw))
        )
        monkeypatch.setattr(
            auth, "revoke_refresh_tokens", lambda uid: calls.append(("revoke", uid))
        )
        return calls

    def test_banning_disables_sign_in_and_ends_sessions(self, auth_calls: list) -> None:
        admin.set_sign_in_disabled(BOB, True)

        assert auth_calls == [("update", BOB, {"disabled": True}), ("revoke", BOB)]

    def test_unbanning_only_re_enables_sign_in(self, auth_calls: list) -> None:
        admin.set_sign_in_disabled(BOB, False)

        assert auth_calls == [("update", BOB, {"disabled": False})]

    def test_players_without_a_sign_in_are_skipped(
        self, auth_calls: list, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from firebase_admin import auth

        def missing(uid: str, **_: object) -> None:
            raise auth.UserNotFoundError("No user record found")

        monkeypatch.setattr(auth, "update_user", missing)

        admin.set_sign_in_disabled("seeded-demo-player", True)

        assert auth_calls == []
