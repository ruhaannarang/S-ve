import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, parseJsonSafe } from "../config/api";
import { formatTimeAgo, getNotificationDetails } from "../utils/notifications";
import { triggerBondCelebration } from "../utils/celebration";
import { ensureLocalIdentity } from "../crypto/e2eeManager";
import Brand from "./Brand";
import ReactionIcon from "./ReactionIcon";
import Avatar from "./Avatar";

const Nav = () => {
  const { user, loading, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const bellWrapRef = useRef(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadDirectCount, setUnreadDirectCount] = useState(0);

  const userId = user?.user?._id;

  const fetchNotifications = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token || !userId) return;
    try {
      const response = await fetch(`${API_BASE_URL}/api/notifications`, {
        headers: { "auth-token": token },
      });
      if (!response.ok) return;
      const data = await parseJsonSafe(response);
      if (data?.__nonJson) return;
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      setNotifications(list);
      setUnreadCount(typeof data.unreadCount === "number" ? data.unreadCount : 0);

      const unreadAccepts = list.filter((n) => n.type === "bond_accepted" && !n.read);
      if (unreadAccepts.length > 0) {
        let seen = [];
        try {
          seen = JSON.parse(sessionStorage.getItem("sve_celebrated_bonds") || "[]");
        } catch {
          seen = [];
        }
        const seenSet = new Set(seen);
        const freshAccept = unreadAccepts.find((n) => !seenSet.has(n._id));
        if (freshAccept) {
          unreadAccepts.forEach((n) => seenSet.add(n._id));
          try {
            sessionStorage.setItem("sve_celebrated_bonds", JSON.stringify(Array.from(seenSet)));
          } catch {
            // Ignore storage quota errors
          }
          triggerBondCelebration(
            `${freshAccept.actorUsername || "Someone"} accepted your bond!`,
            "You’re now connected on S+ve.",
          );
        }
      }
    } catch {
      // Ignore transient network errors for background bell polling
    }
  }, [userId]);

  const fetchUnreadDirectCount = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token || !userId) return;
    try {
      const response = await fetch(`${API_BASE_URL}/api/direct-chat/unread-count`, {
        headers: { "auth-token": token },
      });
      if (!response.ok) return;
      const data = await parseJsonSafe(response);
      if (typeof data?.unreadCount === "number") {
        setUnreadDirectCount(data.unreadCount);
      }
    } catch {
      // Ignore transient network errors
    }
  }, [userId]);

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!userId || !token) return;
    ensureLocalIdentity(userId, token)
      .then((res) => {
        if (res?.status === "needs_login") {
          window.dispatchEvent(new Event("sve-e2ee-needs-login"));
        }
      })
      .catch(() => {});
  }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    const timeoutId = setTimeout(() => {
      fetchNotifications();
      fetchUnreadDirectCount();
    }, 0);
    const intervalId = setInterval(() => {
      fetchNotifications();
      fetchUnreadDirectCount();
    }, 30000);
    window.addEventListener("focus", fetchNotifications);
    window.addEventListener("focus", fetchUnreadDirectCount);
    window.addEventListener("sve-direct-unread-refresh", fetchUnreadDirectCount);
    return () => {
      clearTimeout(timeoutId);
      clearInterval(intervalId);
      window.removeEventListener("focus", fetchNotifications);
      window.removeEventListener("focus", fetchUnreadDirectCount);
      window.removeEventListener("sve-direct-unread-refresh", fetchUnreadDirectCount);
    };
  }, [userId, location.pathname, fetchNotifications, fetchUnreadDirectCount]);

  useEffect(() => {
    if (!notifOpen) return undefined;
    const handleOutside = (event) => {
      if (bellWrapRef.current && !bellWrapRef.current.contains(event.target)) {
        setNotifOpen(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === "Escape") setNotifOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [notifOpen]);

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

  const handleOpenNotification = async (item) => {
    const { destination } = getNotificationDetails(item);
    setNotifOpen(false);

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

  if (loading) {
    return (
      <div className="app-nav-wrap">
        <div className="app-nav">
          <div className="naverror">Loading your community…</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="app-nav-wrap">
        <nav className="app-nav" aria-label="Main navigation">
          <Brand />
          <div className="nav-actions">
            <Link className="nav-login" to="/login">Log in</Link>
            <Link className="button-primary" to="/signup">Join S+ve</Link>
          </div>
        </nav>
      </div>
    );
  }

  const username = user?.user?.username || "friend";
  const email = user?.user?.email;
  const profilePic = user?.user?.profilePic || "";
  const pendingBondCount = Array.isArray(user?.user?.bondRequests)
    ? user.user.bondRequests.length
    : 0;

  const links = [
    ["/feed", "Feed"],
    ["/bonds", "Bonds"],
    ["/messages", "Messages"],
    ["/message", "Public chat"],
    ["/chat", "S+ AI"],
    ["/profile", "Profile"],
  ];

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  const isActive = (path) => {
    if (path === "/profile") {
      return location.pathname === "/profile" || location.pathname.startsWith("/profile/");
    }
    if (path === "/messages") {
      return location.pathname === "/messages" || location.pathname.startsWith("/messages/");
    }
    return location.pathname === path;
  };

  return (
    <div className="app-nav-wrap">
      <nav className="app-nav" aria-label="Main navigation">
        <Brand to="/feed" />
        <div className="app-links">
          {links.map(([path, label]) => (
            <Link key={path} to={path} className={isActive(path) ? "active" : ""}>
              {label}
              {path === "/bonds" && pendingBondCount > 0 && (
                <span className="nav-badge" aria-label={`${pendingBondCount} pending bond requests`}>
                  {pendingBondCount}
                </span>
              )}
              {path === "/messages" && unreadDirectCount > 0 && (
                <span className="nav-badge" aria-label={`${unreadDirectCount} unread private messages`}>
                  {unreadDirectCount > 9 ? "9+" : unreadDirectCount}
                </span>
              )}
            </Link>
          ))}
        </div>
        <div className="profile-menu">
          <div className="nav-bell-wrap" ref={bellWrapRef}>
            <button
              type="button"
              className={`nav-bell-btn${notifOpen || location.pathname === "/notifications" ? " active" : ""}`}
              onClick={() => {
                const next = !notifOpen;
                setNotifOpen(next);
                if (next) fetchNotifications();
              }}
              aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
              aria-expanded={notifOpen}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-2.5 8-2.5 8h17s-2.5-1.5-2.5-8Z" />
                <path d="M10.3 20a2 2 0 0 0 3.4 0" />
              </svg>
              {unreadCount > 0 && (
                <span className="nav-bell-badge">{unreadCount > 9 ? "9+" : unreadCount}</span>
              )}
            </button>

            {notifOpen && (
              <div className="notif-dropdown" role="region" aria-label="Recent notifications">
                <div className="notif-dropdown-head">
                  <strong>Notifications</strong>
                  {unreadCount > 0 && (
                    <button type="button" className="notif-read-all" onClick={handleMarkAllRead}>
                      Mark all read
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <div className="notif-empty">No notifications yet.</div>
                ) : (
                  <div className="notif-dropdown-list">
                    {notifications.slice(0, 7).map((item) => {
                      const info = getNotificationDetails(item);
                      return (
                        <button
                          key={item._id}
                          type="button"
                          className={`notif-item${item.read ? "" : " unread"}`}
                          onClick={() => handleOpenNotification(item)}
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

                <Link
                  to="/notifications"
                  className="notif-dropdown-footer"
                  onClick={() => setNotifOpen(false)}
                >
                  View all notifications
                </Link>
              </div>
            )}
          </div>

          <Link
            to="/profile"
            className="profile-avatar"
            title={email ? `${username} (${email})` : username}
            aria-label={`${username}'s profile`}
          >
            <Avatar src={profilePic} name={username} />
          </Link>
          <button type="button" className="logout-button" onClick={handleLogout}>
            Log out
          </button>
        </div>
      </nav>
    </div>
  );
};

export default Nav;
