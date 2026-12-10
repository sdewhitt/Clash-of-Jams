"""Test fixtures. Auth is disabled here, so routes see a fixed dev uid, and every
router talks to an in-memory Firestore instead of the real database."""

import importlib
import pkgutil
import sys

import pytest
from fastapi.testclient import TestClient

import app.firebase
from app.config import get_settings
from tests.fake_firestore import FakeFirestore

# Several routers build their Firestore client at import time (`db = get_firestore_client()`).
# Swap the getter before any test imports them, so no test can create a real client or need
# Google credentials. The fake_db fixture below then gives each test a fresh database.
_test_db = FakeFirestore()


def _fake_firestore_client() -> FakeFirestore:
    # FastAPI keys dependency overrides by callable identity.
    return _test_db


def _refuse_real_firebase() -> None:
    raise RuntimeError("Tests must not initialize Firebase with real credentials.")


app.firebase.get_firestore_client = _fake_firestore_client
app.firebase.ensure_firebase = _refuse_real_firebase


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("AUTH_DISABLED", "true")
    get_settings.cache_clear()

    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client

    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def fake_db(monkeypatch: pytest.MonkeyPatch) -> FakeFirestore:
    """Point every router at an in-memory Firestore, so no test can write to the real one.

    Applies to every test automatically; ask for it by name to seed or inspect the data.
    """
    import app.routers
    from app.services import account_deletion

    db = FakeFirestore()
    monkeypatch.setattr(sys.modules[__name__], "_test_db", db)
    from app import main
    from app.routers import account, communities, playlists, ratings, scenarios

    monkeypatch.setattr(account, "get_firestore_client", lambda: db)
    monkeypatch.setattr(account, "make_profile_private", account.make_profile_private.to_wrap)
    for name in (
        "_create_community",
        "_join_public_community",
        "_send_request",
        "_resolve_request",
        "_leave_community",
        "_ban_community_member",
        "_unban_community_member",
        "_change_member_role",
    ):
        monkeypatch.setattr(communities, name, getattr(communities, name).to_wrap)
    monkeypatch.setattr(main, "get_firestore_client", lambda: db)
    monkeypatch.setattr(account_deletion, "get_firestore_client", lambda: db)
    for module_info in pkgutil.iter_modules(app.routers.__path__):
        module = importlib.import_module(f"app.routers.{module_info.name}")
        if hasattr(module, "db"):
            monkeypatch.setattr(module, "db", db)
    # The real @transactional wrapper drives a server-side transaction; run its body directly.
    monkeypatch.setattr(
        ratings, "upsert_review_transaction", ratings.upsert_review_transaction.to_wrap
    )
    for name in ("_create_playlist", "_update_playlist", "_delete_playlist",
                 "_add_scenario", "_remove_scenario", "_restore_scenario", "_reorder_playlist"):
        monkeypatch.setattr(playlists, name, getattr(playlists, name).to_wrap)
    # The public catalog cache would otherwise carry one test's scenarios into the next.
    monkeypatch.setattr(scenarios, "_public_catalog", None)
    return db


@pytest.fixture
def me(client: TestClient) -> str:
    """The uid every request is made as, while auth is disabled."""
    return get_settings().auth_dev_uid
