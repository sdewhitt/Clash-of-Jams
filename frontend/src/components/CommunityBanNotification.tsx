import { useEffect, useState } from "react";
import type { AppNotification } from "@/lib/schema/types";
import { deleteNotification, markNotificationRead } from "@/lib/notifications/readNotifications";
import { getFriendName } from "@/lib/friendship/friendRequests";
import { useNavigate } from "react-router";
import { Trash } from "lucide-react";

interface CommunityBanNotificationProps {
    notification: AppNotification;
}

export function CommunityBanNotification({notification,}: CommunityBanNotificationProps) {
    const navigate = useNavigate();

    const [senderName, setSenderName] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);


    const outsiderUid = notification.notifiedUid;

    const communityId = notification.requestId.slice(0, -(outsiderUid.length + 1));

    const communityName = notification.communityName || communityId || "this community";

    useEffect(() => {
        let cancelled = false;

        async function fetchSender() {
            try {
                const profile = await getFriendName(
                    notification.notifierUid
                );

                if (!cancelled) {
                    setSenderName(profile.displayName ?? null);
                }
            } catch (err) {
                console.error("Failed to fetch request sender:", err);

                if (!cancelled) {
                    setError("Unable to load request information.");
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        }

        fetchSender();

        return () => {
            cancelled = true;
        };
    }, [notification.notifierUid]);

    async function handleDismiss() {
        try {
            await deleteNotification(notification.id ?? "");
        } catch (err) {
            console.error("Failed to delete notification:", err);
            setError("Unable to dismiss notification.");
        }
    }

    if (loading) {
        return (
            <div className="flex h-full flex-row items-center bg-linear-to-b from-contrast-start from-50 via-contrast-middle to-contrast-end to-70 brightness-80  justify-center gap-4">
                <div className="h-8 w-8 animate-spin rounded-full border-6 border-accent-start border-t-transparent"></div>
                <p className="text-center text-2xl py-4">
                    Loading notification data...
                </p>
            </div>
        );
    }

    switch(notification.notificationType) {
        case "community_ban_sent":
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
                            onClick={() => handleDismiss()}
                            className="notification-delete grid size-9 place-items-center self-center rounded-md text-inverse-ink hover:bg-accent-middle/30 hover:text-accent-middle"
                        >
                            <Trash className="notification-delete-icon" size={24} aria-hidden="true" />
                        </button>
                    
                        <div
                            onClick={() => {
                                markNotificationRead(notification.id ?? "");
                                navigate('/social/my_communities');
                            }} 
                            className="flex flex-1 flex-row justify-between"
                        >
                            <div className="flex flex-1 flex-col gap-2">
                                <div>
                                    <p className="font-semibold text-ink">
                                        {`${senderName ?? "Someone"} banned you from ${communityName}.`}
                                    </p>
                
                                    <p className="text-sm text-inverse-ink">
                                        Notification Sent: {notification.createdAt?.toDate().toLocaleDateString()}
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

                                <span 
                                    id="navigate_to_pending_communities"
                                    className="ml-4 text-2xl text-inverse-ink"
                                >
                                    →
                                </span>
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
        case "community_unban_sent":
            return (
                <div
                    className={`
                        w-full 
                        flex flex-row 
                        gap-3 p-4
                        bg-linear-to-b
                        from-contrast-start from-50
                        via-contrast-middle
                        to-contrast-end to-70
                        brightness-80
                        border-b border-line
                        hover:brightness-110
                    `}
                >
                    <button
                        type="button"
                        aria-label="Delete notification"
                        disabled={!notification.id}
                        onClick={() => handleDismiss()}
                        className="notification-delete grid size-9 place-items-center self-center rounded-md text-inverse-ink hover:bg-accent-middle/30 hover:text-accent-middle"
                    >
                        <Trash className="notification-delete-icon" size={24} aria-hidden="true" />
                    </button>
                
                    <div
                        onClick={() => {
                            markNotificationRead(notification.id ?? "");
                            navigate(`/community/${encodeURIComponent(communityId)}`);
                        }} 
                        className="flex flex-1 flex-row items-center justify-between"
                    >
                        <p 
                            className="font-semibold text-ink"
                        >
                            {`${senderName ?? "Someone"} lifted your ban from ${communityName}.`}
                        </p>

                        <div className="flex flex-1 flex-row gap-4 items-center justify-end">
                            <div
                                className={`
                                    rounded-full
                                    bg-radial
                                    from-accent-start
                                    via-accent-middle
                                    to-accent-end
                                    outline-4
                                    brightness-120
                                    opacity-85
                                    px-4 py-2
                                    ${notification.read ? "outline-accent-start" : "animate-pulse outline-ink"}
                                `}
                            >
                                {notification.read ? "Read" : "Unread"}
                            </div>
                            <span 
                                id="navigate_to_user"
                                className="text-2xl text-inverse-ink"
                            >
                                →
                            </span>
                        </div>
                    </div>
                </div>
            );
        default:
            return null;
    }
}
