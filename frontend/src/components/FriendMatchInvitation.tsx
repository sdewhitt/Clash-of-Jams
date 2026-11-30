import { useEffect, useState } from "react";
import type { AppNotification } from "@/lib/schema/types";
import { declineFriendMatchInvitation } from "@/lib/matchmaking/gameInvitations";
import { getFriendName } from "@/lib/friendship/friendRequests";
import { deleteNotification } from "@/lib/notifications/readNotifications";
import { useNavigate } from "react-router";
import { Trash } from "lucide-react";

interface FriendMatchInvitationProps {
    notification: AppNotification;
}

const buttonStyles = {
    primary: `
        bg-linear-to-r 
        from-contrast-start
        via-contrast-middle 
        to-contrast-end
        border-2 border-ink
        hover:brightness-110
        text-ink
    `,
    success: `
        bg-linear-to-r from-emerald-600 to-green-500
        border-2 border-ink
        hover:from-emerald-500 hover:to-green-400
        text-white
    `,
    danger: `
        bg-linear-to-r from-red-700 to-rose-600
        border-2 border-ink
        hover:from-red-600 hover:to-rose-500
        text-white
    `,
    secondary: `
        bg-linear-to-r 
        from-contrast-start
        via-contrast-middle 
        to-contrast-end
        brightness-80
        border border-line
        hover:bg-line
        text-muted
    `,
};

const baseButtonStyle = `
    inline-flex items-center justify-center
    rounded-lg px-4 py-2.5
    text-md font-semibold
    shadow-md
    transition-all duration-200 ease-in-out
    hover:shadow-lg
    active:scale-95
    disabled:cursor-not-allowed
    disabled:opacity-50
    disabled:hover:scale-100
`;

export function FriendMatchInvitation({ notification, }: FriendMatchInvitationProps) {
    const navigate = useNavigate();

    const [friendName, setFriendName] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    const [declining, setDeclining] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function handleDecline() {
        if (declining) return;

        try {
            setDeclining(true);
            setError(null);

            await declineFriendMatchInvitation({ invitationId: notification.requestId, });
        } catch (err) {
            console.error("Failed to decline invitation:", err);

            setError(
                err instanceof Error
                    ? err.message
                    : "Unable to decline invitation."
            );
        } finally {
            setDeclining(false);
        }
    }

    async function handleNotificationDeletion(){
        void handleDecline();
        deleteNotification(notification.id ?? "")
    }

    useEffect(() => {
        let cancelled = false;

        async function fetchFriend() {
            try {
                const friendNameReq = await getFriendName(notification.notifierUid);

                if (!cancelled) {
                    setFriendName(friendNameReq.displayName ?? null);
                }
            } catch (err) {
                if (!cancelled) {
                    setError("Unable to load friend name.");
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        }

        fetchFriend();

        return () => {
            cancelled = true;
        };
    }, [notification]);

    if (loading) {
        return <p className={`
            bg-linear-to-b
            from-contrast-start from-50
            via-contrast-middle
            to-contrast-end to-70
            brightness-80
            border-b border-line 
            text-sm text-ink
            p-4
        `}>
            Loading...
        </p>;
    }

    if (error) {
        return <p className={`
            bg-linear-to-b
            from-contrast-start from-50
            via-contrast-middle
            to-contrast-end to-70
            brightness-80
            border-b border-line 
            text-sm text-ink
            p-4
        `}>
            {error}
        </p>;
    }

    const disabled = declining;

    const getButtonClass = (style: keyof typeof buttonStyles) => `
        ${baseButtonStyle}
        ${buttonStyles[style]}
        ${disabled ? '' : 'hover:-translate-y-0.5'}
    `;

    return (
        <div 
            className={`
                flex flex-col gap-4
                bg-linear-to-b
                from-contrast-start from-50
                via-contrast-middle
                to-contrast-end to-70
                brightness-80
                border-b border-line
                hover:brightness-110
            `}
        >
            <div
                className={`
                    w-full 
                    flex flex-row 
                    gap-3 p-4
                `}
            >
                <button
                    type="button"
                    aria-label="Delete notification"
                    disabled={!notification.id}
                    onClick={() => handleNotificationDeletion()}
                    className="notification-delete grid size-9 place-items-center self-center rounded-md text-inverse-ink hover:bg-accent-middle/30 hover:text-accent-middle"
                >
                    <Trash className="notification-delete-icon" size={24} aria-hidden="true" />
                </button>

                <div className="flex flex-1 flex-row justify-between">
                    <div className="flex flex-1 flex-col gap-2">
                        <div>
                            <p className="font-semibold text-ink">
                                {friendName} challenged you!
                            </p>

                            <p className="mt-1 text-sm text-inverse-ink">
                                Choose whether you want to play a match.
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-1 flex-row items-center justify-end gap-4">
                        <div
                            className={`
                                rounded-full
                                bg-radial
                                from-accent-start
                                via-accent-middle
                                to-accent-end
                                outline-4
                                brightness-110
                                opacity-85
                                px-4 py-2
                                ${notification.read ? "outline-accent-start" : "animate-pulse outline-ink"}
                            `}
                        >
                            {notification.read ? "Read" : "Unread"}
                        </div>

                        {(!notification.read) && (
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => navigate(
                                        `/multiplayer/friend-invitations/${encodeURIComponent(notification.requestId)}`,
                                    )}
                                    disabled={declining}
                                    className={`
                                        ${getButtonClass('success')}
                                        flex-1
                                    `}
                                >
                                    Review Challenge
                                </button>
            
                                <button
                                    type="button"
                                    onClick={() => handleDecline()}
                                    disabled={declining}
                                    className={`
                                        ${getButtonClass('danger')}
                                        flex-1
                                    `}
                                >
                                    {declining ? "Declining..." : "Decline"}
                                </button>
            
                            </div>
                        )}
                    </div>
                </div>
            </div>
            {error && (
                <p role="alert" className="text-sm text-accent-start">
                    {error}
                </p>
            )}
        </div>
    );
}