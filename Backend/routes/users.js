const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/user");
const Posts = require("../models/Posts");
const Notification = require("../models/Notification");
const fetchuser = require("../middleware/fetchuser");
const enrichPostsWithProfilePics = require("../utils/enrichPosts");
const { getBondScoresForUser } = require("../services/directChatService");

const router = express.Router();

const getBondStatus = (viewer, targetId) => {
  if (!viewer) return "none";
  const targetStr = targetId.toString();
  if (viewer._id.toString() === targetStr) return "self";
  if ((viewer.bonds || []).some((id) => id.toString() === targetStr)) return "bonded";
  if ((viewer.bondRequests || []).some((id) => id.toString() === targetStr)) return "incoming";
  if ((viewer.sentBondRequests || []).some((id) => id.toString() === targetStr)) return "sent";
  return "none";
};

const toPublicSummary = (user, viewer = null, pairScore = null) => ({
  _id: user._id,
  username: user.username,
  bio: user.bio || "",
  profilePic: user.profilePic || "",
  bondsCount: Array.isArray(user.bonds) ? user.bonds.length : 0,
  bondStatus: viewer ? getBondStatus(viewer, user._id) : undefined,
  bondScore: pairScore ? pairScore.bondScore : undefined,
  messageCount: pairScore ? pairScore.messageCount : undefined,
});

// List all community users, incoming bond requests, and accepted bonds
router.get("/", fetchuser, async (req, res) => {
  try {
    const [currentUser, allUsers] = await Promise.all([
      User.findById(req.user.id).select("-password"),
      User.find({}).select("username bio profilePic bonds createdAt").sort({ createdAt: -1 }),
    ]);

    if (!currentUser) {
      return res.status(404).json({ error: "User not found" });
    }

    const bondIds = (currentUser.bonds || []).map((id) => id.toString());
    const bondScores = await getBondScoresForUser(req.user.id, bondIds);

    const userMap = new Map(allUsers.map((u) => [u._id.toString(), u]));
    const users = allUsers
      .filter((u) => u._id.toString() !== req.user.id)
      .map((u) => toPublicSummary(u, currentUser, bondScores.get(u._id.toString())));

    const incomingRequests = (currentUser.bondRequests || [])
      .map((id) => userMap.get(id.toString()))
      .filter(Boolean)
      .map((u) => toPublicSummary(u, currentUser));

    const bonds = (currentUser.bonds || [])
      .map((id) => userMap.get(id.toString()))
      .filter(Boolean)
      .map((u) => toPublicSummary(u, currentUser, bondScores.get(u._id.toString())));

    return res.json({ users, incomingRequests, bonds });
  } catch (error) {
    console.error("Fetch users/bonds error:", error);
    return res.status(500).json({ error: "Could not load community users" });
  }
});

// Send a bond request (remains pending until the recipient accepts)
router.post("/bonds/request/:targetUserId", fetchuser, async (req, res) => {
  try {
    const { targetUserId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }
    if (targetUserId === req.user.id) {
      return res.status(400).json({ error: "You cannot bond with yourself" });
    }

    const [currentUser, targetUser] = await Promise.all([
      User.findById(req.user.id),
      User.findById(targetUserId),
    ]);

    if (!currentUser || !targetUser) {
      return res.status(404).json({ error: "User not found" });
    }

    const status = getBondStatus(currentUser, targetUser._id);
    if (status === "bonded") {
      return res.status(400).json({ error: "You are already bonded with this user" });
    }
    if (status === "incoming") {
      return res.status(400).json({ error: "This user already sent you a bond request — accept it to connect" });
    }
    if (status === "sent") {
      return res.json({ success: true, bondStatus: "sent" });
    }

    await Promise.all([
      User.updateOne({ _id: targetUserId }, { $addToSet: { bondRequests: req.user.id } }),
      User.updateOne({ _id: req.user.id }, { $addToSet: { sentBondRequests: targetUserId } }),
    ]);

    try {
      await Notification.findOneAndUpdate(
        {
          recipient: targetUserId,
          actor: req.user.id,
          type: "bond_request",
        },
        {
          actorUsername: currentUser.username,
          read: false,
        },
        { upsert: true, new: true },
      );
    } catch (notifyError) {
      console.error("Bond request notification error:", notifyError);
    }

    return res.json({ success: true, bondStatus: "sent" });
  } catch (error) {
    console.error("Bond request error:", error);
    return res.status(500).json({ error: "Could not send bond request" });
  }
});

