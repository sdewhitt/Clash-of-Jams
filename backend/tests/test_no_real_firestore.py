"""Tests never reach the real Firestore: every router uses the in-memory fake."""

import importlib
import pkgutil

import pytest

import app.firebase
import app.routers
from app import dependencies
from app.firebase import get_firestore_client
from app.services import account_deletion
from tests.fake_firestore import FakeFirestore


def _router_modules():
    for module_info in pkgutil.iter_modules(app.routers.__path__):
        yield importlib.import_module(f"app.routers.{module_info.name}")


def test_every_router_database_is_the_in_memory_fake(fake_db):
    routers_with_db = [module for module in _router_modules() if hasattr(module, "db")]

    assert routers_with_db, "expected at least one router with a module-level db"
    for module in routers_with_db:
        assert module.db is fake_db, f"{module.__name__} is not using the fake database"


def test_services_get_the_in_memory_fake(fake_db):
    assert account_deletion.get_firestore_client() is fake_db
    assert isinstance(get_firestore_client(), FakeFirestore)


@pytest.mark.parametrize(
    "ensure_firebase", [app.firebase.ensure_firebase, dependencies.ensure_firebase]
)
def test_loading_real_credentials_is_refused(ensure_firebase):
    with pytest.raises(RuntimeError, match="must not initialize"):
        ensure_firebase()