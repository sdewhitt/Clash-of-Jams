"""Moderation helpers shared by the admin API (story #3) and automatic bans (story #88)."""

# moderationActions.moderatorUid for actions the server takes on its own.
SYSTEM_MODERATOR = "system"


def set_sign_in_disabled(uid: str, disabled: bool) -> None:
    """block or restore player's firebase sign in"""
    from firebase_admin import auth

    try:
        auth.update_user(uid, disabled=disabled)
    except auth.UserNotFoundError:
        return
    if disabled:
        auth.revoke_refresh_tokens(uid) # end session
