import { doc, runTransaction, arrayUnion, getDoc, collection, setDoc, increment, arrayRemove, updateDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { COLLECTIONS, newCommunity, communityMembersPath, newCommunityMembership, communityAnnouncementsPath, newCommunityAnnouncement, communityRequestsPath } from "@/lib/schema/collections";
import type { CommunityMembership, CommunityRole } from "@/lib/schema/types";
import { findPublicProfile } from '@/lib/profile/publicProfile'

function requestId(communityId: string, uid: string) {
    return [communityId, uid].join('_')
}

export async function getCommunityMembership(communityId: string, uid: string): Promise<CommunityMembership | null> {
    const communityMemberPath = communityMembersPath(communityId);
    const communityMemberRef = doc(db, communityMemberPath, uid);

    const communitySnapshot = await getDoc(communityMemberRef);
    if (communitySnapshot.exists()) {
        return communitySnapshot.data() as CommunityMembership;
    }

    return null;
}

export async function joinCommunity(communityId: string, uid: string, userDisplayName: string) {
    await requirePublicProfile(uid, COMMUNITY_MESSAGES.privateProfile.join);

    const userRef = doc(db, COLLECTIONS.users, uid);
    const publicRef = doc(db, COLLECTIONS.publicProfile, uid);

    const communityRef = doc(db, COLLECTIONS.communities, communityId);
    const communityMemberRef = doc(db, communityMembersPath(communityId), uid);

    const communitySnapshot = await getDoc(communityRef);
    if (!communitySnapshot.exists()) {
        throw new Error('Community not found');
    }

    await runTransaction(db, async (transaction) => {
        transaction.update(userRef, {communities: arrayUnion(communityId)});
        transaction.update(publicRef, {communities: arrayUnion(communityId)});
        transaction.update(communityRef, {memberCount: increment(1)});
        transaction.set(communityMemberRef, newCommunityMembership({uid, communityId, userDisplayName: userDisplayName, role: 'member'}));
    })
}

export async function leaveCommunity(communityId: string, uid: string) {
    await requirePublicProfile(uid, COMMUNITY_MESSAGES.privateProfile.leave);

    const userRef = doc(db, COLLECTIONS.users, uid);
    const publicRef = doc(db, COLLECTIONS.publicProfile, uid);

    const communityRef = doc(db, COLLECTIONS.communities, communityId);
    const communityMemberRef = doc(db, communityMembersPath(communityId), uid);
    const communityRequestRef = doc(db, communityRequestsPath(communityId), requestId(communityId, uid))

    const communitySnapshot = await getDoc(communityRef);
    if (!communitySnapshot.exists()) {
        throw new Error('Community not found');
    }

    await runTransaction(db, async (transaction) => {
        transaction.update(userRef, {communities: arrayRemove(communityId)});
        transaction.update(publicRef, {communities: arrayRemove(communityId)});
        transaction.update(communityRef, {memberCount: increment(-1)});
        transaction.delete(communityMemberRef);
        transaction.delete(communityRequestRef);
    })
}

export const COMMUNITY_MESSAGES = {
    icon: 'Choose an icon for your community.',
    nameEmpty: 'Give your community a name.',
    nameLength: 'Community names must be 3-40 characters long.',
    description: 'Add a short description of your community.',
    taken: 'A community with that name already exists. Please choose another name.',
    privateProfile: {
        create: 'Make your profile public before creating a community.',
        join: 'Make your profile public before joining a community.',
        leave: 'Make your profile public before leaving a community.',
    },
} as const;

/** Community membership is listed on the public profile, so these actions need one. */
async function requirePublicProfile(uid: string, message: string) {
    if (!(await findPublicProfile(uid))) {
        throw new Error(message);
    }
}

export async function createCommunity(communityIcon: string, communityName: string, communityDescription: string, uid: string, displayName: string, isPublic: boolean) {
    await requirePublicProfile(uid, COMMUNITY_MESSAGES.privateProfile.create);

    // Story #86: one message per rule, each naming the field to fix.
    if (communityIcon.trim().length === 0) {
        throw new Error(COMMUNITY_MESSAGES.icon);
    }
    if (communityName.trim().length === 0) {
        throw new Error(COMMUNITY_MESSAGES.nameEmpty);
    }
    else if ((communityName.trim().length < 3) || (communityName.trim().length > 40)) {
        throw new Error(COMMUNITY_MESSAGES.nameLength);
    }
    if (communityDescription.trim().length === 0) {
        throw new Error(COMMUNITY_MESSAGES.description);
    }

    const communityId = communityName.trim().toLocaleLowerCase().replaceAll(" ", "_");
    const communityRef = doc(db, COLLECTIONS.communities, communityId);

    const communityMemberRef = doc(db, communityMembersPath(communityId), uid);

    const communityAnnouncementsRef = collection(db, communityAnnouncementsPath(communityId));
    const communityAnnouncementRef = doc(communityAnnouncementsRef);

    const publicRef = doc(db, COLLECTIONS.publicProfile, uid);
    const userRef = doc(db, COLLECTIONS.users, uid);

    await runTransaction(db, async (transaction) => {
        const newCommunitySnapshot = await transaction.get(communityRef);

        if (newCommunitySnapshot.exists()) {
            throw new Error(COMMUNITY_MESSAGES.taken);
        }
        else {
            const userSnapshot = await transaction.get(userRef);
            if (!userSnapshot.exists()) {
                throw new Error('Unable to find user profile for community creation.')
            }
            else {
                if (userSnapshot.data().isProfilePublic) {
                    const publicSnapshot = await transaction.get(publicRef);
                    if (!publicSnapshot.exists()) {
                        throw new Error('Unable to find public user profile for community creation.')
                    }
                    transaction.update(publicRef, {communities: arrayUnion(communityId)})
                }
                else {
                    throw new Error(COMMUNITY_MESSAGES.privateProfile.create);
                }
                transaction.update(userRef, {communities: arrayUnion(communityId)})
            }
            transaction.set(communityRef, newCommunity({id: communityId, name: communityName.trim(), communityIcon: communityIcon.trim(), ownerUid: uid, description: communityDescription.trim(), isPublic: isPublic}));
            transaction.set(communityMemberRef, newCommunityMembership({uid: uid, userDisplayName: displayName, communityId: communityId, role: 'owner'}));
        }
    })

    await setDoc(communityAnnouncementRef, newCommunityAnnouncement({
        announcerUid: uid, 
        announcementTitle: "Community Creation Information", 
        announcement: `${communityName} is a ${isPublic ? "public" : "private"} community, meaning that ${isPublic ? "any user" : "only invited"} users will be able to join the community.\n\nAt any point in time, you can customize the community within its settings tab, and you grant members permissions under the members tab.`, 
        announcementViewers: ['owner', 'moderator']
    }));

    return communityId;
}

export async function updateCommunity(communityId: string, communityIcon: string, communityDescription: string, isPublic: boolean) {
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

    await updateDoc(communityRef, {communityIcon: communityIcon.trim(), description: communityDescription.trim(), isPublic: isPublic});
}

export async function updateCommunityMemberRole( communityId: string, memberUid: string, role: CommunityRole ) {
    const memberRef = doc(db, communityMembersPath(communityId), memberUid);

    await updateDoc(memberRef, { role, });
}