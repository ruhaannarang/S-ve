const express = require("express");
const mongoose = require("mongoose");
const Posts = require("../models/Posts");
const User = require("../models/user");
const Notification = require("../models/Notification");
const fetchuser = require("../middleware/fetchuser");
const enrichPostsWithProfilePics = require("../utils/enrichPosts");

const router = express.Router();
const VALID_REACTIONS = new Set(["heart", "laugh", "amazed", "shocked", "care", "celebrate"]);

router.post("/:postId/react", fetchuser, async (req, res) => {
  try {
    const { postId } = req.params;
    const { type } = req.body;

    if (!mongoose.Types.ObjectId.isValid(postId)) {
      return res.status(400).json({ error: "Invalid post ID" });
    }
    if (!VALID_REACTIONS.has(type)) {
      return res.status(400).json({ error: "Invalid reaction type" });
    }

    const [post, user] = await Promise.all([
      Posts.findById(postId),
      User.findById(req.user.id).select("username"),
    ]);

    if (!post) {
      return res.status(404).json({ error: "Post not found" });
    }
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    let removed = false;
    const existingIndex = post.likes.findIndex((like) => like.userId === req.user.id);
    if (existingIndex !== -1) {
      if (post.likes[existingIndex].type === type) {
        post.likes.splice(existingIndex, 1);
        removed = true;
      } else {
        post.likes[existingIndex].type = type;
        post.likes[existingIndex].username = user.username;
      }
    } else {
      post.likes.push({
        userId: req.user.id,
        username: user.username,
        type,
      });
    }

    await post.save();

    try {
      const postAuthor = await User.findOne({ username: post.username }).select("_id");
      if (postAuthor && postAuthor._id.toString() !== req.user.id) {
        if (removed) {
          await Notification.deleteOne({
            recipient: postAuthor._id,
            actor: req.user.id,
            postId: post._id,
            type: "reaction",
          });
        } else {
          await Notification.findOneAndUpdate(
            {
              recipient: postAuthor._id,
              actor: req.user.id,
              postId: post._id,
              type: "reaction",
            },
            {
              actorUsername: user.username,
              reactionType: type,
              postCaption: (post.caption || "").slice(0, 80),
              read: false,
            },
            { upsert: true, new: true },
          );
        }
      }
    } catch (notifyError) {
      console.error("Reaction notification error:", notifyError);
    }

    const enrichedPost = await enrichPostsWithProfilePics(post);
    return res.json(enrichedPost);
  } catch (error) {
    console.error("Reaction error:", error);
    return res.status(500).json({ error: "Could not update reaction" });
  }
});

router.post("/:postId/comment", fetchuser, async (req, res) => {
  try {
    const { postId } = req.params;
    const text = typeof req.body.text === "string" ? req.body.text.trim() : "";

    if (!mongoose.Types.ObjectId.isValid(postId)) {
      return res.status(400).json({ error: "Invalid post ID" });
    }
    if (!text) {
      return res.status(400).json({ error: "Comment cannot be empty" });
    }
    if (text.length > 500) {
      return res.status(400).json({ error: "Comment must be 500 characters or fewer" });
    }

    const [post, user] = await Promise.all([
      Posts.findById(postId),
      User.findById(req.user.id).select("username"),
    ]);

    if (!post) {
      return res.status(404).json({ error: "Post not found" });
    }
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    post.comments.push({
      userId: req.user.id,
      username: user.username,
      text,
    });

    await post.save();

    try {
      const postAuthor = await User.findOne({ username: post.username }).select("_id");
      if (postAuthor && postAuthor._id.toString() !== req.user.id) {
        await Notification.create({
          recipient: postAuthor._id,
          actor: req.user.id,
          actorUsername: user.username,
          type: "comment",
          postId: post._id,
          postCaption: (post.caption || "").slice(0, 80),
          commentText: text.slice(0, 140),
        });
      }
    } catch (notifyError) {
      console.error("Comment notification error:", notifyError);
    }

    const enrichedPost = await enrichPostsWithProfilePics(post);
    return res.json(enrichedPost);
  } catch (error) {
    console.error("Comment error:", error);
    return res.status(500).json({ error: "Could not post comment" });
  }
});

// Delete a comment (allowed for comment author or post owner)
router.delete("/:postId/comment/:commentId", fetchuser, async (req, res) => {
  try {
    const { postId, commentId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(postId) || !mongoose.Types.ObjectId.isValid(commentId)) {
      return res.status(400).json({ error: "Invalid post or comment ID" });
    }

    const [post, user] = await Promise.all([
      Posts.findById(postId),
      User.findById(req.user.id).select("username"),
    ]);

    if (!post) {
      return res.status(404).json({ error: "Post not found" });
    }
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const comment = post.comments.id(commentId);
    if (!comment) {
      return res.status(404).json({ error: "Comment not found" });
    }

    const isCommentAuthor = comment.userId === req.user.id || comment.username === user.username;
    const isPostOwner = post.username === user.username;
    if (!isCommentAuthor && !isPostOwner) {
      return res.status(403).json({ error: "You can only delete your own comments" });
    }

    const deletedSnippet = (comment.text || "").slice(0, 140);
    const commentActorId = comment.userId;
    comment.deleteOne();
    await post.save();

    try {
      await Notification.deleteOne({
        postId: post._id,
        actor: commentActorId,
        type: "comment",
        commentText: deletedSnippet,
      });
    } catch (notifyError) {
      console.error("Delete comment notification cleanup error:", notifyError);
    }

    const enrichedPost = await enrichPostsWithProfilePics(post);
    return res.json(enrichedPost);
  } catch (error) {
    console.error("Delete comment error:", error);
    return res.status(500).json({ error: "Could not delete comment" });
  }
});

// Delete a post (allowed only for the post owner)
router.delete("/:postId", fetchuser, async (req, res) => {
  try {
    const { postId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      return res.status(400).json({ error: "Invalid post ID" });
    }

    const [post, user] = await Promise.all([
      Posts.findById(postId),
      User.findById(req.user.id).select("username"),
    ]);

    if (!post) {
      return res.status(404).json({ error: "Post not found" });
    }
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    if (post.username !== user.username) {
      return res.status(403).json({ error: "You can only delete your own posts" });
    }

    await Promise.all([
      Posts.deleteOne({ _id: postId }),
      Notification.deleteMany({ postId }),
    ]);

    return res.json({ success: true, postId });
  } catch (error) {
    console.error("Delete post error:", error);
    return res.status(500).json({ error: "Could not delete post" });
  }
});

module.exports = router;
