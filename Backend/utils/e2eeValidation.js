const crypto = require("node:crypto");
const mongoose = require("mongoose");
const User = require("../models/user");

const FORBIDDEN_SECRET_KEYS = new Set([
  "plaintext",
  "text",
  "body",
  "content",
  "message",
  "privatekey",
  "privkey",
  "secretkey",
  "identityprivatekey",
  "signedprekeyprivate",
  "onetimeprekeyprivate",
  "passphrase",
  "password",
  "sharedsecret",
  "sessionkey",
  "chainkey",
  "rootkey",
  "messagekey",
]);

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * Recursively reject fields that indicate unencrypted content or private key material.
 */
function findForbiddenField(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 8) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenField(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  for (const key of Object.keys(value)) {
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) {
      return key;
    }
    const hit = findForbiddenField(value[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

function assertNoForbiddenKeys(payload) {
  const forbidden = findForbiddenField(payload);
  if (forbidden) {
    return {
      ok: false,
      field: forbidden,
      error: `Forbidden field "${forbidden}": plaintext messages, passphrases, and private keys must never be sent to the server`,
    };
  }
  return { ok: true };
}

function decodeBase64(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) return null;
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const buf = Buffer.from(normalized, "base64");
  if (!buf.length) return null;
  return buf;
}

function isBase64ByteLength(value, minBytes, maxBytes = minBytes) {
  const buf = decodeBase64(value);
  if (!buf) return false;
  return buf.length >= minBytes && buf.length <= maxBytes;
}

function computeIdentityFingerprint(identityDhKeyB64, identitySigningKeyB64) {
  const dh = decodeBase64(identityDhKeyB64) || Buffer.alloc(0);
  const sign = decodeBase64(identitySigningKeyB64) || Buffer.alloc(0);
  return crypto
    .createHash("sha256")
    .update(Buffer.from("S+ve-Identity-v1:"))
    .update(dh)
    .update(sign)
    .digest("hex");
}

function buildSpkSignatureMessage(spkId, spkPublicKeyBuf) {
  return Buffer.concat([
    Buffer.from(`S+ve-SPK-v1:${spkId}:`, "utf8"),
    spkPublicKeyBuf,
  ]);
}

function verifyEd25519SignedPreKey(identitySigningKeyB64, spkId, spkPublicKeyB64, signatureB64) {
  const signPub = decodeBase64(identitySigningKeyB64);
  const spkPub = decodeBase64(spkPublicKeyB64);
  const sig = decodeBase64(signatureB64);
  if (!signPub || signPub.length !== 32) return false;
  if (!spkPub || spkPub.length !== 32) return false;
  if (!sig || sig.length !== 64) return false;
  if (!Number.isInteger(spkId) || spkId < 0) return false;

  try {
    const publicKeyObj = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, signPub]),
      format: "der",
      type: "spki",
    });
    const payload = buildSpkSignatureMessage(spkId, spkPub);
    return crypto.verify(null, payload, publicKeyObj, sig);
  } catch {
    return false;
  }
}

function makePairKey(userIdA, userIdB) {
  return [userIdA.toString(), userIdB.toString()].sort().join(":");
}

async function verifyMutualBond(userIdA, userIdB) {
  if (!mongoose.Types.ObjectId.isValid(userIdA) || !mongoose.Types.ObjectId.isValid(userIdB)) {
    return { ok: false, status: 400, error: "Invalid user ID" };
  }
  const aStr = userIdA.toString();
  const bStr = userIdB.toString();
  if (aStr === bStr) {
    return { ok: false, status: 400, error: "Personal bonded chat requires another bonded user" };
  }

  const [currentUser, peerUser] = await Promise.all([
    User.findById(aStr).select("username profilePic bio bonds"),
    User.findById(bStr).select("username profilePic bio bonds"),
  ]);

  if (!currentUser || !peerUser) {
    return { ok: false, status: 404, error: "User not found" };
  }

  const aHasB = (currentUser.bonds || []).some((id) => id.toString() === bStr);
  const bHasA = (peerUser.bonds || []).some((id) => id.toString() === aStr);
  if (!aHasB || !bHasA) {
    return {
      ok: false,
      status: 403,
      error: "Personal chat is available only between mutually bonded users",
    };
  }

  return { ok: true, currentUser, peerUser };
}

module.exports = {
  FORBIDDEN_SECRET_KEYS,
  assertNoForbiddenKeys,
  decodeBase64,
  isBase64ByteLength,
  computeIdentityFingerprint,
  buildSpkSignatureMessage,
  verifyEd25519SignedPreKey,
  makePairKey,
  verifyMutualBond,
};
