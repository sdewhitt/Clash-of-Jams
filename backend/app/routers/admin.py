"""allow admins to view reports and restrict / ban players"""

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status
from google.cloud.firestore_v1.base_query import FieldFilter

from app.dependencies import AdminUserDep
from app.firebase import get_firestore_client
from app.schemas import (
    ADMIN_ROLES,
    AdminReport,
    ModeratedUser,
    ModerationKind,
    ModerationNote,
    ModerationOverview,
    ModerationRecord,
    ReportedUser,
    UserModeration,
)

router = APIRouter(prefix="/admin", tags=["admin"])
db = get_firestore_client()

UNRESOLVED_STATES = ["open", "reviewing"]
HISTORY_LIMIT = 100

PLAYER_NOT_FOUND = "That player could not be found."
REPORT_NOT_FOUND = "That report could not be found."
REPORT_CLOSED = "That report has already been closed."
NOT_YOURSELF = "You can't moderate your own account."
STAFF_PROTECTED = "Admins and moderators can't be restricted or banned."

# action -> (users/{uid} field, value it sets, history kind, message when already in that state)
USER_ACTIONS = {
    UserModeration.RESTRICT: (
        "isSocialRestricted",
        True,
        ModerationKind.RESTRICT,
        "That player is already restricted.",
    ),
    UserModeration.UNRESTRICT: (
        "isSocialRestricted",
        False,
        ModerationKind.UNRESTRICT,
        "That player isn't restricted.",
    ),
    UserModeration.BAN: ("isBanned", True, ModerationKind.BAN, "That player is already banned."),
    UserModeration.UNBAN: ("isBanned", False, ModerationKind.UNBAN, "That player isn't banned."),
}

def set_sign_in_disabled(uid: str, disabled: bool) -> None:
    """block or restore player's firebase sign in"""
    from firebase_admin import auth

    try:
        auth.update_user(uid, disabled=disabled)
    except auth.UserNotFoundError:
        return
    if disabled:
        auth.revoke_refresh_tokens(uid) # end session


@router.get("/reports", response_model=list[ReportedUser])
def reported_users(_admin: AdminUserDep) -> list[ReportedUser]:
    """unresolved reports grouped by reported player"""
    docs = (
        db.collection("userReports")
        .where(filter=FieldFilter("state", "in", UNRESOLVED_STATES))
        .stream()
    )

    by_target: dict[str, list[dict]] = {}
    for doc in docs:
        report = doc.to_dict()
        by_target.setdefault(report["targetId"], []).append(report)

    reporters = {r["reporterUid"] for reports in by_target.values() for r in reports}
    users = _users(set(by_target) | reporters)

    result = []
    for target_uid, reports in by_target.items():
        reports.sort(key=lambda r: r["createdAt"], reverse=True)
        target = users.get(target_uid, {})
        result.append(
            ReportedUser(
                uid=target_uid,
                name=_name(target, target_uid),
                is_banned=target.get("isBanned", False),
                is_social_restricted=target.get("isSocialRestricted", False),
                reports=[
                    AdminReport(
                        id=r["id"],
                        reporter_uid=r["reporterUid"],
                        reporter_name=_name(users.get(r["reporterUid"], {}), r["reporterUid"]),
                        reason=r["reason"],
                        description=r.get("description", ""),
                        state=r["state"],
                        created_at=r["createdAt"],
                    )
                    for r in reports
                ],
            )
        )
    result.sort(key=lambda user: (len(user.reports), user.reports[0].created_at), reverse=True)
    return result


@router.post("/reports/{report_id}/dismiss", response_model=ModerationRecord)
def dismiss_report(
    report_id: str, admin: AdminUserDep, payload: ModerationNote
) -> ModerationRecord:
    ref = db.collection("userReports").document(report_id)
    snapshot = ref.get()
    if not snapshot.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=REPORT_NOT_FOUND)
    report = snapshot.to_dict()
    if report["state"] not in UNRESOLVED_STATES:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=REPORT_CLOSED)

    now = datetime.now(UTC)
    ref.update({"state": "dismissed", "resolvedAt": now})
    target_uid = report["targetId"]
    return _record(admin.uid, ModerationKind.DISMISS, target_uid, payload.notes, now, report_id)


