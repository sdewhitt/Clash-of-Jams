import { apiFetch } from '@/lib/api'
import { doc, getDoc, updateDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { COLLECTIONS, communityMembersPath } from "@/lib/schema/collections";
import type { CommunityMembership } from "@/lib/schema/types";


export async function getCommunityMembership(communityId: string, uid: string): Promise<CommunityMembership | null> {
    const communityMemberPath = communityMembersPath(communityId);
    const communityMemberRef = doc(db, communityMemberPath, uid);

    const communitySnapshot = await getDoc(communityMemberRef);
    if (communitySnapshot.exists()) {
        return communitySnapshot.data() as CommunityMembership;
    }

    return null;
}

export function joinCommunity(communityId: string): Promise<void> {
  return apiFetch<void>(`/communities/${encodeURIComponent(communityId)}/join`, {method: 'POST',})
}

export function leaveCommunity(communityId: string): Promise<void> {
  return apiFetch<void>(`/communities/${encodeURIComponent(communityId)}/leave`, {method: 'DELETE',})
}

export function banCommunityMember(communityId: string, targetUid: string,): Promise<void> {
  return apiFetch<void>(`/communities/${encodeURIComponent(communityId)}/bans/${encodeURIComponent(targetUid)}`, {method: 'PUT',})
}

export function unbanCommunityMember(communityId: string, targetUid: string,): Promise<void> {
  return apiFetch<void>(`/communities/${encodeURIComponent(communityId)}/unban/${encodeURIComponent(targetUid)}`, {method: 'PUT',})
}

export function transferCommunityOwnership(communityId: string, targetUid: string): Promise<void> {
  const query = new URLSearchParams({ target_uid: targetUid })
  return apiFetch<void>(`/communities/${encodeURIComponent(communityId)}/transfer_ownership?${query}`, {method: 'PATCH',})
}

export function updateCommunityMemberRole(communityId: string, targetUid: string, role: 'member' | 'moderator',): Promise<void> {
  return apiFetch<void>(
    `/communities/${encodeURIComponent(communityId)}/members/${encodeURIComponent(targetUid)}`,
    { method: 'PATCH', body: JSON.stringify({ role }) },
  )
}

/** Story #86: one message per rule, each naming the field to fix. */
export const COMMUNITY_MESSAGES = {
    icon: 'Choose an icon for your community.',
    nameEmpty: 'Give your community a name.',
    nameLength: 'Community names must be 3-40 characters long.',
    description: 'Add a short description of your community.',
} as const;

/** The first rule the new community breaks, checked here so each gets its own message. */
export function communityProblem(communityIcon: string, name: string, description: string): string | null {
    if (communityIcon.trim().length === 0) return COMMUNITY_MESSAGES.icon;
    if (name.trim().length === 0) return COMMUNITY_MESSAGES.nameEmpty;
    if (name.trim().length < 3 || name.trim().length > 40) return COMMUNITY_MESSAGES.nameLength;
    if (description.trim().length === 0) return COMMUNITY_MESSAGES.description;
    return null;
}

export async function createCommunity(communityIcon: string, name: string, description: string, isPublic: boolean) {
    const problem = communityProblem(communityIcon, name, description);
    if (problem) throw new Error(problem);
    return apiFetch<string>('/communities', {
        method: 'POST',
        body: JSON.stringify({ communityIcon, name, description, isPublic }),
    })
}

export async function updateCommunity(communityId: string, communityIcon: string, communityDescription: string, isPublic: boolean, permissions?: { membersCanInviteNewMembers: boolean; moderatorsCanBanMembers: boolean; membersCanEditPlaylists: boolean }) {
    if (communityIcon.trim().length === 0) {
        throw new Error(COMMUNITY_MESSAGES.icon);
    }
    if (communityDescription.trim().length === 0) {
        throw new Error(COMMUNITY_MESSAGES.description);
    }

    const communityRef = doc(db, COLLECTIONS.communities, communityId);
    const newCommunitySnapshot = await getDoc(communityRef);

    if (!newCommunitySnapshot.exists()) {
        throw new Error('That community no longer exists.');
    }

    await updateDoc(communityRef, {communityIcon: communityIcon.trim(), description: communityDescription.trim(), isPublic, ...permissions});
}