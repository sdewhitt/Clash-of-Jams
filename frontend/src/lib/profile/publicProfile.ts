import { apiFetch } from '@/lib/api';
import { doc, setDoc, serverTimestamp, updateDoc, getDoc, runTransaction, } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { PublicProfile, UserSettings, UserStatus } from '@/lib/schema/types';
import { COLLECTIONS } from '@/lib/schema/collections';
import { DEFAULT_APPEARANCE, publicAppearance } from '@/lib/profile/profileAppearance';

/** Resolves to null when the profile is private: making a profile private deletes its public document. */
export async function findPublicProfile(uid: string): Promise<PublicProfile | null> {
    // Read by id, not by query: the rules grant userProfile/{uid} to its owner by document id, which a collection query can't be shown to satisfy.
    const snapshot = await getDoc(doc(db, COLLECTIONS.publicProfile, uid));
    return snapshot.exists() ? { ...snapshot.data() } as PublicProfile : null;
}

export async function getPublicProfile(uid: string): Promise<PublicProfile> {
    const profile = await findPublicProfile(uid);
    if (!profile) {
        throw new Error("No public profile found for this user.");
    }

    return profile;
}

export async function updatePublicProfile( uid: string, savedUsername: string, publicToggle: boolean, bio: boolean, savedBio: string, instrument: boolean, savedInstrument: string, genres: boolean, savedGenres: string[], elos: string[], acceptingFriends: boolean, avatarUrl: string, publicHistory: boolean ) {
    const userRef = doc(db, COLLECTIONS.users, uid);
    const docRef = doc(db, COLLECTIONS.publicProfile, uid);

    const settingsRef = doc(db, COLLECTIONS.userSettings, uid);
    const visibility = { publicBio: bio, publicInstrument: instrument, publicGenres: genres,
        publicElos: elos, acceptingFriends, updatedAt: serverTimestamp() };

    if (!publicToggle) {
        await apiFetch<void>('/account/private-profile', { method: 'POST' });
        await setDoc(settingsRef, visibility, { merge: true });
        return;
    }

    await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(docRef);
        const settings = await transaction.get(settingsRef);
        const appearance = (settings.data() as UserSettings | undefined)?.profileAppearance ?? DEFAULT_APPEARANCE;

        transaction.set(settingsRef, visibility, { merge: true });
        transaction.update(userRef, {isProfilePublic: true});

        transaction.set(docRef, {
            ...(snapshot.exists() ? {} : { friends: [], communities: [] }),
            uid,
            username: savedUsername,
            usernameLower: savedUsername.toLowerCase(),
            displayName: savedUsername,
            avatarUrl,
            bio: bio ? savedBio : "",
            preferredInstrument: instrument ? savedInstrument : "",
            preferredGenres: genres ? savedGenres : [],
            elos,
            acceptingFriends,
            updatedAt: serverTimestamp(),
            publicHistory,
            profileAppearance: publicAppearance(appearance, publicHistory),
        }, { merge: true });
    });
}

export async function updateAcceptingFriends( uid: string, accepting: boolean ) {
    const userRef = doc(db, "userSettings", uid);
    const publicRef = doc(db, "publicProfile", uid);

    await runTransaction(db, async (transaction) => {
        transaction.update(userRef, {acceptingFriends: accepting, updatedAt: serverTimestamp(),});
        transaction.update(publicRef, {acceptingFriends: accepting, updatedAt: serverTimestamp(),});
    });
}


export async function updateEloPublicity( uid: string, elos: string[] ) {
    const userRef = doc(db, "userSettings", uid);
    const publicRef = doc(db, "publicProfile", uid);

    await runTransaction(db, async (transaction) => {
        const docSnap = await transaction.get(publicRef);
        transaction.update(userRef, {publicElos: elos, updatedAt: serverTimestamp(),});
        if (docSnap.exists()) {
            transaction.update(publicRef, {elos: elos, updatedAt: serverTimestamp(),});
        }
    });
}

export async function getUserStatus( uid: string): Promise<UserStatus> {
    const snapshot = await getDoc(doc(db, COLLECTIONS.userStatus, uid));
    if (!snapshot.exists()) {
        throw new Error("No user status found for this user")
    }

    return {
        ...snapshot.data(),
    } as UserStatus
}

export async function updateDoNotDistrub( uid: string, dnd: boolean ) {
    const userRef = doc(db, "userStatus", uid);

    await updateDoc(userRef, { dnd: dnd, });
}