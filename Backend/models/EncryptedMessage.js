const mongoose = require("mongoose");

const encryptedMessageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DirectConversation",
      required: true,
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    clientMessageId: {
      type: String,
      required: true,
    },
    version: {
      type: Number,
      default: 1,
    },
    sessionId: {
      type: String,
      required: true,
    },
    keyEpoch: {
      type: Number,
      required: true,
      min: 1,
    },
    ratchetPublicKey: {
      type: String,
      required: true,
    },
    messageNumber: {
      type: Number,
      required: true,
      min: 0,
    },
    previousChainLength: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    x3dhHeader: {
      senderIdentityDhKey: { type: String },
      senderIdentitySigningKey: { type: String },
      senderEphemeralKey: { type: String },
      recipientSignedPreKeyId: { type: Number },
      recipientOneTimePreKeyId: { type: Number, default: null },
    },
    ciphertext: {
      type: String,
      required: true,
    },
    iv: {
      type: String,
      required: true,
    },
    senderKeyFingerprint: {
      type: String,
      required: true,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

encryptedMessageSchema.index({ conversation: 1, clientMessageId: 1 }, { unique: true });
encryptedMessageSchema.index({ conversation: 1, createdAt: 1 });

module.exports = mongoose.model("EncryptedMessage", encryptedMessageSchema);
