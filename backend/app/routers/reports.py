"""Report another player so an admin can review the report"""

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status
from google.cloud.firestore_v1.base_query import FieldFilter

from app.dependencies import CurrentUserDep
from app.firebase import get_firestore_client
from app.schemas import ReportCreate, ReportReason, ReportReceipt

router = APIRouter(prefix="/reports", tags=["reports"])
db = get_firestore_client()

REPORTS = "userReports"
# can't report a player twice before it is resolved
UNRESOLVED_STATES = ["open", "reviewing"]

SELF_REPORT = "You can't report yourself."
OTHER_NEEDS_DETAILS = "Please describe the problem when you choose Other."
PLAYER_NOT_FOUND = "That player could not be found."
DUPLICATE_REPORT = "You already reported this player. An admin will review it soon."

@router.post("", response_model=ReportReceipt, status_code=status.HTTP_201_CREATED)
def report_user(user: CurrentUserDep, payload: ReportCreate) -> ReportReceipt:
    target_uid = payload.target_uid
    description = payload.description.strip()

    if target_uid == user.uid:
        # self report
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=SELF_REPORT)
    if payload.reason == ReportReason.OTHER and not description:
        # report for "other" needs description
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=OTHER_NEEDS_DETAILS)
    if not db.collection("users").document(target_uid).get().exists:
        # user not found
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=PLAYER_NOT_FOUND)

    unresolved = (
        db.collection(REPORTS)
        .where(filter=FieldFilter("reporterUid", "==", user.uid)) # find our reports
        .where(filter=FieldFilter("targetId", "==", target_uid)) # reports on this user
        .where(filter=FieldFilter("state", "in", UNRESOLVED_STATES)) # that are unresolved
        .limit(1)
        .get()
    )
    if unresolved:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=DUPLICATE_REPORT)

    ref = db.collection(REPORTS).document()
    now = datetime.now(UTC)
    ref.set(
        {
            "id": ref.id,
            "reporterUid": user.uid,
            "targetType": "user",
            "targetId": target_uid,
            "reason": payload.reason.value,
            "description": description,
            "state": "open",
            "createdAt": now,
            "resolvedAt": None,
        }
    )

    return ReportReceipt(
        id=ref.id, target_uid=target_uid, reason=payload.reason, state="open", created_at=now
    )