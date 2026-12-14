const mongoose = require("mongoose");

const oneTimePreKeySchema = new mongoose.Schema(
  {
    keyId: { type: Number, required: true },
    publicKey: { type: String, required: true },
  },
  { _id: false },
);

const userKeyBundleSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },
    identityDhKey: {
      type: String,
      required: true,
    },
    identitySigningKey: {
      type: String,
      required: true,
    },
    keyFingerprint: {
      type: String,
      required: true,
    },
    signedPreKey: {
      keyId: { type: Number, required: true },
      publicKey: { type: String, required: true },
      signature: { type: String, required: true },
      createdAt: { type: Date, default: Date.now },
    },
    oneTimePreKeys: {
      type: [oneTimePreKeySchema],
      default: [],
    },
    keyVersion: {
      type: Number,
      default: 1,
    },
    encryptedBackup: {
      version: { type: Number },
      encryptedBlob: { type: String },
      salt: { type: String },
      iv: { type: String },
      iterations: { type: Number },
      updatedAt: { type: Date },
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("UserKeyBundle", userKeyBundleSchema);
