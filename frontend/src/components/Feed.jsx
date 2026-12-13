import React, { useEffect, useState } from "react";
import Nav from "./Nav";
import { useNavigate } from "react-router-dom";
import { API_BASE_URL } from "../config/api";

const Feed = () => {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    const fetchPosts = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/getposts`);
        if (!response.ok) throw new Error("We couldn't load the feed just now.");
        const data = await response.json();
        setPosts(Array.isArray(data) ? data : []);
      } catch (fetchError) {
        setError(fetchError.message || "We couldn't load the feed just now.");
      } finally {
        setLoading(false);
      }
    };
    fetchPosts();
  }, []);

  return (
    <div className="app-shell">
      <Nav />
      <div className="feed-layout">
        <main className="feed-main">
          <div className="feed-heading">
            <div>
              <div className="feed-eyebrow">The good side of social</div>
              <h1>Your community</h1>
              <p>A little inspiration from people like you.</p>
            </div>
            <button className="button-primary" onClick={() => navigate("/addpost")}><span aria-hidden="true">＋</span> Share a moment</button>
          </div>

          {loading ? (
            <div className="feed-state"><strong>Gathering the good stuff…</strong>One moment while the feed loads.</div>
          ) : error ? (
            <div className="feed-state"><strong>We hit a little pause.</strong>{error}<br /><button className="button-primary" onClick={() => window.location.reload()}>Try again</button></div>
          ) : posts.length === 0 ? (
            <div className="feed-state"><strong>It’s quiet in here… for now.</strong>Start things off with a moment worth sharing.<br /><button className="button-primary" onClick={() => navigate("/addpost")}>Create the first post</button></div>
          ) : (
            <div className="feed-list">
              {posts.map((post, index) => {
                const username = post.username || "Community member";
                return (
                  <article className="post-card" key={post._id || `${username}-${index}`}>
                    <div className="post-header">
                      <div className="post-avatar">{username.charAt(0).toUpperCase()}</div>
                      <div className="post-author"><strong>{username}</strong><span>Sharing a little good</span></div>
                      <span className="post-kind">Community post</span>
                    </div>
                    {post.image && <div className="post-image"><img src={post.image} alt={post.caption ? `Photo shared by ${username}: ${post.caption}` : `Photo shared by ${username}`} loading="lazy" /></div>}
                    {post.caption && <div className="post-body"><p>{post.caption}</p></div>}
                  </article>
                );
              })}
            </div>
          )}
        </main>

        <aside className="feed-sidebar" aria-label="Community shortcuts">
          <section className="sidebar-card sidebar-note"><div className="feed-eyebrow">A friendly reminder</div><h3>Being yourself is your biggest social strength.</h3><p>Share what feels like you. The right people will get it.</p></section>
          <section className="sidebar-card"><h3>Make a connection</h3><p>Say hello and see who’s around for a good conversation.</p><button className="button-primary" onClick={() => navigate("/message")}>Visit public chat <span aria-hidden="true">↗</span></button></section>
          <section className="sidebar-card"><h3>Your corner, your pace</h3><p>Post a small win, a new idea, or anything you’d like to put into the world.</p></section>
        </aside>
      </div>
      <button className="mobile-compose" aria-label="Create a post" onClick={() => navigate("/addpost")}>＋</button>
    </div>
  );
};

export default Feed;
