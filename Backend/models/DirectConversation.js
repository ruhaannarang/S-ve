const mongoose = require("mongoose");

const directConversationSchema = new mongoose.Schema(
  {
    pairKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    participants: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }],
      validate: [(arr) => Array.isArray(arr) && arr.length === 2, "Conversation requires exactly 2 participants"],
    },
    keyEpoch: {
      type: Number,
      default: 1,
      min: 1,
    },
    bondScore: {
      type: Number,
      default: 0,
      min: 0,
    },
    messageCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastScoreDay: {
      type: String,
      default: null,
    },
    lastMessageAt: {
      type: Date,
      default: null,
    },
    lastMessageSender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("DirectConversation", directConversationSchema);
