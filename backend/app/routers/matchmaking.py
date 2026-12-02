"""Authenticated queue entry, heartbeat/status, and ticket-scoped cancellation."""

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Path

from app.dependencies import CurrentUserDep
from app.services.matchmaking import MatchmakingService
from app.services.matchmaking_models import QueueCancel, QueueJoin, QueueStatus
from app.services.matchmaking_store import MatchmakingError

from app.services.matchmaking_models import (
    AcceptMatchInvitationRequest,
    MatchInvitationActionRequest,
    CreateMatchInvitationRequest,
    MatchInvitationResponse,
    QueueCancel,
    QueueJoin,
    QueueStatus,
)

router = APIRouter(prefix="/matchmaking", tags=["matchmaking"])
logger = logging.getLogger(__name__)


def get_matchmaker(request: Request) -> MatchmakingService:
    return request.app.state.matchmaking


MatchmakerDep = Annotated[MatchmakingService, Depends(get_matchmaker)]


def _call(operation, *args):
    try:
        return operation(*args)
    except MatchmakingError as error:
        raise HTTPException(status_code=error.status, detail=str(error)) from error
    except Exception as error:
        logger.exception("Matchmaking persistence operation failed")
        raise HTTPException(
            status_code=503, detail="Multiplayer is temporarily unavailable. Try again."
        ) from error


@router.post("/queue", response_model=QueueStatus)
def join_queue(payload: QueueJoin, user: CurrentUserDep, matchmaker: MatchmakerDep):
    instrument = payload.instrument.value if payload.instrument else None
    return _call(matchmaker.join, user.uid, instrument)


@router.get("/queue", response_model=QueueStatus)
def queue_status(user: CurrentUserDep, matchmaker: MatchmakerDep):
    return _call(matchmaker.status, user.uid)


@router.delete("/queue", response_model=QueueStatus)
def cancel_queue(
    payload: QueueCancel, user: CurrentUserDep, matchmaker: MatchmakerDep, request: Request
):
    previous = _call(matchmaker.status, user.uid) if payload.leave_lobby else None
    status = _call(matchmaker.cancel, user.uid, payload.queue_id, payload.leave_lobby)
    sessions = getattr(request.app.state, "sessions", None)
    if sessions and previous and previous.match and status.state == "idle":
        sessions.lobby_left(previous.match.id)
    return status

@router.post(
    "/communities/{community_id}/invitations",
    response_model=MatchInvitationResponse,
)
def create_community_invitation(
    community_id: Annotated[ str, Path(min_length=1, max_length=128, pattern=r"^[^/]+$") ],
    payload: CreateMatchInvitationRequest,
    user: CurrentUserDep,
    matchmaker: MatchmakerDep,
):
    invitation_id = _call(
        matchmaker.create_community_invitation,
        user.uid,
        payload.to_uid,
        payload.scenario_id,
        payload.scenario_version_id,
        community_id,
        payload.wants_rated,
    )

    return MatchInvitationResponse(
        invitation_id=invitation_id,
        match_id=None,
        state="pending",
    )

@router.post("/friends/invitations", response_model=MatchInvitationResponse,)
def create_friend_invitation(
    payload: CreateMatchInvitationRequest,
    user: CurrentUserDep,
    matchmaker: MatchmakerDep,
):
    invitation_id = _call(
        matchmaker.create_friend_invitation,
        user.uid,
        payload.to_uid,
        payload.scenario_id,
        payload.scenario_version_id,
        payload.wants_rated,
    )

    return MatchInvitationResponse(
        invitation_id=invitation_id,
        match_id=None,
        state="pending",
    )


@router.post("/invitations/accept", response_model=MatchInvitationResponse)
@router.post("/friends/invitations/accept", response_model=MatchInvitationResponse)
def accept_match_invitation(
    payload: AcceptMatchInvitationRequest,
    user: CurrentUserDep,
    matchmaker: MatchmakerDep,
):
    match_id = _call(
        matchmaker.accept_match_invitation,
        user.uid,
        payload.invitation_id,
        payload.scenario_id,
        payload.scenario_version_id,
        payload.wants_rated,
    )

    # The store returns None when the invitation has expired.
    if match_id is None:
        return MatchInvitationResponse(
            invitation_id=payload.invitation_id,
            match_id=None,
            state="expired",
        )

    return MatchInvitationResponse(
        invitation_id=payload.invitation_id,
        match_id=match_id,
        state="accepted",
    )

@router.post("/invitations/decline", response_model=MatchInvitationResponse)
@router.post("/friends/invitations/decline", response_model=MatchInvitationResponse)
def decline_match_invitation(
    payload: MatchInvitationActionRequest,
    user: CurrentUserDep,
    matchmaker: MatchmakerDep,
):
    state = _call(
        matchmaker.decline_match_invitation,
        user.uid,
        payload.invitation_id,
    )

    return MatchInvitationResponse(
        invitationId=payload.invitation_id,
        matchId=None,
        state=state,
    )

@router.post("/invitations/cancel", response_model=MatchInvitationResponse)
@router.post("/friends/invitations/cancel", response_model=MatchInvitationResponse)
def cancel_match_invitation(
    payload: MatchInvitationActionRequest,
    user: CurrentUserDep,
    matchmaker: MatchmakerDep,
):
    state = _call(
        matchmaker.cancel_match_invitation,
        user.uid,
        payload.invitation_id,
    )

    return MatchInvitationResponse(
        invitation_id=payload.invitation_id,
        match_id=None,
        state=state,
    )
