import { doc, onSnapshot, getDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { communityRequestsPath } from '@/lib/schema/collections';
import { useState, useEffect } from 'react';
import type { CommunityRequest } from '@/lib/schema/types';
import { apiFetch } from '../api';
  
function requestId(communityId: string, uid: string) {
    return [communityId, uid].join('_')
}

export async function checkCommunityRequest (communityId: string, requestId: string, ) {
    const requestRef = doc(db, communityRequestsPath(communityId), requestId);

    const snapshot = await getDoc(requestRef);
    if (!snapshot.exists()) {
        return false;
    }
    
    if (snapshot.data().status === "pending") {
        return true;
    }

    return false;
}


export function useRequestStatus(communityId: string, outsiderUid: string, activeUid: string,) {
    const [request, setRequest] = useState<CommunityRequest | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setRequest(null);
        setError(null);

        if (!communityId || !outsiderUid || !activeUid) {
            setLoading(false);
            return;
        }

        setLoading(true);

        const requestRef = doc(
            db,
            communityRequestsPath(communityId),
            requestId(communityId, outsiderUid),
        );

        return onSnapshot(
            requestRef,
            (snapshot) => {
                setRequest(
                    snapshot.exists()
                        ? (snapshot.data() as CommunityRequest)
                        : null,
                );
                setLoading(false);
            },
            (err) => {
                console.error('Request listener failed:', err);
                setRequest(null);
                setError('Unable to load the community request.');
                setLoading(false);
            },
        );
    }, [communityId, outsiderUid, activeUid]);

    let communityStatus: string | null = null;

    if (request?.status === 'pending') {
        const senderUid = request.requestType === 'community_invitation_request' ? request.memberUid : request.outsiderUid;

        communityStatus = senderUid === activeUid ? 'sent_pending' : 'recieved_pending';
    } else if (request?.status === 'accepted' || request?.status === 'declined' || request?.status === 'blocked') {
        communityStatus = request.status;
    }

    return {
        communityStatus,
        requestType: request?.requestType ?? null,
        loading,
        error,
    };
}

function requestPath(communityId: string, outsiderUid: string): string {
    return `/communities/${encodeURIComponent(communityId)}/requests/${encodeURIComponent(outsiderUid)}`
}

export function sendCommunityRequest(communityId: string, outsiderUid: string): Promise<void> {
    return apiFetch<void>(requestPath(communityId, outsiderUid), { method: 'POST' })
}

export function acceptCommunityRequest(communityId: string, outsiderUid: string): Promise<void> {
    return apiFetch<void>(`${requestPath(communityId, outsiderUid)}/accept`, { method: 'POST' })
}

export function declineCommunityRequest(communityId: string, outsiderUid: string): Promise<void> {
    return apiFetch<void>(`${requestPath(communityId, outsiderUid)}/decline`, { method: 'POST' })
}

export function cancelCommunityRequest(communityId: string, outsiderUid: string): Promise<void> {
    return apiFetch<void>(`${requestPath(communityId, outsiderUid)}/cancel`, { method: 'POST' })
}