// Accept an incoming bond request (only valid when the requester actually requested)
router.post("/bonds/accept/:requesterId", fetchuser, async (req, res) => {
  try {
    const { requesterId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(requesterId)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }

    const [currentUser, requester] = await Promise.all([
      User.findById(req.user.id),
      User.findById(requesterId),
    ]);

    if (!currentUser || !requester) {
      return res.status(404).json({ error: "User not found" });
    }

    const hasPendingRequest = (currentUser.bondRequests || []).some(
      (id) => id.toString() === requesterId,
    );
    if (!hasPendingRequest) {
      return res.status(400).json({ error: "No pending bond request from this user" });
    }

    await Promise.all([
      User.updateOne(
        { _id: req.user.id },
        {
          $pull: { bondRequests: requesterId, sentBondRequests: requesterId },
          $addToSet: { bonds: requesterId },
        },
      ),
      User.updateOne(
        { _id: requesterId },
        {
          $pull: { sentBondRequests: req.user.id, bondRequests: req.user.id },
          $addToSet: { bonds: req.user.id },
        },
      ),
    ]);

    try {
      await Promise.all([
        Notification.updateMany(
          { recipient: req.user.id, actor: requesterId, type: "bond_request" },
          { $set: { read: true } },
        ),
        Notification.create({
          recipient: requesterId,
          actor: req.user.id,
          actorUsername: currentUser.username,
          type: "bond_accepted",
        }),
      ]);
    } catch (notifyError) {
      console.error("Bond accept notification error:", notifyError);
    }

    return res.json({ success: true, bondStatus: "bonded" });
  } catch (error) {
    console.error("Accept bond error:", error);
    return res.status(500).json({ error: "Could not accept bond request" });
  }
});

// Decline an incoming bond request
router.post("/bonds/decline/:requesterId", fetchuser, async (req, res) => {
  try {
    const { requesterId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(requesterId)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }

    await Promise.all([
      User.updateOne({ _id: req.user.id }, { $pull: { bondRequests: requesterId } }),
      User.updateOne({ _id: requesterId }, { $pull: { sentBondRequests: req.user.id } }),
    ]);

    try {
      await Notification.updateMany(
        { recipient: req.user.id, actor: requesterId, type: "bond_request" },
        { $set: { read: true } },
      );
    } catch (notifyError) {
      console.error("Decline notification error:", notifyError);
    }

    return res.json({ success: true, bondStatus: "none" });
  } catch (error) {
    console.error("Decline bond error:", error);
    return res.status(500).json({ error: "Could not decline bond request" });
  }
});

// Cancel an outgoing bond request
router.post("/bonds/cancel/:targetUserId", fetchuser, async (req, res) => {
  try {
    const { targetUserId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }

    await Promise.all([
      User.updateOne({ _id: req.user.id }, { $pull: { sentBondRequests: targetUserId } }),
      User.updateOne({ _id: targetUserId }, { $pull: { bondRequests: req.user.id } }),
    ]);

    try {
      await Notification.deleteOne({
        recipient: targetUserId,
        actor: req.user.id,
        type: "bond_request",
      });
    } catch (notifyError) {
      console.error("Cancel bond notification error:", notifyError);
    }

    return res.json({ success: true, bondStatus: "none" });
  } catch (error) {
    console.error("Cancel bond error:", error);
    return res.status(500).json({ error: "Could not cancel bond request" });
  }
});

