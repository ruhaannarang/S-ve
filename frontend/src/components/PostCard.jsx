import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import { REACTIONS, REACTION_MAP } from "../utils/reactions";
import { formatTimeAgo } from "../utils/notifications";
import ReactionIcon from "./ReactionIcon";
import Avatar from "./Avatar";

const PostCard = ({ post, onPostUpdated, onPostDeleted }) => {
  const { user } = useAuth();
  const currentUserId = user?.user?._id;
  const currentUsername = user?.user?.username;
  const pickerRef = useRef(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [reacting, setReacting] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [deletingPost, setDeletingPost] = useState(false);
  const [confirmDeletePost, setConfirmDeletePost] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    if (!pickerOpen) return undefined;
    const handleOutside = (event) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [pickerOpen]);

  const username = post.username || "Community member";
  const isPostOwner = Boolean(currentUsername && currentUsername === username);
  const subtitle = post.createdAt ? formatTimeAgo(post.createdAt) : "Sharing a little good";
  const likes = Array.isArray(post.likes) ? post.likes : [];
  const comments = Array.isArray(post.comments) ? post.comments : [];

  const myReaction = currentUserId
    ? likes.find((like) => like && typeof like === "object" && like.userId === currentUserId)
    : null;
  const activeReactionMeta = myReaction ? REACTION_MAP[myReaction.type] : null;

  const countsByType = likes.reduce((acc, like) => {
    const type = typeof like === "string" ? "heart" : like?.type;
    if (REACTION_MAP[type]) {
      acc[type] = (acc[type] || 0) + 1;
    }
    return acc;
  }, {});

  const activeReactions = REACTIONS.filter((item) => countsByType[item.type] > 0);
  const totalReactions = Object.values(countsByType).reduce((sum, count) => sum + count, 0);

  const handleReact = async (type) => {
    const token = localStorage.getItem("token");
    if (!token || !currentUserId) {
      setActionError("Log in to react to posts.");
      setPickerOpen(false);
      return;
    }
    if (reacting) return;

    setReacting(true);
    setActionError("");
    setPickerOpen(false);

    try {
      const response = await fetch(`${API_BASE_URL}/posts/${post._id}/react`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "auth-token": token,
        },
        body: JSON.stringify({ type }),
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not save your reaction"));
      }
      if (!data?._id) {
        throw new Error("Unexpected response from server.");
      }
      onPostUpdated?.(data);
    } catch (reactError) {
      setActionError(reactError.message || "Could not save your reaction.");
    } finally {
      setReacting(false);
    }
  };

  const handleCommentSubmit = async (event) => {
    event.preventDefault();
    const text = commentText.trim();
    const token = localStorage.getItem("token");
    if (!token || !currentUserId) {
      setActionError("Log in to leave a comment.");
      return;
    }
    if (!text || commenting) return;

    setCommenting(true);
    setActionError("");

    try {
      const response = await fetch(`${API_BASE_URL}/posts/${post._id}/comment`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "auth-token": token,
        },
        body: JSON.stringify({ text }),
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not post your comment"));
      }
      if (!data?._id) {
        throw new Error("Unexpected response from server.");
      }
      setCommentText("");
      setCommentsOpen(true);
      onPostUpdated?.(data);
    } catch (commentError) {
      setActionError(commentError.message || "Could not post your comment.");
    } finally {
      setCommenting(false);
    }
  };

  const handleDeletePost = async () => {
    const token = localStorage.getItem("token");
    if (!token || deletingPost) return;

    setDeletingPost(true);
    setActionError("");

    try {
      const response = await fetch(`${API_BASE_URL}/posts/${post._id}`, {
        method: "DELETE",
        headers: { "auth-token": token },
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not delete post"));
      }
      onPostDeleted?.(post._id);
    } catch (deleteError) {
      setActionError(deleteError.message || "Could not delete post.");
      setConfirmDeletePost(false);
    } finally {
      setDeletingPost(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    const token = localStorage.getItem("token");
    if (!token || !commentId || deletingCommentId) return;

    setDeletingCommentId(commentId);
    setActionError("");

    try {
      const response = await fetch(`${API_BASE_URL}/posts/${post._id}/comment/${commentId}`, {
        method: "DELETE",
        headers: { "auth-token": token },
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not delete comment"));
      }
      if (!data?._id) {
        throw new Error("Unexpected response from server.");
      }
      onPostUpdated?.(data);
    } catch (deleteError) {
      setActionError(deleteError.message || "Could not delete comment.");
    } finally {
      setDeletingCommentId("");
    }
  };

  return (
    <article className="post-card">
      <div className="post-header">
        <Link to={`/profile/${encodeURIComponent(username)}`} className="post-avatar" aria-label={`View ${username}'s profile`}>
          <Avatar src={post.authorProfilePic} name={username} />
        </Link>
        <div className="post-author">
          <Link to={`/profile/${encodeURIComponent(username)}`} className="post-author-link">
            <strong>{username}</strong>
          </Link>
          <span>{subtitle}</span>
        </div>

        {isPostOwner && (
          <div className="post-header-actions">
            {!confirmDeletePost ? (
              <button
                type="button"
                className="post-delete-btn"
                onClick={() => setConfirmDeletePost(true)}
                aria-label="Delete post"
              >
                Delete
              </button>
            ) : (
              <div className="post-delete-confirm">
                <button
                  type="button"
                  className="post-delete-confirm-btn"
                  onClick={handleDeletePost}
                  disabled={deletingPost}
                >
                  {deletingPost ? "Deleting…" : "Confirm"}
                </button>
                <button
                  type="button"
                  className="post-delete-cancel-btn"
                  onClick={() => setConfirmDeletePost(false)}
                  disabled={deletingPost}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {post.image && (
        <div className="post-image">
          <img
            src={post.image}
            alt={post.caption ? `Photo shared by ${username}: ${post.caption}` : `Photo shared by ${username}`}
            loading="lazy"
          />
        </div>
      )}

      {post.caption && (
        <div className="post-body">
          <p>{post.caption}</p>
        </div>
      )}

      <div className="post-actions-bar">
        <div className="post-reactions-wrap" ref={pickerRef}>
          {pickerOpen && (
            <div className="reaction-picker" role="toolbar" aria-label="Choose a reaction">
              {REACTIONS.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  className={`reaction-option${myReaction?.type === item.type ? " selected" : ""}`}
                  onClick={() => handleReact(item.type)}
                  data-label={item.label}
                  title={item.label}
                  aria-label={item.label}
                >
                  <ReactionIcon type={item.type} size={23} />
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className={`post-action-btn${activeReactionMeta ? " reacted" : ""}`}
            onClick={() => setPickerOpen((open) => !open)}
            disabled={reacting}
            aria-expanded={pickerOpen}
          >
            <ReactionIcon type={activeReactionMeta ? activeReactionMeta.type : "react-outline"} size={17} />
            <span>{activeReactionMeta ? activeReactionMeta.label : "React"}</span>
            {totalReactions > 0 && <span className="post-action-count">{totalReactions}</span>}
          </button>

          {activeReactions.length > 0 && (
            <div className="reaction-summary" aria-label="Reactions summary">
              {activeReactions.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  className={`reaction-chip${myReaction?.type === item.type ? " mine" : ""}`}
                  onClick={() => handleReact(item.type)}
                  disabled={reacting}
                  title={`${item.label} (${countsByType[item.type]})`}
                >
                  <ReactionIcon type={item.type} size={15} />
                  <span>{countsByType[item.type]}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`post-action-btn${commentsOpen ? " reacted" : ""}`}
          onClick={() => setCommentsOpen((open) => !open)}
          aria-expanded={commentsOpen}
        >
          <ReactionIcon type="comment" size={16} />
          <span>{comments.length === 1 ? "1 comment" : `${comments.length} comments`}</span>
        </button>
      </div>

      {actionError && <div className="post-action-error" role="alert">{actionError}</div>}

      {commentsOpen && (
        <div className="post-comments">
          {comments.length === 0 ? (
            <p className="comments-empty">No comments yet — leave the first kind note.</p>
          ) : (
            <div className="comments-list">
              {comments.map((comment, index) => {
                const author = comment.username || "Member";
                const canDeleteComment = Boolean(
                  comment._id &&
                    currentUserId &&
                    (comment.userId === currentUserId ||
                      currentUsername === author ||
                      isPostOwner),
                );
                return (
                  <div className="comment-item" key={comment._id || `${author}-${index}`}>
                    <Link to={`/profile/${encodeURIComponent(author)}`} className="comment-avatar">
                      <Avatar src={comment.profilePic} name={author} />
                    </Link>
                    <div className="comment-bubble">
                      <div className="comment-meta">
                        <Link to={`/profile/${encodeURIComponent(author)}`}>
                          <strong>{author}</strong>
                        </Link>
                        <div className="comment-meta-right">
                          <span>{formatTimeAgo(comment.createdAt)}</span>
                          {canDeleteComment && (
                            <button
                              type="button"
                              className="comment-delete-btn"
                              onClick={() => handleDeleteComment(comment._id)}
                              disabled={deletingCommentId === comment._id}
                              aria-label="Delete comment"
                            >
                              {deletingCommentId === comment._id ? "…" : "Delete"}
                            </button>
                          )}
                        </div>
                      </div>
                      <p>{comment.text}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {currentUserId ? (
            <form className="comment-form" onSubmit={handleCommentSubmit}>
              <input
                type="text"
                placeholder="Write a kind comment…"
                maxLength={500}
                value={commentText}
                onChange={(event) => setCommentText(event.target.value)}
                aria-label="Write a comment"
              />
              <button type="submit" disabled={!commentText.trim() || commenting}>
                {commenting ? "…" : "Post"}
              </button>
            </form>
          ) : (
            <p className="comments-auth-hint">
              <Link to="/login">Log in</Link> to add a comment.
            </p>
          )}
        </div>
      )}
    </article>
  );
};

export default PostCard;
