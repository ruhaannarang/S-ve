const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    actorUsername: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: ["reaction", "comment", "bond_request", "bond_accepted"],
      required: true,
    },
    reactionType: {
      type: String,
      enum: ["heart", "laugh", "amazed", "shocked", "care", "celebrate"],
    },
    postId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Posts",
    },
    postCaption: {
      type: String,
      default: "",
    },
    commentText: {
      type: String,
      default: "",
    },
    read: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Notification", notificationSchema);
