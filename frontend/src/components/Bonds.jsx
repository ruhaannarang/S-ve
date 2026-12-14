import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Nav from "./Nav";
import Avatar from "./Avatar";
import BondScoreBadge from "./BondScoreBadge";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import { triggerBondCelebration } from "../utils/celebration";

const Bonds = () => {
  const { user, setUser, loading: authLoading } = useAuth();
  const currentUserId = user?.user?._id;

  const [users, setUsers] = useState([]);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [bonds, setBonds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("bonded");
  const [busyId, setBusyId] = useState("");

  const fetchBondsData = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/users`, {
        headers: { "auth-token": token },
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not load community members"));
      }
      setUsers(Array.isArray(data.users) ? data.users : []);
      setIncomingRequests(Array.isArray(data.incomingRequests) ? data.incomingRequests : []);
      setBonds(Array.isArray(data.bonds) ? data.bonds : []);
    } catch (fetchError) {
      setError(fetchError.message || "Could not load community members.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentUserId) {
      fetchBondsData();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [currentUserId, authLoading, fetchBondsData]);

  const syncAuthUser = async (token) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/getuser`, {
        headers: { "auth-token": token },
      });
      if (res.ok) {
        const profile = await res.json();
        if (profile?.user) setUser(profile);
      }
    } catch {
      // Non-blocking sync
    }
  };

  const handleBondAction = async (targetUserId, action, targetUsername = "") => {
    const token = localStorage.getItem("token");
    if (!token || busyId) return;

    setBusyId(targetUserId);
    setError("");

    try {
      const response = await fetch(`${API_BASE_URL}/api/users/bonds/${action}/${targetUserId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "auth-token": token,
        },
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Action failed"));
      }
      if (action === "accept") {
        triggerBondCelebration(
          targetUsername ? `Bonded with ${targetUsername}!` : "Bond accepted!",
          "You’re now connected on S+ve.",
        );
      }
      await Promise.all([fetchBondsData(), syncAuthUser(token)]);
    } catch (actionError) {
      setError(actionError.message || "Action failed. Please try again.");
    } finally {
      setBusyId("");
    }
  };

  const query = search.trim().toLowerCase();
  const matchesQuery = (member) =>
    !query ||
    member.username.toLowerCase().includes(query) ||
    (member.bio || "").toLowerCase().includes(query);

  const visibleList =
    tab === "bonded"
      ? bonds.filter(matchesQuery)
      : tab === "requests"
        ? incomingRequests.filter(matchesQuery)
        : users.filter(matchesQuery);

  return (
    <div className="app-shell">
      <Nav />
      <main className="bonds-shell">
        <div className="bonds-header">
          <div>
            <h1>Community bonds</h1>
            <p>Find people you connect with. A bond forms once they accept your request.</p>
          </div>
          {currentUserId && (
            <div className="bonds-stats-pill">
              <strong>{bonds.length}</strong> {bonds.length === 1 ? "bond" : "bonds"}
            </div>
          )}
        </div>

        {!authLoading && !currentUserId ? (
          <div className="feed-state">
            <strong>Sign in to build bonds</strong>
            <p>Log in to browse members and send or accept bond requests.</p>
            <Link className="button-primary" to="/login">Log in</Link>
          </div>
        ) : (
          <>
            {incomingRequests.length > 0 && (
              <section className="bonds-requests-box" aria-label="Pending bond requests">
                <div className="bonds-section-title">
                  <h2>Pending bond requests</h2>
                  <span className="bonds-badge">{incomingRequests.length}</span>
                </div>
                <div className="bonds-grid">
                  {incomingRequests.map((requester) => {
                    const isBusy = busyId === requester._id;
                    return (
                      <article className="bond-card pending" key={requester._id}>
                        <div className="bond-card-main">
                          <Link to={`/profile/${encodeURIComponent(requester.username)}`} className="bond-avatar yellow">
                            <Avatar src={requester.profilePic} name={requester.username} />
                          </Link>
                          <div className="bond-meta">
                            <Link to={`/profile/${encodeURIComponent(requester.username)}`} className="bond-name">
                              <strong>{requester.username}</strong>
                            </Link>
                            <p>{requester.bio || "Wants to create a bond with you"}</p>
                            <span className="bond-count-label">
                              {requester.bondsCount} {requester.bondsCount === 1 ? "bond" : "bonds"}
                            </span>
                          </div>
                        </div>
                        <div className="bond-actions">
                          <button
                            type="button"
                            className="bond-btn primary"
                            onClick={() => handleBondAction(requester._id, "accept", requester.username)}
                            disabled={isBusy}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="bond-btn ghost"
                            onClick={() => handleBondAction(requester._id, "decline")}
                            disabled={isBusy}
                          >
                            Decline
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="bonds-toolbar">
              <div className="bonds-tabs" role="tablist" aria-label="Filter community members">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "bonded"}
                  className={`bonds-tab${tab === "bonded" ? " active" : ""}`}
                  onClick={() => setTab("bonded")}
                >
                  My bonds ({bonds.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "all"}
                  className={`bonds-tab${tab === "all" ? " active" : ""}`}
                  onClick={() => setTab("all")}
                >
                  All users ({users.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "requests"}
                  className={`bonds-tab${tab === "requests" ? " active" : ""}`}
                  onClick={() => setTab("requests")}
                >
                  Requests ({incomingRequests.length})
                </button>
              </div>

              <input
                type="search"
                className="bonds-search"
                placeholder="Search by username or bio…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search community users"
              />
            </div>

            {error && <div className="errorbox" role="alert">{error}</div>}

            {loading ? (
              <div className="feed-state">
                <strong>Loading community members…</strong>
                <p>One moment while we gather everyone.</p>
              </div>
            ) : visibleList.length === 0 ? (
              <div className="feed-state">
                <strong>
                  {tab === "bonded"
                    ? query
                      ? "No matching bonds found"
                      : "No bonds yet"
                    : tab === "requests"
                      ? "No incoming bond requests"
                      : "No matching users found"}
                </strong>
                <p>
                  {tab === "bonded" && !query
                    ? "Send a bond request from the All users tab—once they accept, they’ll show up here."
                    : "Try clearing your search or check back soon."}
                </p>
                {tab === "bonded" && !query && (
                  <button type="button" className="button-primary" onClick={() => setTab("all")}>
                    Browse all users
                  </button>
                )}
              </div>
            ) : (
              <div className="bonds-grid">
                {visibleList.map((member) => {
                  const isBusy = busyId === member._id;
                  const status = member.bondStatus || (tab === "bonded" ? "bonded" : "none");

                  return (
                    <article className="bond-card" key={member._id}>
                      <div className="bond-card-main">
                        <Link to={`/profile/${encodeURIComponent(member.username)}`} className="bond-avatar">
                          <Avatar src={member.profilePic} name={member.username} />
                        </Link>
                        <div className="bond-meta">
                          <Link to={`/profile/${encodeURIComponent(member.username)}`} className="bond-name">
                            <strong>{member.username}</strong>
                          </Link>
                          <p>{member.bio || "Part of the S+ve community"}</p>
                          <div className="bond-meta-badges">
                            <span className="bond-count-label">
                              {member.bondsCount} {member.bondsCount === 1 ? "bond" : "bonds"}
                            </span>
                            {status === "bonded" && (
                              <BondScoreBadge
                                score={member.bondScore || 0}
                                showLabel
                                compact
                                size={15}
                              />
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="bond-actions">
                        {status === "none" && (
                          <button
                            type="button"
                            className="bond-btn primary"
                            onClick={() => handleBondAction(member._id, "request")}
                            disabled={isBusy}
                          >
                            {isBusy ? "Sending…" : "Create bond"}
                          </button>
                        )}
                        {status === "sent" && (
                          <>
                            <span className="bond-status-pill">Request sent</span>
                            <button
                              type="button"
                              className="bond-btn ghost"
                              onClick={() => handleBondAction(member._id, "cancel")}
                              disabled={isBusy}
                            >
                              Cancel
                            </button>
                          </>
                        )}
                        {status === "incoming" && (
                          <>
                            <button
                              type="button"
                              className="bond-btn primary"
                              onClick={() => handleBondAction(member._id, "accept", member.username)}
                              disabled={isBusy}
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              className="bond-btn ghost"
                              onClick={() => handleBondAction(member._id, "decline")}
                              disabled={isBusy}
                            >
                              Decline
                            </button>
                          </>
                        )}
                        {status === "bonded" && (
                          <>
                            <Link to={`/messages/${member._id}`} className="bond-btn primary bond-msg-link">
                              Message
                            </Link>
                            <button
                              type="button"
                              className="bond-btn ghost"
                              onClick={() => handleBondAction(member._id, "remove")}
                              disabled={isBusy}
                            >
                              Remove
                            </button>
                          </>
                        )}
                      </div>
                    </article>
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

export default Bonds;
