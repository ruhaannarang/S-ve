const express = require("express");
const fetchuser = require("../middleware/fetchuser");
const User = require("../models/user");
const UserKeyBundle = require("../models/UserKeyBundle");
const {
  assertNoForbiddenKeys,
  computeIdentityFingerprint,
  isBase64ByteLength,
  verifyEd25519SignedPreKey,
  verifyMutualBond,
} = require("../utils/e2eeValidation");

const router = express.Router();
const MAX_STORED_OPKS = 100;

function validateOpkList(opks) {
  if (!Array.isArray(opks)) {
    return { ok: false, error: "oneTimePreKeys must be an array" };
  }
  if (opks.length > MAX_STORED_OPKS) {
    return { ok: false, error: `Maximum ${MAX_STORED_OPKS} one-time prekeys allowed per upload` };
  }

  const seen = new Set();
  const normalized = [];
  for (const item of opks) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Invalid one-time prekey entry" };
    }
    const { keyId, publicKey } = item;
    if (!Number.isInteger(keyId) || keyId < 0) {
      return { ok: false, error: "Invalid one-time prekey keyId" };
    }
    if (!isBase64ByteLength(publicKey, 32)) {
      return { ok: false, error: "One-time prekey must be a 32-byte base64 X25519 public key" };
    }
    if (!seen.has(keyId)) {
      seen.add(keyId);
      normalized.push({ keyId, publicKey: publicKey.trim() });
    }
  }
  return { ok: true, opks: normalized };
}

// Get the authenticated user's own public key bundle & backup status
router.get("/me", fetchuser, async (req, res) => {
  try {
    const bundle = await UserKeyBundle.findOne({ user: req.user.id });
    if (!bundle) {
      return res.json({ hasBundle: false, bundle: null, hasBackup: false });
    }

    return res.json({
      hasBundle: true,
      bundle: {
        identityDhKey: bundle.identityDhKey,
        identitySigningKey: bundle.identitySigningKey,
        keyFingerprint: bundle.keyFingerprint,
        signedPreKey: bundle.signedPreKey,
        remainingOneTimePreKeys: Array.isArray(bundle.oneTimePreKeys)
          ? bundle.oneTimePreKeys.length
          : 0,
        oneTimePreKeyIds: (bundle.oneTimePreKeys || []).map((k) => k.keyId),
        keyVersion: bundle.keyVersion || 1,
      },
      hasBackup: Boolean(bundle.encryptedBackup?.encryptedBlob),
      backupUpdatedAt: bundle.encryptedBackup?.updatedAt || null,
    });
  } catch (error) {
    console.error("Fetch own E2EE bundle error:", error.message);
    return res.status(500).json({ error: "Could not load your E2EE key bundle" });
  }
});

