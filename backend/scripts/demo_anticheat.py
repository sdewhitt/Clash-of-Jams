"""Seed a short public piano scenario for presenting user story #88 (anti-cheat).

20 notes, the fewest the detector judges (algs.anticheat.MIN_NOTES), at 240 bpm: about
seven seconds from Start to results, count-in included. Play it with the dev-only
"Auto-play (demo)" input and the perfectly timed run is flagged, and the player banned.

Local emulators only. Reuses the two demo accounts from demo_elo: the first is the player,
the second is made an admin. Safe to rerun between rehearsals: it lifts the player's ban.
Run from backend/ with the emulator variables from the README exported.
"""

import os
from datetime import UTC, datetime
from urllib.parse import urlsplit

import firebase_admin
from demo_elo import PROJECT, seed_users
from firebase_admin import auth
from google.auth.credentials import AnonymousCredentials
from google.cloud.firestore import Client

SCENARIO_ID = "anticheat-demo-piano"
PLAYER_EMAIL = "elo-demo@example.test"
# C major up and back down, then up to the fifth: 20 notes.
PITCHES = [60, 62, 64, 65, 67, 69, 71, 72, 71, 69, 67, 65, 64, 62, 60, 62, 64, 65, 67, 72]


def main():
    for key in ("FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST"):
        if urlsplit("http://" + os.getenv(key, "")).hostname not in ("127.0.0.1", "localhost"):
            raise SystemExit("Explicit local Auth and Firestore emulator hosts are required.")
    db = Client(project=PROJECT, credentials=AnonymousCredentials())
    firebase_admin.initialize_app(AnonymousCredentials(), {"projectId": PROJECT})
    try:
        lift_ban(db)
        uids = seed_users(db, os.environ["FIREBASE_AUTH_EMULATOR_HOST"])
        # The API's /admin routes read the token claim; the app's admin page reads users/{uid}.
        auth.set_custom_user_claims(uids[1], {"role": "admin"})
        db.document("users/" + uids[1]).update({"role": "admin"})
        now = datetime.now(UTC)
        scenario = db.document("scenarios/" + SCENARIO_ID)
        batch = db.batch()
        batch.set(
            scenario,
            {
                "id": SCENARIO_ID,
                "title": "Anti-cheat demo",
                "description": "Twenty quick notes for showing fabricated-run detection.",
                "authorUid": uids[1],
                "instrument": "piano",
                "visibility": "public",
                "authorDifficulty": 1,
                "crowdDifficulty": None,
                "currentVersionId": "v1",
                "currentVersionNumber": 1,
                "createdAt": now,
                "updatedAt": now,
            },
        )
        batch.set(
            scenario.collection("versions").document("v1"),
            {
                "id": "v1",
                "scenarioId": SCENARIO_ID,
                "versionNumber": 1,
                "createdByUid": uids[1],
                "createdAt": now,
                "durationMs": len(PITCHES) * 250,
                "scoringRules": {
                    "pitchWeight": 0.4,
                    "rhythmWeight": 0.4,
                    "completenessWeight": 0.2,
                    "hitWindowMs": 100,
                    "pitchToleranceCents": 50,
                },
                "chart": {
                    "keySignature": 0,
                    "tempoMap": [{"atBeat": 0, "bpm": 240, "timeSigNum": 4, "timeSigDen": 4}],
                    "parts": [
                        {
                            "partId": "lead",
                            "name": "Piano",
                            "instrument": "piano",
                            "notes": [
                                {
                                    "index": index,
                                    "midiPitch": pitch,
                                    "startBeat": index,
                                    "durationBeats": 1,
                                    "velocity": 90,
                                }
                                for index, pitch in enumerate(PITCHES)
                            ],
                        }
                    ],
                },
            },
        )
        batch.commit()
        print(f"Scenario ready: /play/{SCENARIO_ID}")
        print(f"Player: {PLAYER_EMAIL} (not banned)")
        print("Admin:  elo-opponent@example.test")
        print("Password for both: EloDemo123!")
    finally:
        db.close()


def lift_ban(db) -> None:
    """Undo the last rehearsal's ban, so the player can sign in and be seeded again."""
    try:
        uid = auth.get_user_by_email(PLAYER_EMAIL).uid
    except auth.UserNotFoundError:
        return
    auth.update_user(uid, disabled=False)
    profile = db.document("users/" + uid)
    if profile.get().exists:
        profile.update({"isBanned": False})


if __name__ == "__main__":
    main()