@router.post("/users/{uid}/{action}", response_model=ModerationRecord)
def moderate_user(
    uid: str, action: UserModeration, admin: AdminUserDep, payload: ModerationNote
) -> ModerationRecord:
    if uid == admin.uid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=NOT_YOURSELF)
    ref = db.collection("users").document(uid)
    snapshot = ref.get()
    if not snapshot.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=PLAYER_NOT_FOUND)
    user = snapshot.to_dict()

    field, value, kind, already = USER_ACTIONS[action]
    if value and user.get("role") in ADMIN_ROLES:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=STAFF_PROTECTED)
    if user.get(field, False) == value:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=already)

    if field == "isBanned":
        set_sign_in_disabled(uid, value)
    now = datetime.now(UTC)
    ref.update({field: value, "updatedAt": now})
    if value:
        _resolve_open_reports(uid, now)
    return _record(admin.uid, kind, uid, payload.notes, now)


@router.get("/moderation", response_model=ModerationOverview)
def moderation_overview(_admin: AdminUserDep) -> ModerationOverview:
    """Active restrictions and bans, and the most recent actions, newest first."""

    def flagged(field: str) -> list[ModeratedUser]:
        docs = db.collection("users").where(filter=FieldFilter(field, "==", True)).stream()
        users = [ModeratedUser(uid=doc.id, name=_name(doc.to_dict(), doc.id)) for doc in docs]
        return sorted(users, key=lambda user: user.name.lower())

    actions = [
        doc.to_dict()
        for doc in db.collection("moderationActions")
        .order_by("createdAt", direction="DESCENDING")
        .limit(HISTORY_LIMIT)
        .stream()
    ]
    users = _users({a["moderatorUid"] for a in actions} | {a["targetId"] for a in actions})
    history = [_to_record(action, users) for action in actions]
    return ModerationOverview(
        restricted=flagged("isSocialRestricted"), banned=flagged("isBanned"), history=history
    )


def _resolve_open_reports(uid: str, now: datetime) -> None:
    """Acting on a player closes the reports that led to it."""
    reports = (
        db.collection("userReports")
        .where(filter=FieldFilter("targetId", "==", uid))
        .where(filter=FieldFilter("state", "in", UNRESOLVED_STATES))
        .stream()
    )
    for report in reports:
        report.reference.update({"state": "resolved", "resolvedAt": now})


def _record(
    moderator_uid: str,
    kind: ModerationKind,
    target_uid: str,
    notes: str,
    now: datetime,
    report_id: str | None = None,
) -> ModerationRecord:
    ref = db.collection("moderationActions").document()
    action = {
        "id": ref.id,
        "moderatorUid": moderator_uid,
        "reportId": report_id,
        "targetType": "user",
        "targetId": target_uid,
        "action": kind.value,
        "notes": notes.strip(),
        "createdAt": now,
    }
    ref.set(action)
    return _to_record(action, _users({moderator_uid, target_uid}))


def _to_record(action: dict, users: dict[str, dict]) -> ModerationRecord:
    return ModerationRecord(
        id=action["id"],
        action=action["action"],
        moderator_uid=action["moderatorUid"],
        moderator_name=_name(users.get(action["moderatorUid"], {}), action["moderatorUid"]),
        target_uid=action["targetId"],
        target_name=_name(users.get(action["targetId"], {}), action["targetId"]),
        report_id=action.get("reportId"),
        notes=action.get("notes", ""),
        created_at=action["createdAt"],
    )


def _users(uids: set[str]) -> dict[str, dict]:
    refs = [db.collection("users").document(uid) for uid in uids if uid and "/" not in uid]
    return {snap.id: snap.to_dict() for snap in db.get_all(refs) if snap.exists}


def _name(user: dict, uid: str) -> str:
    return user.get("displayName") or user.get("username") or uid