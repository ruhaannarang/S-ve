import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Nav from "./Nav";
import PostCard from "./PostCard";
import Avatar from "./Avatar";
import BondScoreBadge from "./BondScoreBadge";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import { uploadImageToCloudinary } from "../utils/cloudinary";
import { triggerBondCelebration } from "../utils/celebration";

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
  const [pairBondScore, setPairBondScore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState("");
  const [savingBio, setSavingBio] = useState(false);
  const [bioError, setBioError] = useState("");
  const [uploadingPic, setUploadingPic] = useState(false);
  const [picError, setPicError] = useState("");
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
      setPairBondScore(typeof data.bondScore === "number" ? data.bondScore : null);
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

  const updateProfilePicUrl = async (nextUrl) => {
    const token = localStorage.getItem("token");
    if (!token) return;

    const response = await fetch(`${API_BASE_URL}/api/users/profile/picture`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "auth-token": token,
      },
      body: JSON.stringify({ profilePic: nextUrl }),
    });
    const data = await parseJsonSafe(response);
    if (!response.ok || data?.__nonJson) {
      throw new Error(getFriendlyApiError(response, data, "Could not update profile picture"));
    }

    const updatedPic = data.user?.profilePic ?? nextUrl;
    setProfile((prev) => (prev ? { ...prev, profilePic: updatedPic } : prev));
    if (data?.user) {
      setUser({ success: true, user: data.user });
    }
    setPosts((current) =>
      current.map((item) => ({
        ...item,
        authorProfilePic: item.username === loggedInUsername ? updatedPic : item.authorProfilePic,
        comments: Array.isArray(item.comments)
          ? item.comments.map((c) =>
              c.username === loggedInUsername ? { ...c, profilePic: updatedPic } : c,
            )
          : item.comments,
      })),
    );
  };

  const handleProfilePicChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || uploadingPic) return;

    setUploadingPic(true);
    setPicError("");
    try {
      const secureUrl = await uploadImageToCloudinary(file);
      await updateProfilePicUrl(secureUrl);
    } catch (uploadError) {
      setPicError(uploadError.message || "Could not upload profile photo.");
    } finally {
      setUploadingPic(false);
    }
  };

  const handleRemoveProfilePic = async () => {
    if (uploadingPic) return;
    setUploadingPic(true);
    setPicError("");
    try {
      await updateProfilePicUrl("");
    } catch (removeError) {
      setPicError(removeError.message || "Could not remove profile photo.");
    } finally {
      setUploadingPic(false);
    }
  };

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
      if (action === "accept") {
        triggerBondCelebration(`Bonded with ${profile.username}!`, "You’re now connected on S+ve.");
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

  const handlePostDeleted = (deletedPostId) => {
    setPosts((current) => current.filter((item) => item._id !== deletedPostId));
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
                <div className="profile-avatar-col">
                  <div className={`profile-hero-avatar${isOwnProfile ? " own" : ""}`}>
                    <Avatar src={profile.profilePic} name={profile.username} />
                  </div>
                  {isOwnProfile && (
                    <div className="profile-pic-actions">
                      <label className="profile-pic-btn" htmlFor="profile-pic-input">
                        {uploadingPic ? "Uploading…" : profile.profilePic ? "Change photo" : "Add photo"}
                        <input
                          id="profile-pic-input"
                          type="file"
                          accept="image/*"
                          disabled={uploadingPic}
                          onChange={handleProfilePicChange}
                        />
                      </label>
                      {profile.profilePic && !uploadingPic && (
                        <button
                          type="button"
                          className="profile-pic-remove"
                          onClick={handleRemoveProfilePic}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )}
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
                  {picError && <div className="post-action-error" role="alert" style={{ margin: "10px 0 0" }}>{picError}</div>}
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
                        <>
                          <Link to={`/messages/${profile._id}`} className="bond-btn primary bond-msg-link">
                            Message
                          </Link>
                          <button
                            type="button"
                            className="bond-btn ghost"
                            onClick={() => handleBondAction("remove")}
                            disabled={bondBusy}
                          >
                            Bonded ✓
                          </button>
                        </>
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
                {bondStatus === "bonded" && pairBondScore !== null && (
                  <div className="profile-stat">
                    <BondScoreBadge score={pairBondScore} showLabel showTier size={18} />
                  </div>
                )}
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
                        <span className="profile-bond-dot">
                          <Avatar src={friend.profilePic} name={friend.username} />
                        </span>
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
                        onPostDeleted={handlePostDeleted}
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
