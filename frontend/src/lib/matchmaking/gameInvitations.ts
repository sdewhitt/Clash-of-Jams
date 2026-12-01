import { apiFetch } from "@/lib/api";
import type {
  AcceptMatchInvitationRequest,
  CreateMatchInvitationRequest,
  MatchInvitationActionRequest,
  MatchInvitationResponse,
} from "../schema/types";

export function createFriendMatchInvitation(
  request: CreateMatchInvitationRequest,
): Promise<MatchInvitationResponse> {
  return apiFetch("/matchmaking/friends/invitations", {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function createCommunityMatchInvitation(
  communityId: string,
  request: CreateMatchInvitationRequest,
): Promise<MatchInvitationResponse> {
  return apiFetch(`/matchmaking/communities/${encodeURIComponent(communityId)}/invitations`, {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function acceptMatchInvitation(
  request: AcceptMatchInvitationRequest,
): Promise<MatchInvitationResponse> {
  return apiFetch("/matchmaking/invitations/accept", {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function declineMatchInvitation(
  request: MatchInvitationActionRequest,
): Promise<MatchInvitationResponse> {
  return apiFetch("/matchmaking/invitations/decline", {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function cancelMatchInvitation(
  request: MatchInvitationActionRequest,
): Promise<MatchInvitationResponse> {
  return apiFetch("/matchmaking/invitations/cancel", {
    method: "POST",
    body: JSON.stringify(request),
  });
}
