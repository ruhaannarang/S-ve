import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Nav from "./Nav";
import PostCard from "./PostCard";
import Avatar from "./Avatar";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";

const Feed = () => {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedTab, setFeedTab] = useState("bonds");
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();

  const userId = user?.user?._id;
  const username = user?.user?.username || "S";
  const userProfilePic = user?.user?.profilePic || "";
  const activeScope = userId ? feedTab : "all";

  const fetchPosts = useCallback(async () => {
    if (authLoading) return;
    setLoading(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      const query = activeScope === "bonds" ? "?scope=bonds" : "";
      const headers = activeScope === "bonds" && token ? { "auth-token": token } : {};

      const response = await fetch(`${API_BASE_URL}/getposts${query}`, { headers });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "We couldn't load the feed just now"));
      }
      const ordered = Array.isArray(data)
        ? [...data].sort((a, b) => {
            const timeA = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
            const timeB = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
            return timeB - timeA;
          })
        : [];
      setPosts(ordered);
    } catch (fetchError) {
      setError(fetchError.message || "We couldn't load the feed just now.");
    } finally {
      setLoading(false);
    }
  }, [authLoading, activeScope]);

  useEffect(() => {
    fetchPosts();
  }, [fetchPosts]);

  const handlePostUpdated = (updatedPost) => {
    setPosts((current) =>
      current.map((item) => (item._id === updatedPost._id ? updatedPost : item)),
    );
  };

  const handlePostDeleted = (deletedPostId) => {
    setPosts((current) => current.filter((item) => item._id !== deletedPostId));
  };

  return (
    <div className="app-shell">
      <Nav />
      <div className="feed-shell">
        <div className="feed-heading-row">
          <div className="feed-heading">
            <h1>Your community</h1>
            <p>
              {activeScope === "bonds"
                ? "Showing posts from people you’re bonded with."
                : "A little inspiration from people like you."}
            </p>
          </div>

          {userId && (
            <div className="feed-tabs" role="tablist" aria-label="Filter feed posts">
              <button
                type="button"
                role="tab"
                aria-selected={feedTab === "bonds"}
                className={`bonds-tab${feedTab === "bonds" ? " active" : ""}`}
                onClick={() => setFeedTab("bonds")}
              >
                Bonds
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={feedTab === "all"}
                className={`bonds-tab${feedTab === "all" ? " active" : ""}`}
                onClick={() => setFeedTab("all")}
              >
                All community
              </button>
            </div>
          )}
        </div>

        <div className="feed-layout">
          <main className="feed-main">
            <button
              type="button"
              className="feed-compose-bar"
              onClick={() => navigate("/addpost")}
            >
              <span className="compose-avatar" aria-hidden="true">
                <Avatar src={userProfilePic} name={username} />
              </span>
              <span className="compose-placeholder">What’s a small win today?</span>
              <span className="compose-submit">Share</span>
            </button>

            {loading ? (
              <div className="feed-state">
                <strong>Gathering the good stuff…</strong>
                <p>One moment while the feed loads.</p>
              </div>
            ) : error ? (
              <div className="feed-state">
                <strong>We hit a little pause.</strong>
                <p>{error}</p>
                <button type="button" className="button-primary" onClick={fetchPosts}>Try again</button>
              </div>
            ) : posts.length === 0 ? (
              activeScope === "bonds" ? (
                <div className="feed-state">
                  <strong>No posts from your bonds yet</strong>
                  <p>Connect with people on Bonds, or browse all community posts.</p>
                  <div className="feed-state-actions">
                    <button type="button" className="button-primary" onClick={() => setFeedTab("all")}>
                      Explore all posts
                    </button>
                    <button type="button" className="button-outline" onClick={() => navigate("/bonds")}>
                      Find bonds
                    </button>
                  </div>
                </div>
              ) : (
                <div className="feed-state">
                  <strong>It’s quiet in here… for now.</strong>
                  <p>Start things off with a moment worth sharing.</p>
                  <button type="button" className="button-primary" onClick={() => navigate("/addpost")}>
                    Create the first post
                  </button>
                </div>
              )
            ) : (
              <div className="feed-list">
                {posts.map((post, index) => (
                  <PostCard
                    key={post._id || `${post.username}-${index}`}
                    post={post}
                    onPostUpdated={handlePostUpdated}
                    onPostDeleted={handlePostDeleted}
                  />
                ))}
              </div>
            )}
          </main>

          <aside className="feed-sidebar" aria-label="Community shortcuts">
            <section className="sidebar-card">
              <h3>Make a connection</h3>
              <p>Say hello and see who’s around.</p>
              <button type="button" className="sidebar-cta" onClick={() => navigate("/message")}>
                Visit public chat
              </button>
            </section>

            <section className="sidebar-reminder">
              <h3>A friendly reminder</h3>
              <p>Being yourself is your biggest social strength.</p>
            </section>
          </aside>
        </div>
      </div>
      <button type="button" className="mobile-compose" aria-label="Create a post" onClick={() => navigate("/addpost")}>
        ＋
      </button>
    </div>
  );
};

export default Feed;
