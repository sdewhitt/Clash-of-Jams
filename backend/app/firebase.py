import functools
import random
import time

from firebase_admin import firestore
from google.api_core.exceptions import Aborted

from app.config import get_settings

_firebase_ready = False


def ensure_firebase() -> None:
    """Initialize the Admin SDK once, on first use."""
    global _firebase_ready
    if _firebase_ready:
        return

    import firebase_admin
    from firebase_admin import credentials

    if not firebase_admin._apps:
        settings = get_settings()
        cred = (
            credentials.Certificate(settings.google_application_credentials)
            if settings.google_application_credentials
            else credentials.ApplicationDefault()
        )
        firebase_admin.initialize_app(cred, {"projectId": settings.firebase_project_id})
    _firebase_ready = True


def get_firestore_client():
    ensure_firebase()
    return firestore.client()


# Firestore's own transaction retries fire immediately. When several transactions read the
# same documents and then write them (both players finalizing one match, two matchmaking
# workers claiming one player), they can deadlock again on every retry until the SDK gives
# up. Running the whole transaction again after a random pause breaks the tie.
TRANSACTION_ATTEMPTS = 5
TRANSACTION_BACKOFF_SECONDS = 0.2


def transactional(to_wrap):
    """Like firestore.transactional, but survives repeated lock contention."""

    @functools.wraps(to_wrap)
    def run(transaction, *args, **kwargs):
        for attempt in range(1, TRANSACTION_ATTEMPTS + 1):
            try:
                return firestore.transactional(to_wrap)(transaction, *args, **kwargs)
            except ValueError as error:
                # The SDK raises ValueError from Aborted once its own retries run out.
                # Any other ValueError (validation, MatchRatingError, ...) is never retried.
                if not isinstance(error.__cause__, Aborted) or attempt == TRANSACTION_ATTEMPTS:
                    raise
                time.sleep(random.uniform(0, TRANSACTION_BACKOFF_SECONDS * attempt))

    run.to_wrap = to_wrap  # tests run the body directly, as with firestore.transactional
    return run
