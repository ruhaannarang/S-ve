const express = require("express");
const mongoose = require("mongoose");
const Posts = require("../models/Posts");
const User = require("../models/user");
const Notification = require("../models/Notification");
const fetchuser = require("../middleware/fetchuser");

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

    return res.json(post);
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

    return res.json(post);
  } catch (error) {
    console.error("Comment error:", error);
    return res.status(500).json({ error: "Could not post comment" });
  }
});

module.exports = router;
