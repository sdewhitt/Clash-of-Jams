"""
Account deletion (scheduling, restoring and the final purge) against the Firestore
emulator, since it relies on real transactions, array_contains and collection groups.

Each test gets its own demo project, so purge_due_accounts only ever sees that test's
accounts. Firebase Auth and Storage are replaced with recorders.
"""

import logging
import os
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from firebase_admin import auth as firebase_auth
from google.api_core.exceptions import NotFound
from google.auth.credentials import AnonymousCredentials
from google.cloud.firestore import Client

from app.services import account_deletion
from app.services.account_deletion import GRACE_PERIOD, AccountDeletionError

pytestmark = pytest.mark.skipif(
    not os.getenv("FIRESTORE_EMULATOR_HOST"), reason="Requires the Firestore emulator"
)

UID = "leaver"
FRIEND = "friend"
NOW = datetime.now(UTC)
SIGNED_IN = int(NOW.timestamp()) - 60


@pytest.fixture
def db(monkeypatch: pytest.MonkeyPatch) -> Client:
    host = os.environ["FIRESTORE_EMULATOR_HOST"]
    assert host.startswith(("127.0.0.1:", "localhost:")), "Tests require a local emulator"
    client = Client(project=f"demo-deletion-{uuid4().hex[:12]}", credentials=AnonymousCredentials())
    monkeypatch.setattr(account_deletion, "get_firestore_client", lambda: client)
    return client


@pytest.fixture
def auth_calls(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str]]:
    """Firebase Auth, recorded. A uid in `missing` has no Auth account."""
    calls: list[tuple[str, str]] = []

    def delete_user(uid: str) -> None:
        calls.append(("delete", uid))
        if uid.startswith("no-auth"):
            raise firebase_auth.UserNotFoundError("gone")

    monkeypatch.setattr(
        account_deletion,
        "auth",
        SimpleNamespace(
            revoke_refresh_tokens=lambda uid: calls.append(("revoke", uid)),
            delete_user=delete_user,
            UserNotFoundError=firebase_auth.UserNotFoundError,
        ),
    )
    return calls


def put(db: Client, path: str, data: dict) -> None:
    db.document(path).set(data)


def data(db: Client, path: str) -> dict | None:
    return db.document(path).get().to_dict()


def seed_account(db: Client, uid: str = UID, *, public: bool = True, friend: str = FRIEND) -> None:
    put(
        db,
        f"users/{uid}",
        {
            "uid": uid,
            "username": uid,
            "isProfilePublic": public,
            "friends": [friend],
            "communities": ["jazz"],
        },
    )
    if public:
        put(
            db,
            f"publicProfile/{uid}",
            {
                "uid": uid,
                "username": uid,
                "bio": "hi",
                "friends": [friend],
                "communities": ["jazz"],
            },
        )
    put(db, f"userStatus/{uid}", {"dnd": False})


def schedule(uid: str = UID, auth_time: int = SIGNED_IN, now: datetime = NOW):
    return account_deletion.schedule(uid, auth_time, now)


class TestAccess:
    def test_status_for_an_account_with_no_marker(self, db: Client) -> None:
        assert account_deletion.status_for(UID) == {}

    @pytest.mark.parametrize(
        ("account", "auth_time", "allowed"),
        [
            ({}, 0, True),
            ({"state": "active", "authAfter": 100}, 101, True),
            ({"state": "active", "authAfter": 100}, 100, False),
            ({"state": "pending_deletion", "authAfter": 100}, 200, False),
        ],
    )
    def test_allows_access(self, account: dict, auth_time: int, allowed: bool) -> None:
        assert account_deletion.allows_access(account, auth_time) is allowed