// Remove an existing accepted bond
router.post("/bonds/remove/:otherUserId", fetchuser, async (req, res) => {
  try {
    const { otherUserId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(otherUserId)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }

    await Promise.all([
      User.updateOne({ _id: req.user.id }, { $pull: { bonds: otherUserId } }),
      User.updateOne({ _id: otherUserId }, { $pull: { bonds: req.user.id } }),
    ]);

    return res.json({ success: true, bondStatus: "none" });
  } catch (error) {
    console.error("Remove bond error:", error);
    return res.status(500).json({ error: "Could not remove bond" });
  }
});

// Get a user's public profile (bio, bonds count, bonded users, and all their posts)
router.get("/profile/:username", async (req, res) => {
  try {
    const { username } = req.params;
    const viewerId = fetchuser.getOptionalUserId(req);

    const [profileUser, rawPosts, viewer] = await Promise.all([
      User.findOne({ username })
        .select("username bio profilePic bonds createdAt")
        .populate("bonds", "username bio profilePic"),
      Posts.find({ username }).sort({ createdAt: -1 }),
      viewerId ? User.findById(viewerId).select("bonds bondRequests sentBondRequests") : null,
    ]);

    if (!profileUser) {
      return res.status(404).json({ error: "User not found" });
    }

    const posts = await enrichPostsWithProfilePics(rawPosts);

    const bondsList = Array.isArray(profileUser.bonds)
      ? profileUser.bonds.map((b) => ({
          _id: b._id,
          username: b.username,
          bio: b.bio || "",
          profilePic: b.profilePic || "",
        }))
      : [];

    const bondStatus = getBondStatus(viewer, profileUser._id);
    let pairBondScore = null;
    if (viewerId && bondStatus === "bonded") {
      const scoreMap = await getBondScoresForUser(viewerId, [profileUser._id.toString()]);
      pairBondScore = scoreMap.get(profileUser._id.toString()) || { bondScore: 0, messageCount: 0 };
    }

    return res.json({
      user: {
        _id: profileUser._id,
        username: profileUser.username,
        bio: profileUser.bio || "",
        profilePic: profileUser.profilePic || "",
        createdAt: profileUser.createdAt,
        bondsCount: bondsList.length,
        bonds: bondsList,
      },
      posts,
      bondStatus,
      bondScore: pairBondScore ? pairBondScore.bondScore : undefined,
      messageCount: pairBondScore ? pairBondScore.messageCount : undefined,
    });
  } catch (error) {
    console.error("Fetch profile error:", error);
    return res.status(500).json({ error: "Could not load profile" });
  }
});

// Update the signed-in user's bio
router.put("/profile/bio", fetchuser, async (req, res) => {
  try {
    const bio = typeof req.body.bio === "string" ? req.body.bio.trim() : "";
    if (bio.length > 300) {
      return res.status(400).json({ error: "Bio must be 300 characters or fewer" });
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user.id,
      { bio },
      { new: true },
    ).select("-password");

    if (!updatedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    return res.json({ success: true, user: updatedUser });
  } catch (error) {
    console.error("Update bio error:", error);
    return res.status(500).json({ error: "Could not update bio" });
  }
});

// Update or remove the signed-in user's profile picture
router.put("/profile/picture", fetchuser, async (req, res) => {
  try {
    const profilePic = typeof req.body.profilePic === "string" ? req.body.profilePic.trim() : "";
    if (profilePic && !/^https?:\/\/.+/.test(profilePic)) {
      return res.status(400).json({ error: "Invalid profile picture URL" });
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user.id,
      { profilePic },
      { new: true },
    ).select("-password");

    if (!updatedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    return res.json({ success: true, user: updatedUser });
  } catch (error) {
    console.error("Update profile picture error:", error);
    return res.status(500).json({ error: "Could not update profile picture" });
  }
});

module.exports = router;
