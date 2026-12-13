import { REACTION_MAP } from "./reactions";

export const formatTimeAgo = (dateValue) => {
  if (!dateValue) return "Just now";
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "Just now";

  const diffMinutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

export const getNotificationDetails = (notification) => {
  const actor = notification.actorUsername || "Someone";
  switch (notification.type) {
    case "reaction": {
      const type = REACTION_MAP[notification.reactionType] ? notification.reactionType : "heart";
      const reaction = REACTION_MAP[type];
      return {
        iconType: type,
        actionText: `reacted ${reaction.label} to your post`,
        detail: notification.postCaption ? `“${notification.postCaption}”` : "",
        destination: notification.postId ? `/profile?post=${notification.postId}` : "/profile",
        actor,
      };
    }
    case "comment":
      return {
        iconType: "comment",
        actionText: "commented on your post",
        detail: notification.commentText ? `“${notification.commentText}”` : "",
        destination: notification.postId ? `/profile?post=${notification.postId}` : "/profile",
        actor,
      };
    case "bond_request":
      return {
        iconType: "bond_request",
        actionText: "sent you a bond request",
        detail: "Accept or decline on your Bonds page",
        destination: "/bonds",
        actor,
      };
    case "bond_accepted":
      return {
        iconType: "bond_accepted",
        actionText: "accepted your bond request",
        detail: "",
        destination: `/profile/${encodeURIComponent(actor)}`,
        actor,
      };
    default:
      return {
        iconType: "default",
        actionText: "sent you an update",
        detail: "",
        destination: "/feed",
        actor,
      };
  }
};