// Publish or rotate the authenticated user's public key bundle (never accepts private keys)
router.put("/bundle", fetchuser, async (req, res) => {
  try {
    const clean = assertNoForbiddenKeys(req.body);
    if (!clean.ok) {
      return res.status(400).json({ error: clean.error });
    }

    const { identityDhKey, identitySigningKey, signedPreKey, oneTimePreKeys, replaceOpks } =
      req.body || {};

    if (!isBase64ByteLength(identityDhKey, 32)) {
      return res.status(400).json({ error: "Invalid identityDhKey (expected 32-byte base64 X25519 public key)" });
    }
    if (!isBase64ByteLength(identitySigningKey, 32)) {
      return res.status(400).json({ error: "Invalid identitySigningKey (expected 32-byte base64 Ed25519 public key)" });
    }
    if (
      !signedPreKey ||
      typeof signedPreKey !== "object" ||
      !Number.isInteger(signedPreKey.keyId) ||
      signedPreKey.keyId < 0 ||
      !isBase64ByteLength(signedPreKey.publicKey, 32) ||
      !isBase64ByteLength(signedPreKey.signature, 64)
    ) {
      return res.status(400).json({ error: "Invalid signedPreKey payload" });
    }

    const validSignature = verifyEd25519SignedPreKey(
      identitySigningKey.trim(),
      signedPreKey.keyId,
      signedPreKey.publicKey.trim(),
      signedPreKey.signature.trim(),
    );
    if (!validSignature) {
      return res.status(400).json({ error: "Signed prekey Ed25519 signature verification failed" });
    }

    let validatedOpks = null;
    if (oneTimePreKeys !== undefined) {
      const opkCheck = validateOpkList(oneTimePreKeys);
      if (!opkCheck.ok) {
        return res.status(400).json({ error: opkCheck.error });
      }
      validatedOpks = opkCheck.opks;
    }

    const dhTrim = identityDhKey.trim();
    const signTrim = identitySigningKey.trim();
    const keyFingerprint = computeIdentityFingerprint(dhTrim, signTrim);
    const existing = await UserKeyBundle.findOne({ user: req.user.id });

    const identityChanged = Boolean(
      existing &&
        (existing.identityDhKey !== dhTrim || existing.identitySigningKey !== signTrim),
    );
    const nextVersion = existing ? (identityChanged ? (existing.keyVersion || 1) + 1 : existing.keyVersion || 1) : 1;

    let nextOpks = existing?.oneTimePreKeys || [];
    if (validatedOpks !== null) {
      if (identityChanged || replaceOpks === true || !existing) {
        nextOpks = validatedOpks;
      } else {
        const merged = new Map();
        for (const oldKey of existing.oneTimePreKeys || []) {
          merged.set(oldKey.keyId, { keyId: oldKey.keyId, publicKey: oldKey.publicKey });
        }
        for (const newKey of validatedOpks) {
          merged.set(newKey.keyId, newKey);
        }
        nextOpks = Array.from(merged.values()).slice(-MAX_STORED_OPKS);
      }
    }

    const updated = await UserKeyBundle.findOneAndUpdate(
      { user: req.user.id },
      {
        $set: {
          user: req.user.id,
          identityDhKey: dhTrim,
          identitySigningKey: signTrim,
          keyFingerprint,
          signedPreKey: {
            keyId: signedPreKey.keyId,
            publicKey: signedPreKey.publicKey.trim(),
            signature: signedPreKey.signature.trim(),
            createdAt: new Date(),
          },
          oneTimePreKeys: nextOpks,
          keyVersion: nextVersion,
        },
      },
      { upsert: true, new: true },
    );

    const directIo = req.app.get("directIo");
    if (directIo && (!existing || identityChanged)) {
      const owner = await User.findById(req.user.id).select("bonds");
      for (const bondId of owner?.bonds || []) {
        directIo.to(`user:${bondId.toString()}`).emit("e2ee:key-updated", {
          userId: req.user.id.toString(),
          keyFingerprint,
          keyVersion: nextVersion,
        });
      }
    }

    return res.json({
      success: true,
      keyFingerprint: updated.keyFingerprint,
      keyVersion: updated.keyVersion,
      remainingOneTimePreKeys: updated.oneTimePreKeys.length,
    });
  } catch (error) {
    console.error("Upload E2EE bundle error:", error.message);
    return res.status(500).json({ error: "Could not publish public key bundle" });
  }
});

// Replenish one-time prekeys (public keys only)
router.post("/opks", fetchuser, async (req, res) => {
  try {
    const clean = assertNoForbiddenKeys(req.body);
    if (!clean.ok) {
      return res.status(400).json({ error: clean.error });
    }

    const opkCheck = validateOpkList(req.body?.oneTimePreKeys);
    if (!opkCheck.ok) {
      return res.status(400).json({ error: opkCheck.error });
    }

    const bundle = await UserKeyBundle.findOne({ user: req.user.id });
    if (!bundle) {
      return res.status(404).json({ error: "Upload identity key bundle before adding one-time prekeys" });
    }

    const merged = new Map();
    for (const existingKey of bundle.oneTimePreKeys || []) {
      merged.set(existingKey.keyId, { keyId: existingKey.keyId, publicKey: existingKey.publicKey });
    }
    for (const nextKey of opkCheck.opks) {
      merged.set(nextKey.keyId, nextKey);
    }

    bundle.oneTimePreKeys = Array.from(merged.values()).slice(-MAX_STORED_OPKS);
    await bundle.save();

    return res.json({
      success: true,
      remainingOneTimePreKeys: bundle.oneTimePreKeys.length,
    });
  } catch (error) {
    console.error("Replenish OPKs error:", error.message);
    return res.status(500).json({ error: "Could not upload one-time prekeys" });
  }
});

