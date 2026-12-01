import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { BackButton } from "@/components/BackButton";
import { NotificationButton } from "@/components/NotificationButton";
import { LiveElo } from "@/components/LiveElo";
import { ProfileButton } from "@/components/ProfileButton";
import { useAuth } from "@/lib/auth/useAuth";
import { cancelMatchInvitation, acceptMatchInvitation, declineMatchInvitation, createFriendMatchInvitation, createCommunityMatchInvitation } from "@/lib/matchmaking/gameInvitations";
import { InvitationMatchScenarioPicker, type ScenarioSelection } from "@/components/InvitationMatchScenarioPicker";
import type { MatchInvitation } from "@/lib/schema/types";
import { getFriendName } from "@/lib/friendship/friendRequests";

export function InvitationMatchWaiting() {
    const { user, profile } = useAuth();
    const { invitationId, friendUid, communityId, memberUid } = useParams<{
        invitationId: string
        friendUid: string
        communityId: string
        memberUid: string
    }>()
    
    const targetUid = memberUid ?? friendUid
    
    const [sending, setSending] = useState(false);
    const [sendError, setSendError] = useState<string | null>(null);
    
    const navigate = useNavigate();

    const [invitation, setInvitation] = useState<MatchInvitation | null>(null);
    const [inviterName, setInviterName] = useState<string | null>(null);
    const [inviterScenarioTitle, setInviterScenarioTitle] = useState<string | null>(null);

    const [isChecked, setIsChecked] = useState<boolean>(false);

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        setIsChecked(event.target.checked);
    };

    const senderUid = invitation?.fromUid;
    const senderScenarioId = invitation?.fromScenarioId;
    const isPendingRecipient = invitation?.state === "pending" && user?.uid === invitation.toUid;
    const senderRequestedElo = invitation?.fromWantsRated === true

    const [selection, setSelection] = useState<ScenarioSelection | null>(null);

    const [accepting, setAccepting] = useState(false);
    const [acceptError, setAcceptError] = useState<string | null>(null);

    const [declining, setDeclining] = useState(false);
    const [decliningError, setDecliningError] = useState<string | null>(null);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const [cancelling, setCancelling] = useState(false);
    const [cancelError, setCancelError] = useState<string | null>(null);

    const state = invitation?.state;

    const handleCancelChallenge = async () => {
        if (!invitationId || cancelling) return;

        setCancelling(true);
        setCancelError(null);

        try {
            await cancelMatchInvitation({ invitationId });
        } catch (error) {
            console.error("Failed to cancel challenge:", error);
            setCancelError(
            error instanceof Error
                ? error.message
                : "Unable to cancel your challenge."
            );
        } finally {
            setCancelling(false);
        }
    };

    useEffect(() => {
        if (!invitationId) return;

        setLoading(true);
        setError(null);

        const invitationRef = doc(db, "matchInvitations", invitationId);

        const unsubscribe = onSnapshot(
            invitationRef,
            (snapshot) => {
                if (!snapshot.exists()) {
                    setError("This invitation could not be found.");
                    setLoading(false);
                    return;
                }

                const invitation = snapshot.data() as MatchInvitation;

                setInvitation(invitation);
                setLoading(false);

                if (invitation.state === "accepted" && invitation.matchId ) {
                    navigate(`/multiplayer/${encodeURIComponent(invitation.matchId)}`, { replace: true });
                }
            },
            (err) => {
                console.error("Invitation listener failed:", err);
                setError("Unable to monitor your invitation.");
                setLoading(false);
            }
        );

        return unsubscribe;
    }, [invitationId, navigate]);

    useEffect(() => {
        if (!isPendingRecipient || !senderUid || !senderScenarioId) return;
    
        let active = true;
        setInviterName(null);
        setInviterScenarioTitle(null);
    
        void getFriendName(senderUid)
            .then(({ displayName }) => {
                if (active) setInviterName(displayName || "Unknown player");
            })
            .catch(() => {
                if (active) setInviterName("Unknown player");
            });
    
        void getDoc(doc(db, "scenarios", senderScenarioId))
            .then((snapshot) => {
                const title = snapshot.data()?.title;
                if (active) {
                    setInviterScenarioTitle(
                        typeof title === "string" && title ? title : "Scenario unavailable",
                    );
                }
            })
            .catch(() => {
                if (active) setInviterScenarioTitle("Scenario unavailable");
            });
    
        return () => {
            active = false;
        };
    }, [isPendingRecipient, senderUid, senderScenarioId]);

    async function handleSendChallenge() {
        if (!targetUid || !selection || sending) {
            return;
        }
        
        setSending(true)
        setSendError(null)
        
        try {
            const request = {
                toUid: targetUid,
                scenarioId: selection.scenarioId,
                scenarioVersionId: selection.scenarioVersionId,
                wantsRated: isChecked,
            }
        
            const { invitationId: createdId } = communityId ? await createCommunityMatchInvitation(communityId, request) : await createFriendMatchInvitation(request)
        
            setSelection(null)
            navigate(`/multiplayer/invitations/${encodeURIComponent(createdId)}`, {replace: true,})
        } catch (error) {
            setSendError(
            error instanceof Error ? error.message : "Unable to send your challenge.",
            )
        } finally {
            setSending(false)
        }
    }

    async function handleAcceptChallenge() {
        if (!invitationId || !selection || accepting || invitation?.state !== "pending" || user?.uid !== invitation.toUid) {
            return;
        }
    
        setAccepting(true);
        setAcceptError(null);
    
        try {
            await acceptMatchInvitation({
                invitationId,
                ...selection,
                wantsRated: senderRequestedElo && isChecked,
            });
        } catch (error) {
            setAcceptError(
                error instanceof Error ? error.message : "Unable to accept this challenge.",
            );
        } finally {
            setAccepting(false);
        }
    }

    async function handleDecline() {
        if (declining || !invitationId) return;

        try {
            setDeclining(true);
            setDecliningError(null);

            await declineMatchInvitation({ invitationId: invitationId, });
        } catch (err) {
            console.error("Failed to decline invitation:", err);

            setDecliningError(
                err instanceof Error
                    ? err.message
                    : "Unable to decline invitation."
            );
        } finally {
            setDeclining(false);
        }
    }

    if (targetUid) {
        return (
            <div className="flex h-dvh w-full flex-col overflow-hidden">
                <header className={`
                    sticky
                    top-0
                    z-50
                    shrink-0
                    flex
                    items-center
                    justify-between
                    bg-linear-to-r
                    from-accent-base-start
                    via-accent-base-middle
                    to-accent-base-end
                    border-b-4
                    border-accent-start
                    py-6`
                }>
                    <div className="flex ml-12">
                        <BackButton onClick={() => navigate(-1)}/>
                        <h1 className="ml-4 text-4xl font-bold text-ink">{!communityId ? "Community": "Friendly"} Competition</h1>
                    </div>
    
                    <div className="ml-auto flex items-center gap-3 sm:gap-4 mr-12">
                        <NotificationButton uid={profile?.uid ?? ""}/>
                        <LiveElo />
                        <ProfileButton
                            className="w-36 shrink-0 sm:w-50"
                            username={profile?.displayName ?? user?.email ?? '…'}
                            userAvatar={profile?.avatarUrl ?? '../../favicon.svg'}
                        />
                    </div>
                </header>
                <main className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-6 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:p-8">
                    <div
                        className={`
                            flex min-h-0 min-w-0 flex-col
                            rounded-lg 
                            bg-radial 
                            from-accent-base-start via-accent-base-middle to-accent-base-end 
                        `}
                    >
                        <p className="rounded-t-lg py-2 text-4xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">
                            Choose a scenario
                        </p>
                        
                        <div className="px-4 py-2 overflow-auto overscroll-contain">
                            <InvitationMatchScenarioPicker
                                value={selection}
                                onChange={setSelection}
                                disabled={sending}
                            />
                        </div>
                    </div>
                    
                    <div className="flex min-h-0 min-w-0 flex-col gap-4 md:justify-between md:overflow-y-auto">
                        <div
                            className={`
                                flex flex-col
                                max-h-4/6
                                rounded-lg
                                gap-2
                                bg-radial
                                from-accent-base-start via-accent-base-middle to-accent-base-end
                            `}
                        >  
                            <p className="py-2 rounded-t-lg text-2xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">Match Rules</p>
                            <div className="overflow-auto overscroll-contain mx-2 flex flex-col">
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">1.</p>
                                    <p className="text-md">Choose a scenario to play through with your opponent</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">2.</p>
                                    <p className="text-md">Select whether you would like to play for elo with your opponent</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">3.</p>
                                    <p className="text-md">Send your opponent a challenge request</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">4.</p>
                                    <p className="text-md">Wait for the system to randomly pick one of the two selected scenarios to play through</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">5.</p>
                                    <p className="text-md">Have Fun!</p>
                                </div>
                            </div>
                        </div>

                        <div
                            className={`
                                flex flex-col
                                overflow-hidden
                                rounded-lg
                                gap-2
                                bg-radial
                                from-accent-base-start via-accent-base-middle to-accent-base-end
                            `}
                        >  
                            <p className="py-2 text-2xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">Match Settings</p>
                            <label className="mx-4 py-2 text-lg">
                                <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={sending}
                                    onChange={handleChange}
                                    className="px-2 mx-2"
                                />
                                Play for Elo
                            </label>
                        </div>
                        
                        <div
                            className={`
                                flex flex-col
                                overflow-y-scroll
                                overscroll-contain
                                rounded-lg
                                gap-2
                                bg-radial
                                from-accent-base-start via-accent-base-middle to-accent-base-end
                            `}
                        >  
                            <p className="py-2 text-2xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">Match Handler</p>
                            <button
                                type="button"
                                disabled={!selection || sending || accepting || declining}
                                onClick={() => void handleSendChallenge()}
                                className={`
                                    mx-4 mb-2 px-4 py-3
                                    rounded-lg border-2
                                    bg-radial
                                    from-contrast-start
                                    via-contrast-middle
                                    to-contrast-end
                                    text-left text-ink
                                    hover:border-contrast-middle
                                    hover:scale-102
                                    active:scale-98
                                    active:brightness-80
                                `}
                            >
                                {sending ? "Sending…" : "Send Challenge"}
                            </button>

                            {sendError && (
                                <p role="alert" className="text-center text-ink">{sendError}</p>
                            )}
                        </div>
                    </div>
                    
                </main>
            </div>
        );
    }

    if (loading) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-4">
                <div className="h-32 w-32 animate-spin rounded-full border-10 border-accent-start border-t-transparent"></div>
                <p className="text-center text-4xl py-4">
                    Connecting to invitation...
                </p>
            </div>
        );
    }

    if (error) {
        return <p role="alert">{error}</p>;
    }

    if (state === "declined") {
        return (
            <div className="flex flex-col gap-8">
                <header className={`
                    sticky
                    top-0
                    z-50
                    flex
                    items-center
                    justify-between
                    bg-linear-to-r
                    from-accent-base-start
                    via-accent-base-middle
                    to-accent-base-end
                    border-b-4
                    border-accent-start
                    py-6`
                }>
                    <div className="flex ml-12">
                        <BackButton onClick={() => navigate(-1)}/>
                        <h1 className="ml-4 text-4xl font-bold text-ink">Friendly Competition</h1>
                    </div>
    
                    <div className="ml-auto flex items-center gap-3 sm:gap-4 mr-12">
                        <NotificationButton uid={profile?.uid ?? ""}/>
                        <LiveElo />
                        <ProfileButton
                            className="w-36 shrink-0 sm:w-50"
                            username={profile?.displayName ?? user?.email ?? '…'}
                            userAvatar={profile?.avatarUrl ?? '../../favicon.svg'}
                        />
                    </div>
                </header>
                <div
                    className={`
                        flex flex-col
                        items-centers
                        w-full
                    `}
                >
                    <h1 className={`
                        bg-linear-to-b
                        from-accent-base-start
                        via-accent-base-middle
                        to-accent-base-end
                        text-5xl text-center
                        border-4
                        border-accent-start
                        rounded-2xl
                        m-24
                        p-12
                    `}>
                        Your challenge was declined.
                    </h1>
                </div>
            </div>
        );
    }

    if (state === "expired") {
        return (
            <div className="flex flex-col gap-8">
                <header className={`
                    sticky
                    top-0
                    z-50
                    flex
                    items-center
                    justify-between
                    bg-linear-to-r
                    from-accent-base-start
                    via-accent-base-middle
                    to-accent-base-end
                    border-b-4
                    border-accent-start
                    py-6`
                }>
                    <div className="flex ml-12">
                        <BackButton onClick={() => navigate(-1)}/>
                        <h1 className="ml-4 text-4xl font-bold text-ink">Friendly Competition</h1>
                    </div>
    
                    <div className="ml-auto flex items-center gap-3 sm:gap-4 mr-12">
                        <NotificationButton uid={profile?.uid ?? ""}/>
                        <LiveElo />
                        <ProfileButton
                            className="w-36 shrink-0 sm:w-50"
                            username={profile?.displayName ?? user?.email ?? '…'}
                            userAvatar={profile?.avatarUrl ?? '../../favicon.svg'}
                        />
                    </div>
                </header>
                <div
                    className={`
                        flex flex-col
                        items-centers
                        w-full
                    `}
                >
                    <h1 className={`
                        bg-linear-to-b
                        from-accent-base-start
                        via-accent-base-middle
                        to-accent-base-end
                        text-5xl text-center
                        border-4
                        border-accent-start
                        rounded-2xl
                        m-24
                        p-12
                    `}>
                        Your challenge was declined.
                    </h1>
                </div>
            </div>
        );
    }

    if (state === "cancelled") {
        return (
            <div className="flex flex-col gap-8">
                <header className={`
                    sticky
                    top-0
                    z-50
                    flex
                    items-center
                    justify-between
                    bg-linear-to-r
                    from-accent-base-start
                    via-accent-base-middle
                    to-accent-base-end
                    border-b-4
                    border-accent-start
                    py-6`
                }>
                    <div className="flex ml-12">
                        <BackButton onClick={() => navigate(-1)}/>
                        <h1 className="ml-4 text-4xl font-bold text-ink">Friendly Competition</h1>
                    </div>
    
                    <div className="ml-auto flex items-center gap-3 sm:gap-4 mr-12">
                        <NotificationButton uid={profile?.uid ?? ""}/>
                        <LiveElo />
                        <ProfileButton
                            className="w-36 shrink-0 sm:w-50"
                            username={profile?.displayName ?? user?.email ?? '…'}
                            userAvatar={profile?.avatarUrl ?? '../../favicon.svg'}
                        />
                    </div>
                </header>
                <div
                    className={`
                        flex flex-col
                        items-centers
                        w-full
                    `}
                >
                    <h1 className={`
                        bg-linear-to-b
                        from-accent-base-start
                        via-accent-base-middle
                        to-accent-base-end
                        text-5xl text-center
                        border-4
                        border-accent-start
                        rounded-2xl
                        m-24
                        p-12
                    `}>
                        Your challenge has been canceled.
                    </h1>
                </div>
            </div>
        );
    }

    if (invitation?.state === "pending" && user?.uid === invitation.toUid) {
        return (
            <div className="flex h-dvh w-full flex-col overflow-hidden">
                <header className={`
                    sticky
                    top-0
                    z-50
                    shrink-0
                    flex
                    items-center
                    justify-between
                    bg-linear-to-r
                    from-accent-base-start
                    via-accent-base-middle
                    to-accent-base-end
                    border-b-4
                    border-accent-start
                    py-6`
                }>
                    <div className="flex ml-12">
                        <BackButton onClick={() => navigate(-1)}/>
                        <h1 className="ml-4 text-4xl font-bold text-ink">Friendly Competition</h1>
                    </div>
    
                    <div className="ml-auto flex items-center gap-3 sm:gap-4 mr-12">
                        <NotificationButton uid={profile?.uid ?? ""}/>
                        <LiveElo />
                        <ProfileButton
                            className="w-36 shrink-0 sm:w-50"
                            username={profile?.displayName ?? user?.email ?? '…'}
                            userAvatar={profile?.avatarUrl ?? '../../favicon.svg'}
                        />
                    </div>
                </header>
                <main className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-6 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:p-8">
                    <div
                        className={`
                            flex min-h-0 min-w-0 flex-col
                            rounded-lg 
                            bg-radial 
                            from-accent-base-start via-accent-base-middle to-accent-base-end 
                        `}
                    >
                        <p className="rounded-t-lg py-2 text-4xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">
                            Choose a scenario
                        </p>
                        
                        <div className="px-4 py-2 overflow-auto overscroll-contain">
                            <InvitationMatchScenarioPicker
                                value={selection}
                                onChange={setSelection}
                                disabled={accepting}
                            />
                        </div>
                    </div>
                    
                    <div className="flex min-h-0 min-w-0 flex-col gap-4 md:justify-between md:overflow-y-auto">
                        <div
                            className={`
                                flex flex-col
                                max-h-2/6
                                rounded-lg
                                gap-2
                                bg-radial
                                from-accent-base-start via-accent-base-middle to-accent-base-end
                            `}
                        >  
                            <p className="py-2 rounded-t-lg text-2xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">Match Rules</p>
                            <div className="overflow-auto overscroll-contain mx-2 flex flex-col">
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">1.</p>
                                    <p className="text-md">Choose a scenario to play through with your opponent</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">2.</p>
                                    <p className="text-md">Select whether you would like to play for elo with your opponent</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">3.</p>
                                    <p className="text-md">Accept your opponents challenge</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">4.</p>
                                    <p className="text-md">Wait for the system to randomly pick one of the two selected scenarios to play through</p>
                                </div>
                                <div className="mx-2 my-1 border-b-2 border-ink"/>
                                <div className="flex flex-row gap-2">
                                    <p className="text-lg font-bold">5.</p>
                                    <p className="text-md">Have Fun!</p>
                                </div>
                            </div>
                        </div>

                        <div
                            className={`
                                flex flex-col
                                overflow-hidden
                                rounded-lg
                                gap-2
                                bg-radial
                                from-accent-base-start via-accent-base-middle to-accent-base-end
                            `}
                        >  
                            <p className="py-2 text-2xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">Your Opponent</p>
                            <div className="min-w-0 space-y-1 px-4 pb-4 pt-2 text-ink">
                                <p className="break-words text-lg font-semibold">
                                    {inviterName ?? "Loading opponent…"}
                                </p>
                                <p className="break-words text-sm">
                                    Chosen scenario:{" "}
                                    <span className="font-medium">
                                        {inviterScenarioTitle ?? "Loading scenario…"}
                                    </span>
                                </p>
                            </div>

                        </div>

                        <div
                            className={`
                                flex flex-col
                                overflow-hidden
                                rounded-lg
                                gap-2
                                bg-radial
                                from-accent-base-start via-accent-base-middle to-accent-base-end
                            `}
                        >  
                            <p className="py-2 text-2xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">Match Settings</p>
                            <label className="mx-4 py-2 text-lg">
                                <input
                                    type="checkbox"
                                    checked={senderRequestedElo && isChecked}
                                    disabled={!senderRequestedElo || accepting || declining}
                                    onChange={handleChange}
                                    className="px-2 mx-2"
                                />
                                Play for Elo
                            </label>
                        </div>
                        
                        <div
                            className={`
                                flex flex-col
                                overflow-y-scroll
                                overscroll-contain
                                rounded-lg
                                gap-2
                                bg-radial
                                from-accent-base-start via-accent-base-middle to-accent-base-end
                            `}
                        >  
                            <p className="py-2 text-2xl text-ink text-center font-bold bg-radial from-accent-start via-accent-middle to-accent-end">Match Handler</p>
                            <button
                                type="button"
                                disabled={!selection || accepting || declining}
                                onClick={() => void handleAcceptChallenge()}
                                className={`
                                    mx-4 px-4 py-3
                                    rounded-lg border-2
                                    bg-radial
                                    from-contrast-start
                                    via-contrast-middle 
                                    to-contrast-end
                                    text-left text-ink
                                    hover:border-contrast-middle
                                    hover:scale-102
                                    active:scale-98
                                    active:brightness-80
                                `}
                            >
                                {accepting ? "Accepting…" : "Accept Challenge"}
                            </button>

                            <button
                                type="button"
                                disabled={!selection || accepting || declining}
                                onClick={() => void handleDecline()}
                                className={`
                                    mx-4 mb-2 px-4 py-3
                                    rounded-lg border-2
                                    bg-radial
                                    from-contrast-start
                                    via-contrast-middle 
                                    to-contrast-end
                                    text-left text-ink
                                    hover:border-contrast-middle
                                    hover:scale-102
                                    active:scale-98
                                    active:brightness-80
                                `}
                            >
                                {declining ? "Declining..." : "Decline Challenge"}
                            </button>

                            {acceptError && (
                                <p role="alert" className="text-center text-ink">{acceptError}</p>
                            )}

                            {decliningError && (
                                <p role="alert" className="text-center text-ink">{decliningError}</p>
                            )}
                        </div>
                    </div>
                    
                </main>
            </div>
        );
    }

    return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-accent-start border-t-transparent" />

            <h1 className="text-3xl font-bold text-ink">
                Waiting for your opponent...
            </h1>

            <p className="text-muted">
                Your challenge has been sent. You'll automatically enter
                the lobby when your opponent accepts.
            </p>
            <button
                type="button"
                onClick={handleCancelChallenge}
                disabled={cancelling}
                className={`
                    rounded-lg
                    bg-linear-to-b
                    from-accent-base-start
                    via-accent-base-middle
                    to-accent-base-end
                    border-4 border-accent-start
                    text-lg
                    px-8 py-4
                    hover:brightness-110
                    hover:scale-105
                    active:scale-95

                `}
            >
                {cancelling ? "Cancelling..." : "Exit Challenge"}
            </button>

            {cancelError && (
            <p className={`
                rounded-lg
                bg-linear-to-b
                from-accent-base-start
                via-accent-base-middle
                to-accent-base-end
                text-ink text-md
                px-8 py-4
            `}>
                {cancelError}
            </p>
            )}
        </main>
    );
}