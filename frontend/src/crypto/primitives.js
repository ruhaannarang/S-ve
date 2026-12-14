import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function utf8ToBytes(value) {
  return textEncoder.encode(value);
}

export function bytesToUtf8(bytes) {
  return textDecoder.decode(bytes);
}

export function concatBytes(...arrays) {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

export function randomBytes(length) {
  const buf = new Uint8Array(length);
  globalThis.crypto.getRandomValues(buf);
  return buf;
}

export function toBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function fromBase64(base64) {
  if (typeof base64 !== "string" || !base64.trim()) {
    throw new Error("Invalid base64 input");
  }
  const normalized = base64.trim().replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function toHex(bytes) {
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  return hex;
}

export function generateX25519KeyPair() {
  const { secretKey, publicKey } = x25519.keygen();
  return {
    publicKey: toBase64(publicKey),
    secretKey: toBase64(secretKey),
  };
}

export function generateEd25519KeyPair() {
  const { secretKey, publicKey } = ed25519.keygen();
  return {
    publicKey: toBase64(publicKey),
    secretKey: toBase64(secretKey),
  };
}

export function computeX25519SharedSecret(secretKeyB64, peerPublicKeyB64) {
  const sk = fromBase64(secretKeyB64);
  const pk = fromBase64(peerPublicKeyB64);
  if (sk.length !== 32 || pk.length !== 32) {
    throw new Error("Invalid X25519 key length");
  }
  return x25519.getSharedSecret(sk, pk);
}

export function buildSignedPreKeyMessage(spkId, spkPublicKeyB64) {
  return concatBytes(
    utf8ToBytes(`S+ve-SPK-v1:${spkId}:`),
    fromBase64(spkPublicKeyB64),
  );
}

export function signSignedPreKey(identitySigningSecretB64, spkId, spkPublicKeyB64) {
  const msg = buildSignedPreKeyMessage(spkId, spkPublicKeyB64);
  const sig = ed25519.sign(msg, fromBase64(identitySigningSecretB64));
  return toBase64(sig);
}

export function verifySignedPreKey(identitySigningPublicB64, spkId, spkPublicKeyB64, signatureB64) {
  try {
    if (!Number.isInteger(spkId) || spkId < 0) return false;
    const pub = fromBase64(identitySigningPublicB64);
    const spk = fromBase64(spkPublicKeyB64);
    const sig = fromBase64(signatureB64);
    if (pub.length !== 32 || spk.length !== 32 || sig.length !== 64) return false;
    const msg = buildSignedPreKeyMessage(spkId, spkPublicKeyB64);
    return ed25519.verify(sig, msg, pub);
  } catch {
    return false;
  }
}

export function computeKeyFingerprint(identityDhKeyB64, identitySigningKeyB64) {
  const digest = sha256(
    concatBytes(
      utf8ToBytes("S+ve-Identity-v1:"),
      fromBase64(identityDhKeyB64),
      fromBase64(identitySigningKeyB64),
    ),
  );
  return toHex(digest);
}

/**
 * Computes a deterministic symmetric 60-digit safety number for two bonded peers
 * so both sides can compare fingerprints out-of-band to defend against MITM attacks.
 */
export function computeSafetyNumber(
  userIdA,
  dhKeyAB64,
  signKeyAB64,
  userIdB,
  dhKeyBB64,
  signKeyBB64,
) {
  const entries = [
    {
      id: String(userIdA),
      material: concatBytes(
        utf8ToBytes(String(userIdA)),
        fromBase64(dhKeyAB64),
        fromBase64(signKeyAB64),
      ),
    },
    {
      id: String(userIdB),
      material: concatBytes(
        utf8ToBytes(String(userIdB)),
        fromBase64(dhKeyBB64),
        fromBase64(signKeyBB64),
      ),
    },
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  let digest = sha256(
    concatBytes(
      utf8ToBytes("S+ve-Safety-v1:"),
      entries[0].material,
      entries[1].material,
    ),
  );

  for (let i = 0; i < 64; i += 1) {
    digest = sha256(digest);
  }

  let digits = "";
  for (let chunk = 0; chunk < 12; chunk += 1) {
    const off = (chunk * 2) % 28;
    const val =
      ((digest[off] << 24) |
        (digest[off + 1] << 16) |
        (digest[off + 2] << 8) |
        digest[off + 3]) >>>
      0;
    digits += String(val % 100000).padStart(5, "0");
  }

  const groups = digits.match(/.{1,5}/g) || [];
  return {
    digits,
    formatted: groups.join(" "),
    shortCode: toHex(digest.subarray(0, 4)).toUpperCase(),
  };
}

export function hkdfSha256(ikmBytes, saltBytes, infoStr, length = 32) {
  return hkdf(sha256, ikmBytes, saltBytes, utf8ToBytes(infoStr), length);
}

export async function aes256GcmEncrypt(keyBytes, plaintextBytes, aadBytes = new Uint8Array(0)) {
  if (!(keyBytes instanceof Uint8Array) || keyBytes.length !== 32) {
    throw new Error("AES-256-GCM requires a 32-byte key");
  }
  const iv = randomBytes(12);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const encryptedBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aadBytes, tagLength: 128 },
    cryptoKey,
    plaintextBytes,
  );
  return {
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(encryptedBuf)),
  };
}