// Fetch a mutually bonded peer's public key bundle (optionally consuming one OPK)
router.get("/bundle/:peerId", fetchuser, async (req, res) => {
  try {
    const { peerId } = req.params;
    const bondCheck = await verifyMutualBond(req.user.id, peerId);
    if (!bondCheck.ok) {
      return res.status(bondCheck.status).json({ error: bondCheck.error });
    }

    const bundle = await UserKeyBundle.findOne({ user: peerId });
    if (!bundle) {
      return res.status(404).json({
        error: `${bondCheck.peerUser.username} has not initialized end-to-end encryption keys yet`,
        hasBundle: false,
      });
    }

    let claimedOpk = null;
    if (req.query.consume === "true" && Array.isArray(bundle.oneTimePreKeys) && bundle.oneTimePreKeys.length > 0) {
      for (const candidate of bundle.oneTimePreKeys) {
        const pulled = await UserKeyBundle.findOneAndUpdate(
          { user: peerId, "oneTimePreKeys.keyId": candidate.keyId },
          { $pull: { oneTimePreKeys: { keyId: candidate.keyId } } },
          { new: false },
        );
        if (pulled) {
          claimedOpk = { keyId: candidate.keyId, publicKey: candidate.publicKey };
          break;
        }
      }
    }

    return res.json({
      hasBundle: true,
      userId: peerId,
      username: bondCheck.peerUser.username,
      identityDhKey: bundle.identityDhKey,
      identitySigningKey: bundle.identitySigningKey,
      keyFingerprint: bundle.keyFingerprint,
      signedPreKey: bundle.signedPreKey,
      oneTimePreKey: claimedOpk,
      keyVersion: bundle.keyVersion || 1,
    });
  } catch (error) {
    console.error("Fetch peer bundle error:", error.message);
    return res.status(500).json({ error: "Could not fetch peer public key bundle" });
  }
});

// Download zero-knowledge passphrase-encrypted key backup blob (ciphertext only)
router.get("/backup", fetchuser, async (req, res) => {
  try {
    const bundle = await UserKeyBundle.findOne({ user: req.user.id }).select("encryptedBackup keyFingerprint");
    if (!bundle || !bundle.encryptedBackup?.encryptedBlob) {
      return res.status(404).json({ error: "No encrypted key backup found", hasBackup: false });
    }

    return res.json({
      hasBackup: true,
      keyFingerprint: bundle.keyFingerprint,
      backup: bundle.encryptedBackup,
    });
  } catch (error) {
    console.error("Fetch backup error:", error.message);
    return res.status(500).json({ error: "Could not fetch encrypted key backup" });
  }
});

// Store client-side PBKDF2 + AES-256-GCM encrypted key backup blob (never plaintext or passphrase)
router.put("/backup", fetchuser, async (req, res) => {
  try {
    const clean = assertNoForbiddenKeys(req.body);
    if (!clean.ok) {
      return res.status(400).json({ error: clean.error });
    }

    const { encryptedBlob, salt, iv, iterations, version } = req.body || {};
    if (!isBase64ByteLength(encryptedBlob, 32, 65536)) {
      return res.status(400).json({ error: "Invalid encrypted key backup blob" });
    }
    if (!isBase64ByteLength(salt, 16, 64)) {
      return res.status(400).json({ error: "Invalid backup salt" });
    }
    if (!isBase64ByteLength(iv, 12, 12)) {
      return res.status(400).json({ error: "Backup IV must be 12 bytes (AES-GCM)" });
    }
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 2000000) {
      return res.status(400).json({ error: "Invalid PBKDF2 iteration count" });
    }

    const bundle = await UserKeyBundle.findOne({ user: req.user.id });
    if (!bundle) {
      return res.status(404).json({ error: "Publish a public key bundle before storing an encrypted backup" });
    }

    bundle.encryptedBackup = {
      version: Number.isInteger(version) ? version : 1,
      encryptedBlob: encryptedBlob.trim(),
      salt: salt.trim(),
      iv: iv.trim(),
      iterations,
      updatedAt: new Date(),
    };
    await bundle.save();

    return res.json({
      success: true,
      updatedAt: bundle.encryptedBackup.updatedAt,
    });
  } catch (error) {
    console.error("Save key backup error:", error.message);
    return res.status(500).json({ error: "Could not save encrypted key backup" });
  }
});

// Delete stored encrypted key backup blob
router.delete("/backup", fetchuser, async (req, res) => {
  try {
    await UserKeyBundle.updateOne(
      { user: req.user.id },
      { $unset: { encryptedBackup: 1 } },
    );
    return res.json({ success: true });
  } catch (error) {
    console.error("Delete key backup error:", error.message);
    return res.status(500).json({ error: "Could not remove encrypted key backup" });
  }
});

module.exports = router;