class TestSchedule:
    def test_hides_the_profile_and_keeps_a_backup(self, db: Client, auth_calls: list) -> None:
        seed_account(db)

        deadline = schedule()

        assert deadline == NOW + GRACE_PERIOD
        assert data(db, f"users/{UID}")["isProfilePublic"] is False
        assert data(db, f"publicProfile/{UID}") is None
        assert data(db, f"userStatus/{UID}") is None
        backup = data(db, f"accountDeletions/{UID}/private/profile")
        assert backup["wasPublic"] is True
        assert backup["publicProfile"] == {"uid": UID, "username": UID, "bio": "hi"}
        marker = data(db, f"accountDeletions/{UID}")
        assert marker["state"] == "pending_deletion"
        assert marker["authAfter"] == int(NOW.timestamp())
        assert auth_calls == [("revoke", UID)]

    def test_scheduling_twice_keeps_the_first_deadline(self, db: Client, auth_calls: list) -> None:
        seed_account(db)
        first = schedule()

        again = schedule(now=NOW + timedelta(days=1))

        assert again == first
        assert auth_calls == [("revoke", UID)]

    def test_a_private_profile_has_nothing_public_to_back_up(
        self, db: Client, auth_calls: list
    ) -> None:
        seed_account(db, public=False)

        schedule()

        backup = data(db, f"accountDeletions/{UID}/private/profile")
        assert backup == {"wasPublic": False, "publicProfile": None}

    def test_an_account_with_no_profile_can_still_be_scheduled(
        self, db: Client, auth_calls: list
    ) -> None:
        schedule()

        assert data(db, f"accountDeletions/{UID}")["state"] == "pending_deletion"
        assert data(db, f"users/{UID}") is None

    def test_a_purged_account_cannot_be_scheduled_again(self, db: Client, auth_calls: list) -> None:
        put(db, f"accountDeletions/{UID}", {"state": "purged", "purgeAt": NOW})

        with pytest.raises(AccountDeletionError, match="recovery window has ended"):
            schedule()

    def test_a_failed_token_revocation_does_not_undo_the_schedule(
        self, db: Client, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        def refuse(uid: str) -> None:
            raise RuntimeError("Auth is down")

        monkeypatch.setattr(account_deletion, "auth", SimpleNamespace(revoke_refresh_tokens=refuse))
        seed_account(db)

        with caplog.at_level(logging.ERROR):
            assert schedule() == NOW + GRACE_PERIOD

        assert data(db, f"accountDeletions/{UID}")["state"] == "pending_deletion"
        assert "Could not revoke refresh tokens" in caplog.text


class TestRestore:
    def test_brings_the_profile_back_with_current_friends(
        self, db: Client, auth_calls: list
    ) -> None:
        seed_account(db)
        schedule()
        # Friends and communities can change while the account waits.
        db.document(f"users/{UID}").update({"friends": ["new-friend"], "communities": []})

        account_deletion.restore(UID, int(NOW.timestamp()) + 1, NOW + timedelta(days=1))

        assert data(db, f"users/{UID}")["isProfilePublic"] is True
        assert data(db, f"publicProfile/{UID}") == {
            "uid": UID,
            "username": UID,
            "bio": "hi",
            "friends": ["new-friend"],
            "communities": [],
        }
        assert data(db, f"accountDeletions/{UID}/private/profile") is None
        assert data(db, f"accountDeletions/{UID}") == {
            "state": "active",
            "authAfter": int(NOW.timestamp()),
        }

    def test_restoring_a_private_profile_leaves_it_private(
        self, db: Client, auth_calls: list
    ) -> None:
        seed_account(db, public=False)
        schedule()

        account_deletion.restore(UID, int(NOW.timestamp()) + 1, NOW + timedelta(days=1))

        assert data(db, f"users/{UID}")["isProfilePublic"] is False
        assert data(db, f"publicProfile/{UID}") is None

    def test_nothing_to_restore(self, db: Client) -> None:
        account_deletion.restore(UID, SIGNED_IN, NOW)

        assert data(db, f"accountDeletions/{UID}") is None

    def test_after_the_grace_period(self, db: Client, auth_calls: list) -> None:
        seed_account(db)
        schedule()

        with pytest.raises(AccountDeletionError, match="recovery window has ended"):
            account_deletion.restore(UID, int(NOW.timestamp()) + 1, NOW + GRACE_PERIOD)

    def test_needs_a_fresh_sign_in(self, db: Client, auth_calls: list) -> None:
        seed_account(db)
        schedule()

        with pytest.raises(AccountDeletionError, match="Sign out and sign in again"):
            account_deletion.restore(UID, int(NOW.timestamp()), NOW + timedelta(days=1))


class TestPurge:
    def seed_world(self, db: Client) -> None:
        """The leaver's account and everything they touched, plus a friend's."""
        seed_account(db)
        seed_account(db, FRIEND, friend=UID)
        put(db, f"userSettings/{UID}", {"theme": "default"})
        put(db, f"userPreferences/{UID}", {"preferredInstrument": "piano"})
        put(db, f"usernames/{UID}", {"uid": UID})
        put(db, f"users/{UID}/skillRatings/piano", {"elo": 400})
        put(db, "runs/run-1", {"userUid": UID, "matchParticipantUid": None})
        put(db, "playlists/mine", {"ownerUid": UID})
        put(db, "friendRequests/req", {"initiatorUid": FRIEND, "potentialFriends": [FRIEND, UID]})
        put(db, "friendships/pair", {"uidA": FRIEND, "uidB": UID, "friends": [FRIEND, UID]})
        put(db, "mediaAssets/asset", {"ownerUid": UID})

        # A scenario the leaver wrote, reviewed by the friend.
        put(db, "scenarios/theirs", {"authorUid": UID, "ratingCount": 1, "avgRating": 4})
        put(db, "scenarios/theirs/versions/v1", {"versionNumber": 1})
        put(db, "scenarioReviews/theirs_friend", {"scenarioId": "theirs", "reviewerUid": FRIEND})
        # Reviews the leaver left on the friend's scenarios.
        put(db, "scenarios/friends", {"authorUid": FRIEND, "ratingCount": 2, "avgRating": 4.0})
        put(
            db,
            "scenarioReviews/friends_leaver",
            {"scenarioId": "friends", "reviewerUid": UID, "rating": 5},
        )
        put(db, "scenarios/solo", {"authorUid": FRIEND, "ratingCount": 1, "avgRating": 2.0})
        put(
            db,
            "scenarioReviews/solo_leaver",
            {"scenarioId": "solo", "reviewerUid": UID, "rating": 2},
        )

        # A finished match against the friend, and an abandoned one.
        put(
            db,
            "matches/done",
            {
                "participantUids": [UID, FRIEND],
                "hostUid": UID,
                "winnerUid": FRIEND,
                "state": "complete",
                "createdAt": NOW,
                "matchmaking": {"instrument": "guitar"},
            },
        )
        put(db, f"matches/done/participants/{UID}", {"partId": "lead", "finalScore": 800})
        put(db, f"matches/done/participants/{FRIEND}", {"partId": "lead"})
        put(db, f"users/{FRIEND}/skillRatings/guitar/history/done", {"opponentUid": UID})
        put(
            db,
            "matches/abandoned",
            {
                "participantUids": [UID, FRIEND],
                "hostUid": FRIEND,
                "state": "lobby",
                "createdAt": NOW,
            },
        )
        put(db, f"matches/abandoned/participants/{UID}", {"partId": "lead"})
        put(db, f"matches/abandoned/participants/{FRIEND}", {"partId": "lead"})

        # The leaver's own community, and their membership in the friend's.
        put(db, "communities/mine", {"ownerUid": UID, "memberCount": 2})
        put(db, f"communities/mine/members/{UID}", {"uid": UID, "role": "owner"})
        put(db, f"communities/mine/members/{FRIEND}", {"uid": FRIEND, "role": "member"})
        put(db, "playlists/club", {"ownerUid": FRIEND, "communityId": "mine"})
        db.document(f"users/{FRIEND}").update({"communities": ["mine", "jazz"]})
        put(db, "communities/jazz", {"ownerUid": FRIEND, "memberCount": 2})
        put(db, f"communities/jazz/members/{UID}", {"uid": UID, "role": "member"})
        put(db, f"communities/jazz/requests/jazz_{UID}", {"status": "accepted"})

        put(
            db,
            f"accountDeletions/{UID}",
            {
                "state": "pending_deletion",
                "purgeAt": NOW - timedelta(minutes=1),
                "authAfter": 1,
            },
        )
        put(db, f"accountDeletions/{UID}/private/profile", {"wasPublic": True})

    def test_erases_the_account_and_scrubs_what_others_keep(
        self, db: Client, auth_calls: list
    ) -> None:
        self.seed_world(db)

        account_deletion.purge_due_accounts()

        for gone in (
            f"users/{UID}",
            f"publicProfile/{UID}",
            f"userSettings/{UID}",
            f"userPreferences/{UID}",
            f"usernames/{UID}",
            f"users/{UID}/skillRatings/piano",
            "runs/run-1",
            "playlists/mine",
            "friendRequests/req",
            "friendships/pair",
            "mediaAssets/asset",
            "scenarios/theirs",
            "scenarios/theirs/versions/v1",
            "scenarioReviews/theirs_friend",
            "scenarioReviews/friends_leaver",
            "scenarioReviews/solo_leaver",
            "matches/abandoned",
            f"matches/abandoned/participants/{FRIEND}",
            f"matches/done/participants/{UID}",
            "communities/mine",
            f"communities/mine/members/{FRIEND}",
            "playlists/club",
            f"communities/jazz/members/{UID}",
            f"communities/jazz/requests/jazz_{UID}",
            f"accountDeletions/{UID}/private/profile",
        ):
            assert data(db, gone) is None, gone

        # The friend keeps their account, minus the leaver.
        assert data(db, f"users/{FRIEND}")["friends"] == []
        assert data(db, f"users/{FRIEND}")["communities"] == ["jazz"]
        assert data(db, f"publicProfile/{FRIEND}")["friends"] == []
        assert data(db, "communities/jazz")["memberCount"] == 1
        # Ratings on the friend's scenarios drop the leaver's review.
        assert data(db, "scenarios/friends") == {
            "authorUid": FRIEND,
            "ratingCount": 1,
            "avgRating": 3.0,
        }
        assert data(db, "scenarios/solo")["avgRating"] is None
        # A finished match keeps its result under an anonymous player.
        done = data(db, "matches/done")
        anonymous = done["hostUid"]
        assert anonymous.startswith("deleted-")
        assert done["participantUids"] == [anonymous, FRIEND]
        assert done["winnerUid"] == FRIEND
        assert done["matchmaking"] == {"instrument": "guitar", "scenarioTitle": "Past match"}
        assert data(db, f"matches/done/participants/{anonymous}")["finalScore"] == 800
        history = data(db, f"users/{FRIEND}/skillRatings/guitar/history/done")
        assert history == {"opponentUid": anonymous}

        marker = data(db, f"accountDeletions/{UID}")
        assert marker["state"] == "purged"
        assert ("delete", UID) in auth_calls

    def test_a_player_without_an_auth_account_is_still_purged(
        self, db: Client, auth_calls: list
    ) -> None:
        uid = "no-auth-player"
        seed_account(db, uid)
        put(db, f"accountDeletions/{uid}", {"state": "pending_deletion", "purgeAt": NOW})

        account_deletion.purge_due_accounts()

        assert data(db, f"users/{uid}") is None
        assert data(db, f"accountDeletions/{uid}")["state"] == "purged"

    def test_leaves_accounts_that_are_not_due(self, db: Client, auth_calls: list) -> None:
        seed_account(db)
        put(
            db,
            f"accountDeletions/{UID}",
            {
                "state": "pending_deletion",
                "purgeAt": NOW + timedelta(days=1),
            },
        )

        account_deletion.purge_due_accounts()

        assert data(db, f"users/{UID}") is not None
        assert auth_calls == []

    def test_clears_an_expired_purged_marker(self, db: Client, auth_calls: list) -> None:
        put(db, f"accountDeletions/{UID}", {"state": "purged", "purgeAt": NOW - timedelta(hours=1)})

        account_deletion.purge_due_accounts()

        assert data(db, f"accountDeletions/{UID}") is None
        assert auth_calls == []

    def test_a_failure_leaves_the_account_to_retry_later(
        self, db: Client, auth_calls: list, caplog: pytest.LogCaptureFixture
    ) -> None:
        seed_account(db)
        put(db, f"accountDeletions/{UID}", {"state": "pending_deletion", "purgeAt": NOW})
        put(db, "mediaAssets/escape", {"ownerUid": UID, "storagePath": "users/someone-else/x.png"})

        with caplog.at_level(logging.ERROR):
            account_deletion.purge_due_accounts()

        marker = data(db, f"accountDeletions/{UID}")
        assert marker["state"] == "purging"
        assert marker["purgeAt"] > datetime.now(UTC)
        assert data(db, f"users/{UID}") is not None
        assert "will retry after its lease expires" in caplog.text


class TestStorage:
    @pytest.fixture
    def asset(self, db: Client) -> None:
        put(db, "mediaAssets/song", {"ownerUid": UID, "storagePath": f"users/{UID}/song.wav"})
        put(db, "mediaAssets/gone", {"ownerUid": UID, "storagePath": f"users/{UID}/gone.wav"})

    def test_deletes_the_owned_files(
        self, db: Client, asset: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        deleted: list[str] = []

        class Blob:
            def __init__(self, path: str) -> None:
                self.path = path

            def delete(self) -> None:
                if self.path.endswith("gone.wav"):
                    raise NotFound("already deleted")
                deleted.append(self.path)

        monkeypatch.setenv("STORAGE_EMULATOR_HOST", "127.0.0.1:9199")
        monkeypatch.setattr(
            account_deletion, "get_settings", lambda: SimpleNamespace(firebase_storage_bucket="b")
        )
        monkeypatch.setattr(
            account_deletion,
            "storage",
            SimpleNamespace(bucket=lambda name: SimpleNamespace(blob=Blob)),
        )

        account_deletion._erase_storage(db, UID)

        assert deleted == [f"users/{UID}/song.wav"]
        assert data(db, "mediaAssets/song") is None
        assert data(db, "mediaAssets/gone") is None

    def test_needs_a_storage_emulator_next_to_the_firestore_emulator(
        self, db: Client, asset: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("STORAGE_EMULATOR_HOST", raising=False)

        with pytest.raises(RuntimeError, match="Storage emulator is required"):
            account_deletion._erase_storage(db, UID)

        assert data(db, "mediaAssets/song") is not None

    def test_needs_a_bucket_name(
        self, db: Client, asset: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("STORAGE_EMULATOR_HOST", "127.0.0.1:9199")
        monkeypatch.setattr(
            account_deletion, "get_settings", lambda: SimpleNamespace(firebase_storage_bucket="")
        )

        with pytest.raises(RuntimeError, match="FIREBASE_STORAGE_BUCKET is required"):
            account_deletion._erase_storage(db, UID)
