import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Nav from "./Nav";
import PostCard from "./PostCard";
import Avatar from "./Avatar";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL } from "../config/api";

const Feed = () => {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const { user } = useAuth();
  const username = user?.user?.username || "S";
  const userProfilePic = user?.user?.profilePic || "";

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/getposts`);
      if (!response.ok) throw new Error("We couldn't load the feed just now.");
      const data = await response.json();
      const ordered = Array.isArray(data)
        ? [...data].reverse().sort((a, b) => {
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
  }, []);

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
        <div className="feed-heading">
          <h1>Your community</h1>
          <p>A little inspiration from people like you.</p>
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
              <div className="feed-state">
                <strong>It’s quiet in here… for now.</strong>
                <p>Start things off with a moment worth sharing.</p>
                <button type="button" className="button-primary" onClick={() => navigate("/addpost")}>
                  Create the first post
                </button>
              </div>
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
