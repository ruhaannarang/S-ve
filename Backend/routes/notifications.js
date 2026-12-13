const express = require("express");
const mongoose = require("mongoose");
const Notification = require("../models/Notification");
const User = require("../models/user");
const fetchuser = require("../middleware/fetchuser");

const router = express.Router();

// Get latest notifications + unread count for the logged-in user
router.get("/", fetchuser, async (req, res) => {
  try {
    const [rawNotifications, unreadCount] = await Promise.all([
      Notification.find({ recipient: req.user.id })
        .sort({ updatedAt: -1 })
        .limit(40)
        .lean(),
      Notification.countDocuments({ recipient: req.user.id, read: false }),
    ]);

    const actorIds = Array.from(
      new Set(rawNotifications.map((item) => item.actor?.toString()).filter(Boolean)),
    );
    const actors = actorIds.length
      ? await User.find({ _id: { $in: actorIds } }).select("profilePic").lean()
      : [];
    const picByActor = new Map(actors.map((a) => [a._id.toString(), a.profilePic || ""]));

    const notifications = rawNotifications.map((item) => ({
      ...item,
      actorProfilePic: picByActor.get(item.actor?.toString()) || "",
    }));

    return res.json({ notifications, unreadCount });
  } catch (error) {
    console.error("Fetch notifications error:", error);
    return res.status(500).json({ error: "Could not load notifications" });
  }
});

// Mark all notifications as read
router.post("/read-all", fetchuser, async (req, res) => {
  try {
    await Notification.updateMany(
      { recipient: req.user.id, read: false },
      { $set: { read: true } },
    );
    return res.json({ success: true });
  } catch (error) {
    console.error("Mark all notifications read error:", error);
    return res.status(500).json({ error: "Could not mark notifications as read" });
  }
});

// Mark a single notification as read
router.post("/:id/read", fetchuser, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid notification ID" });
    }

    const updated = await Notification.findOneAndUpdate(
      { _id: id, recipient: req.user.id },
      { $set: { read: true } },
      { new: true },
    );

    if (!updated) {
      return res.status(404).json({ error: "Notification not found" });
    }

    return res.json({ success: true, notification: updated });
  } catch (error) {
    console.error("Mark notification read error:", error);
    return res.status(500).json({ error: "Could not update notification" });
  }
});

module.exports = router;
