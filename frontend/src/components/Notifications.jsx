import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Nav from "./Nav";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import { formatTimeAgo, getNotificationDetails } from "../utils/notifications";
import ReactionIcon from "./ReactionIcon";
import Avatar from "./Avatar";

const Notifications = () => {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const userId = user?.user?._id;

  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchNotifications = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/notifications`, {
        headers: { "auth-token": token },
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not load notifications"));
      }
      setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
      setUnreadCount(typeof data.unreadCount === "number" ? data.unreadCount : 0);
    } catch (fetchError) {
      setError(fetchError.message || "Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (userId) {
      fetchNotifications();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [userId, authLoading, fetchNotifications]);

  const handleMarkAllRead = async () => {
    const token = localStorage.getItem("token");
    if (!token || unreadCount === 0) return;

    setNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
    setUnreadCount(0);

    try {
      await fetch(`${API_BASE_URL}/api/notifications/read-all`, {
        method: "POST",
        headers: { "auth-token": token },
      });
    } catch {
      fetchNotifications();
    }
  };

  const handleOpen = async (item) => {
    const { destination } = getNotificationDetails(item);

    if (!item.read) {
      setNotifications((prev) =>
        prev.map((n) => (n._id === item._id ? { ...n, read: true } : n)),
      );
      setUnreadCount((count) => Math.max(0, count - 1));

      const token = localStorage.getItem("token");
      if (token) {
        fetch(`${API_BASE_URL}/api/notifications/${item._id}/read`, {
          method: "POST",
          headers: { "auth-token": token },
        }).catch(() => {});
      }
    }

    navigate(destination);
  };

  const visibleItems =
    filter === "unread"
      ? notifications.filter((item) => !item.read)
      : notifications;

  return (
    <div className="app-shell">
      <Nav />
      <main className="notif-shell">
        <div className="bonds-header">
          <div>
            <h1>Notifications</h1>
            <p>Reactions, comments, and bond updates from your community.</p>
          </div>
          {userId && unreadCount > 0 && (
            <button type="button" className="bond-btn primary" onClick={handleMarkAllRead}>
              Mark all read ({unreadCount})
            </button>
          )}
        </div>

        {!authLoading && !userId ? (
          <div className="feed-state">
            <strong>Sign in to see notifications</strong>
            <p>Log in to check reactions, comments, and bond requests.</p>
            <Link className="button-primary" to="/login">Log in</Link>
          </div>
        ) : (
          <>
            <div className="bonds-toolbar">
              <div className="bonds-tabs" role="tablist" aria-label="Filter notifications">
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === "all"}
                  className={`bonds-tab${filter === "all" ? " active" : ""}`}
                  onClick={() => setFilter("all")}
                >
                  All ({notifications.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === "unread"}
                  className={`bonds-tab${filter === "unread" ? " active" : ""}`}
                  onClick={() => setFilter("unread")}
                >
                  Unread ({unreadCount})
                </button>
              </div>
            </div>

            {error && <div className="errorbox" role="alert">{error}</div>}

            {loading ? (
              <div className="feed-state">
                <strong>Checking for updates…</strong>
                <p>One moment while your notifications load.</p>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="feed-state">
                <strong>{filter === "unread" ? "You’re all caught up" : "No notifications yet"}</strong>
                <p>
                  {filter === "unread"
                    ? "You’ve read every update."
                    : "When someone reacts, comments, or sends a bond request, it’ll show up here."}
                </p>
              </div>
            ) : (
              <div className="notif-page-list">
                {visibleItems.map((item) => {
                  const info = getNotificationDetails(item);
                  return (
                    <button
                      key={item._id}
                      type="button"
                      className={`notif-page-card${item.read ? "" : " unread"}`}
                      onClick={() => handleOpen(item)}
                    >
                      <span className="notif-item-avatar">
                        <span className="notif-avatar-frame">
                          <Avatar src={item.actorProfilePic} name={info.actor} />
                        </span>
                        <span className="notif-item-badge" aria-hidden="true">
                          <ReactionIcon type={info.iconType} size={13} />
                        </span>
                      </span>
                      <span className="notif-item-body">
                        <span className="notif-item-text">
                          <strong>{info.actor}</strong> {info.actionText}
                        </span>
                        {info.detail && <span className="notif-item-detail">{info.detail}</span>}
                        <span className="notif-item-time">{formatTimeAgo(item.updatedAt || item.createdAt)}</span>
                      </span>
                      {!item.read && <span className="notif-unread-dot" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};

export default Notifications;