export async function aes256GcmDecrypt(keyBytes, ciphertextB64, ivB64, aadBytes = new Uint8Array(0)) {
  if (!(keyBytes instanceof Uint8Array) || keyBytes.length !== 32) {
    throw new Error("AES-256-GCM requires a 32-byte key");
  }
  const iv = fromBase64(ivB64);
  if (iv.length !== 12) {
    throw new Error("AES-GCM IV must be 12 bytes");
  }
  const ciphertext = fromBase64(ciphertextB64);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const decryptedBuf = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: aadBytes, tagLength: 128 },
    cryptoKey,
    ciphertext,
  );
  return new Uint8Array(decryptedBuf);
}

async function deriveBackupWrappingKey(passphrase, saltBytes, iterations) {
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    utf8ToBytes(passphrase),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBytes,
      iterations,
    },
    baseKey,
    256,
  );
  return new Uint8Array(derivedBits);
}

export async function encryptKeyBackupBlob(passphrase, userId, vaultPayload, iterations = 310000) {
  if (typeof passphrase !== "string" || passphrase.length < 8) {
    throw new Error("Recovery passphrase must be at least 8 characters");
  }
  const salt = randomBytes(16);
  const wrappingKey = await deriveBackupWrappingKey(passphrase, salt, iterations);
  try {
    const aad = utf8ToBytes(`S+ve-KeyBackup-v1:${userId}`);
    const plaintext = utf8ToBytes(JSON.stringify(vaultPayload));
    const { iv, ciphertext } = await aes256GcmEncrypt(wrappingKey, plaintext, aad);
    return {
      version: 1,
      encryptedBlob: ciphertext,
      salt: toBase64(salt),
      iv,
      iterations,
    };
  } finally {
    wrappingKey.fill(0);
  }
}

export async function decryptKeyBackupBlob(passphrase, userId, backup) {
  if (!passphrase || typeof passphrase !== "string") {
    throw new Error("Enter your recovery passphrase");
  }
  const salt = fromBase64(backup.salt);
  const iterations = Number(backup.iterations) || 310000;
  const wrappingKey = await deriveBackupWrappingKey(passphrase, salt, iterations);
  try {
    const aad = utf8ToBytes(`S+ve-KeyBackup-v1:${userId}`);
    const plainBytes = await aes256GcmDecrypt(
      wrappingKey,
      backup.encryptedBlob,
      backup.iv,
      aad,
    );
    return JSON.parse(bytesToUtf8(plainBytes));
  } finally {
    wrappingKey.fill(0);
  }
}

export function wipeBytes(bytes) {
  if (bytes instanceof Uint8Array) {
    bytes.fill(0);
  }
}
