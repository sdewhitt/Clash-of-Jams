"""
Make a player an admin or moderator, or a regular player again.

Sets the role in both places it is read: the "role" claim on their sign-in token, which
the API's /admin routes check, and users/{uid}.role, which the app's admin page and
firestore.rules check. They must sign out and back in before the API sees the change.

    cd backend && .venv/bin/python scripts/set_role.py <username or uid> admin|moderator|user
"""

import argparse
import sys

from firebase_admin import auth

from app.firebase import get_firestore_client
from app.schemas import Role


def find_uid(db, player: str) -> str | None:
    """Accept a uid, or a username looked up through its usernames/ reservation."""
    if "/" in player:
        return None
    if db.collection("users").document(player).get().exists:
        return player
    reservation = db.collection("usernames").document(player.lower()).get()
    return reservation.to_dict()["uid"] if reservation.exists else None


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("player", help="their username or uid")
    parser.add_argument("role", choices=[role.value for role in Role])
    args = parser.parse_args()

    db = get_firestore_client()
    uid = find_uid(db, args.player)
    if uid is None:
        sys.exit(f"No player has the username or uid {args.player!r}.")

    # Keep any other custom claims; a regular player simply has no role claim.
    claims = dict(auth.get_user(uid).custom_claims or {})
    claims.pop("role", None)
    if args.role != Role.USER:
        claims["role"] = args.role
    auth.set_custom_user_claims(uid, claims or None)
    db.collection("users").document(uid).update({"role": args.role})

    print(f"{args.player} ({uid}) is now {args.role}. They need to sign out and back in.")


if __name__ == "__main__":
    main()