import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Nav from "./Nav";
import PostCard from "./PostCard";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";

const Profile = () => {
  const { username: routeUsername } = useParams();
  const [searchParams] = useSearchParams();
  const highlightedPostId = searchParams.get("post");
  const navigate = useNavigate();
  const { user, setUser, loading: authLoading } = useAuth();

  const loggedInUsername = user?.user?.username;
  const targetUsername = routeUsername || loggedInUsername;

  const [profile, setProfile] = useState(null);
  const [posts, setPosts] = useState([]);
  const [bondStatus, setBondStatus] = useState("none");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState("");
  const [savingBio, setSavingBio] = useState(false);
  const [bioError, setBioError] = useState("");
  const [bondBusy, setBondBusy] = useState(false);

  const loadProfile = useCallback(async () => {
    if (!targetUsername) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(
        `${API_BASE_URL}/api/users/profile/${encodeURIComponent(targetUsername)}`,
        { headers: token ? { "auth-token": token } : {} },
      );
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not load this profile"));
      }
      setProfile(data.user);
      setPosts(Array.isArray(data.posts) ? data.posts : []);
      setBondStatus(data.bondStatus || "none");
      setBioDraft(data.user?.bio || "");
    } catch (fetchError) {
      setError(fetchError.message || "Could not load this profile.");
    } finally {
      setLoading(false);
    }
  }, [targetUsername]);

  useEffect(() => {
    if (!authLoading) {
      loadProfile();
    }
  }, [authLoading, loadProfile]);

  useEffect(() => {
    if (!loading && highlightedPostId) {
      document.getElementById(`post-${highlightedPostId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [loading, highlightedPostId]);

  const isOwnProfile = Boolean(
    loggedInUsername && profile?.username && loggedInUsername === profile.username,
  );

  const handleSaveBio = async (event) => {
    event.preventDefault();
    const token = localStorage.getItem("token");
    if (!token || savingBio) return;

    setSavingBio(true);
    setBioError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/users/profile/bio`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "auth-token": token,
        },
        body: JSON.stringify({ bio: bioDraft }),
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not save your bio"));
      }
      setProfile((prev) => (prev ? { ...prev, bio: data.user?.bio ?? bioDraft.trim() } : prev));
      if (data?.user) {
        setUser({ success: true, user: data.user });
      }
      setEditingBio(false);
    } catch (saveError) {
      setBioError(saveError.message || "Could not save your bio.");
    } finally {
      setSavingBio(false);
    }
  };

  const handleBondAction = async (action) => {
    const token = localStorage.getItem("token");
    if (!token || !profile?._id || bondBusy) return;

    setBondBusy(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/users/bonds/${action}/${profile._id}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "auth-token": token,
        },
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not update bond"));
      }
      await loadProfile();
    } catch (actionError) {
      setError(actionError.message || "Could not update bond.");
    } finally {
      setBondBusy(false);
    }
  };

  const handlePostUpdated = (updatedPost) => {
    setPosts((current) =>
      current.map((item) => (item._id === updatedPost._id ? updatedPost : item)),
    );
  };

  const joinedLabel = profile?.createdAt
    ? new Date(profile.createdAt).toLocaleDateString(undefined, { month: "short", year: "numeric" })
    : "";

  return (
    <div className="app-shell">
      <Nav />
      <main className="profile-shell">
        {!authLoading && !targetUsername ? (
          <div className="feed-state">
            <strong>Sign in to view your profile</strong>
            <p>Log in to see your posts, edit your bio, and view your bonds.</p>
            <Link className="button-primary" to="/login">Log in</Link>
          </div>
        ) : loading ? (
          <div className="feed-state">
            <strong>Loading profile…</strong>
            <p>Gathering posts and details.</p>
          </div>
        ) : error && !profile ? (
          <div className="feed-state">
            <strong>Profile unavailable</strong>
            <p>{error}</p>
            <Link className="button-primary" to="/feed">Back to feed</Link>
          </div>
        ) : (
          <>
            <section className="profile-hero-card">
              <div className="profile-hero-top">
                <div className={`profile-hero-avatar${isOwnProfile ? " own" : ""}`}>
                  {profile.username.charAt(0).toUpperCase()}
                </div>

                <div className="profile-hero-info">
                  <div className="profile-title-row">
                    <h1>{profile.username}</h1>
                    {joinedLabel && <span className="profile-joined">Joined {joinedLabel}</span>}
                  </div>

                  {!editingBio ? (
                    <p className={`profile-bio${!profile.bio ? " empty" : ""}`}>
                      {profile.bio || (isOwnProfile ? "Add a short bio so people can get to know you." : "No bio added yet.")}
                    </p>
                  ) : (
                    <form className="profile-bio-form" onSubmit={handleSaveBio}>
                      <textarea
                        rows={3}
                        maxLength={300}
                        placeholder="Tell the community a little about yourself…"
                        value={bioDraft}
                        onChange={(event) => setBioDraft(event.target.value)}
                        aria-label="Edit your bio"
                      />
                      <div className="profile-bio-footer">
                        <span>{bioDraft.length}/300</span>
                        <div className="profile-bio-actions">
                          <button
                            type="button"
                            className="bond-btn ghost"
                            onClick={() => {
                              setEditingBio(false);
                              setBioDraft(profile.bio || "");
                              setBioError("");
                            }}
                          >
                            Cancel
                          </button>
                          <button type="submit" className="bond-btn primary" disabled={savingBio}>
                            {savingBio ? "Saving…" : "Save bio"}
                          </button>
                        </div>
                      </div>
                      {bioError && <div className="post-action-error" role="alert">{bioError}</div>}
                    </form>
                  )}
                </div>

                <div className="profile-hero-actions">
                  {isOwnProfile ? (
                    !editingBio && (
                      <button
                        type="button"
                        className="bond-btn ghost"
                        onClick={() => {
                          setBioDraft(profile.bio || "");
                          setEditingBio(true);
                        }}
                      >
                        Edit bio
                      </button>
                    )
                  ) : loggedInUsername ? (
                    <>
                      {bondStatus === "none" && (
                        <button
                          type="button"
                          className="bond-btn primary"
                          onClick={() => handleBondAction("request")}
                          disabled={bondBusy}
                        >
                          {bondBusy ? "Sending…" : "Create bond"}
                        </button>
                      )}
                      {bondStatus === "sent" && (
                        <button
                          type="button"
                          className="bond-btn ghost"
                          onClick={() => handleBondAction("cancel")}
                          disabled={bondBusy}
                        >
                          Request sent · Cancel
                        </button>
                      )}
                      {bondStatus === "incoming" && (
                        <button
                          type="button"
                          className="bond-btn primary"
                          onClick={() => handleBondAction("accept")}
                          disabled={bondBusy}
                        >
                          Accept bond
                        </button>
                      )}
                      {bondStatus === "bonded" && (
                        <button
                          type="button"
                          className="bond-btn ghost"
                          onClick={() => handleBondAction("remove")}
                          disabled={bondBusy}
                        >
                          Bonded ✓
                        </button>
                      )}
                    </>
                  ) : null}
                </div>
              </div>

              <div className="profile-stats-row">
                <div className="profile-stat">
                  <strong>{profile.bondsCount}</strong>
                  <span>{profile.bondsCount === 1 ? "Bond" : "Bonds"}</span>
                </div>
                <div className="profile-stat">
                  <strong>{posts.length}</strong>
                  <span>{posts.length === 1 ? "Post" : "Posts"}</span>
                </div>
              </div>

              {Array.isArray(profile.bonds) && profile.bonds.length > 0 && (
                <div className="profile-bonds-list">
                  <span className="profile-bonds-label">Bonded with</span>
                  <div className="profile-bonds-chips">
                    {profile.bonds.map((friend) => (
                      <Link
                        key={friend._id}
                        to={`/profile/${encodeURIComponent(friend.username)}`}
                        className="profile-bond-chip"
                      >
                        <span className="profile-bond-dot">{friend.username.charAt(0).toUpperCase()}</span>
                        <span>{friend.username}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {error && <div className="errorbox" role="alert">{error}</div>}

            <section className="profile-posts-section">
              <div className="profile-posts-head">
                <h2>Posts</h2>
                {isOwnProfile && (
                  <button type="button" className="button-primary" onClick={() => navigate("/addpost")}>
                    <span aria-hidden="true">＋</span> Share a moment
                  </button>
                )}
              </div>

              {posts.length === 0 ? (
                <div className="feed-state">
                  <strong>No posts yet</strong>
                  <p>
                    {isOwnProfile
                      ? "Share your first photo or small win with the community."
                      : `${profile.username} hasn’t shared any posts yet.`}
                  </p>
                  {isOwnProfile && (
                    <button type="button" className="button-primary" onClick={() => navigate("/addpost")}>
                      Share a moment
                    </button>
                  )}
                </div>
              ) : (
                <div className="feed-list">
                  {posts.map((post, index) => (
                    <div
                      key={post._id || `${post.username}-${index}`}
                      id={post._id ? `post-${post._id}` : undefined}
                      className={highlightedPostId && post._id === highlightedPostId ? "post-highlight" : undefined}
                    >
                      <PostCard
                        post={post}
                        onPostUpdated={handlePostUpdated}
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
};

export default Profile;
