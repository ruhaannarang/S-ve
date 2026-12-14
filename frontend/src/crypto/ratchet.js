import {
  aes256GcmDecrypt,
  aes256GcmEncrypt,
  bytesToUtf8,
  computeX25519SharedSecret,
  concatBytes,
  fromBase64,
  generateX25519KeyPair,
  hkdfSha256,
  randomBytes,
  toBase64,
  toHex,
  utf8ToBytes,
  verifySignedPreKey,
  wipeBytes,
} from "./primitives.js";

const X3DH_PREFIX = new Uint8Array(32).fill(0xff);
const ZERO_SALT = new Uint8Array(32);
const MAX_SKIP = 100;
const MAX_SKIPPED_CACHE = 400;

function kdfRootKey(rootKeyB64, dhOutBytes) {
  const rootBytes = fromBase64(rootKeyB64);
  const okm = hkdfSha256(dhOutBytes, rootBytes, "S+ve-Root-v1", 64);
  const nextRootKey = toBase64(okm.subarray(0, 32));
  const chainKey = toBase64(okm.subarray(32, 64));
  wipeBytes(okm);
  return { nextRootKey, chainKey };
}

function kdfChainKey(chainKeyB64) {
  const chainBytes = fromBase64(chainKeyB64);
  const nextChainBytes = hkdfSha256(chainBytes, utf8ToBytes("chain"), "S+ve-Chain-v1", 32);
  const msgKeyBytes = hkdfSha256(chainBytes, utf8ToBytes("msg"), "S+ve-MsgKey-v1", 32);
  const nextChainKey = toBase64(nextChainBytes);
  wipeBytes(nextChainBytes);
  return { nextChainKey, msgKeyBytes };
}

export function buildEnvelopeAad({
  conversationId,
  senderId,
  recipientId,
  sessionId,
  keyEpoch,
  ratchetPublicKey,
  messageNumber,
  previousChainLength,
}) {
  return utf8ToBytes(
    JSON.stringify([
      1,
      String(conversationId),
      String(senderId),
      String(recipientId),
      String(sessionId),
      Number(keyEpoch),
      String(ratchetPublicKey),
      Number(messageNumber),
      Number(previousChainLength),
    ]),
  );
}

/**
 * Initiator X3DH key agreement + Double Ratchet initialization.
 */
export function initiateX3dhSession({
  myIdentityBundle,
  peerPublicBundle,
  keyEpoch = 1,
  sessionId = toHex(randomBytes(16)),
}) {
  if (!peerPublicBundle?.signedPreKey) {
    throw new Error("Recipient has no signed prekey bundle");
  }

  const spk = peerPublicBundle.signedPreKey;
  const sigOk = verifySignedPreKey(
    peerPublicBundle.identitySigningKey,
    spk.keyId,
    spk.publicKey,
    spk.signature,
  );
  if (!sigOk) {
    throw new Error("Recipient signed prekey signature failed verification (possible MITM)");
  }

  const ephemeral = generateX25519KeyPair();
  const dh1 = computeX25519SharedSecret(myIdentityBundle.identityDh.secretKey, spk.publicKey);
  const dh2 = computeX25519SharedSecret(ephemeral.secretKey, peerPublicBundle.identityDhKey);
  const dh3 = computeX25519SharedSecret(ephemeral.secretKey, spk.publicKey);

  const pieces = [X3DH_PREFIX, dh1, dh2, dh3];
  let usedOpkId = null;
  if (peerPublicBundle.oneTimePreKey?.publicKey) {
    const dh4 = computeX25519SharedSecret(
      ephemeral.secretKey,
      peerPublicBundle.oneTimePreKey.publicKey,
    );
    pieces.push(dh4);
    usedOpkId = peerPublicBundle.oneTimePreKey.keyId;
  }

  const ikm = concatBytes(...pieces);
  const masterSecret = hkdfSha256(ikm, ZERO_SALT, "S+ve-X3DH-v1", 32);
  pieces.forEach((p) => {
    if (p !== X3DH_PREFIX) wipeBytes(p);
  });
  wipeBytes(ikm);

  const masterSecretB64 = toBase64(masterSecret);
  wipeBytes(masterSecret);

  const dhSelf = generateX25519KeyPair();
  const initialDhOut = computeX25519SharedSecret(dhSelf.secretKey, spk.publicKey);
  const { nextRootKey, chainKey: sendChainKey } = kdfRootKey(masterSecretB64, initialDhOut);
  wipeBytes(initialDhOut);

  const x3dhHeader = {
    senderIdentityDhKey: myIdentityBundle.identityDh.publicKey,
    senderIdentitySigningKey: myIdentityBundle.identitySigning.publicKey,
    senderEphemeralKey: ephemeral.publicKey,
    recipientSignedPreKeyId: spk.keyId,
    recipientOneTimePreKeyId: usedOpkId,
  };

  const sessionState = {
    sessionId,
    keyEpoch,
    role: "initiator",
    peerIdentityDhKey: peerPublicBundle.identityDhKey,
    peerIdentitySigningKey: peerPublicBundle.identitySigningKey,
    rootKey: nextRootKey,
    sendChainKey,
    recvChainKey: null,
    dhSelf,
    dhPeer: spk.publicKey,
    sendCount: 0,
    recvCount: 0,
    prevCount: 0,
    ackReceived: false,
    x3dhHeader,
    skippedKeys: {},
  };

  return { sessionState, x3dhHeader };
}

/**
 * Responder X3DH session creation upon receiving an initiator's prekey message.
 */
export function respondX3dhSession({
  myIdentityBundle,
  consumeOneTimePreKey,
  x3dhHeader,
  firstRatchetPublicKey,
  keyEpoch,
  sessionId,
}) {
  if (!x3dhHeader) {
    throw new Error("Missing X3DH handshake header for unknown session");
  }

  const localSpk = (myIdentityBundle.signedPreKeys || []).find(
    (item) => item.keyId === x3dhHeader.recipientSignedPreKeyId,
  );
  if (!localSpk) {
    throw new Error("Matching signed prekey not found on this device");
  }

  let localOpk = null;
  if (
    x3dhHeader.recipientOneTimePreKeyId !== null &&
    x3dhHeader.recipientOneTimePreKeyId !== undefined
  ) {
    localOpk = myIdentityBundle.oneTimePreKeys?.[String(x3dhHeader.recipientOneTimePreKeyId)] || null;
    if (!localOpk) {
      throw new Error("Matching one-time prekey was already consumed or removed on this device");
    }
  }

  const dh1 = computeX25519SharedSecret(localSpk.secretKey, x3dhHeader.senderIdentityDhKey);
  const dh2 = computeX25519SharedSecret(
    myIdentityBundle.identityDh.secretKey,
    x3dhHeader.senderEphemeralKey,
  );
  const dh3 = computeX25519SharedSecret(localSpk.secretKey, x3dhHeader.senderEphemeralKey);

  const pieces = [X3DH_PREFIX, dh1, dh2, dh3];
  if (localOpk) {
    pieces.push(computeX25519SharedSecret(localOpk.secretKey, x3dhHeader.senderEphemeralKey));
  }

  const ikm = concatBytes(...pieces);
  const masterSecret = hkdfSha256(ikm, ZERO_SALT, "S+ve-X3DH-v1", 32);
  pieces.forEach((p) => {
    if (p !== X3DH_PREFIX) wipeBytes(p);
  });
  wipeBytes(ikm);

  const masterSecretB64 = toBase64(masterSecret);
  wipeBytes(masterSecret);

  const dhSelf = {
    publicKey: localSpk.publicKey,
    secretKey: localSpk.secretKey,
  };
  const initialDhOut = computeX25519SharedSecret(dhSelf.secretKey, firstRatchetPublicKey);
  const { nextRootKey, chainKey: recvChainKey } = kdfRootKey(masterSecretB64, initialDhOut);
  wipeBytes(initialDhOut);

  if (localOpk && typeof consumeOneTimePreKey === "function") {
    consumeOneTimePreKey(localOpk.keyId);
  }

  return {
    sessionId,
    keyEpoch,
    role: "responder",
    peerIdentityDhKey: x3dhHeader.senderIdentityDhKey,
    peerIdentitySigningKey: x3dhHeader.senderIdentitySigningKey || null,
    rootKey: nextRootKey,
    sendChainKey: null,
    recvChainKey,
    dhSelf,
    dhPeer: firstRatchetPublicKey,
    sendCount: 0,
    recvCount: 0,
    prevCount: 0,
    ackReceived: true,
    x3dhHeader: null,
    skippedKeys: {},
  };
}

function storeSkippedKeys(nextState, targetNumber) {
  if (!nextState.recvChainKey) return;
  if (targetNumber - nextState.recvCount > MAX_SKIP) {
    throw new Error("Message skip limit exceeded");
  }
  while (nextState.recvCount < targetNumber) {
    const { nextChainKey, msgKeyBytes } = kdfChainKey(nextState.recvChainKey);
    const cacheKey = `${nextState.dhPeer}:${nextState.recvCount}`;
    nextState.skippedKeys[cacheKey] = toBase64(msgKeyBytes);
    wipeBytes(msgKeyBytes);
    nextState.recvChainKey = nextChainKey;
    nextState.recvCount += 1;
  }

  const keys = Object.keys(nextState.skippedKeys);
  if (keys.length > MAX_SKIPPED_CACHE) {
    for (const staleKey of keys.slice(0, keys.length - MAX_SKIPPED_CACHE)) {
      delete nextState.skippedKeys[staleKey];
    }
  }
}

export async function ratchetEncrypt({
  sessionState,
  plaintextText,
  conversationId,
  senderId,
  recipientId,
  senderKeyFingerprint,
  clientMessageId,
}) {
  const nextState = {
    ...sessionState,
    skippedKeys: { ...(sessionState.skippedKeys || {}) },
  };

  if (!nextState.sendChainKey) {
    if (!nextState.dhPeer) {
      throw new Error("Cannot send before peer ratchet key is established");
    }
    const freshDh = generateX25519KeyPair();
    const dhOut = computeX25519SharedSecret(freshDh.secretKey, nextState.dhPeer);
    const stepped = kdfRootKey(nextState.rootKey, dhOut);
    wipeBytes(dhOut);
    nextState.rootKey = stepped.nextRootKey;
    nextState.sendChainKey = stepped.chainKey;
    nextState.prevCount = nextState.sendCount;
    nextState.sendCount = 0;
    nextState.dhSelf = freshDh;
  }

  const messageNumber = nextState.sendCount;
  const previousChainLength = nextState.prevCount || 0;
  const ratchetPublicKey = nextState.dhSelf.publicKey;
  const { nextChainKey, msgKeyBytes } = kdfChainKey(nextState.sendChainKey);

  try {
    const aad = buildEnvelopeAad({
      conversationId,
      senderId,
      recipientId,
      sessionId: nextState.sessionId,
      keyEpoch: nextState.keyEpoch,
      ratchetPublicKey,
      messageNumber,
      previousChainLength,
    });
    const innerPayload = JSON.stringify({
      text: plaintextText,
      sentAt: new Date().toISOString(),
    });
    const { iv, ciphertext } = await aes256GcmEncrypt(
      msgKeyBytes,
      utf8ToBytes(innerPayload),
      aad,
    );

    nextState.sendChainKey = nextChainKey;
    nextState.sendCount = messageNumber + 1;

    const envelope = {
      clientMessageId,
      version: 1,
      sessionId: nextState.sessionId,
      keyEpoch: nextState.keyEpoch,
      ratchetPublicKey,
      messageNumber,
      previousChainLength,
      x3dhHeader: !nextState.ackReceived && nextState.x3dhHeader ? nextState.x3dhHeader : null,
      ciphertext,
      iv,
      senderKeyFingerprint,
    };

    return { nextState, envelope };
  } finally {
    wipeBytes(msgKeyBytes);
  }
}

export async function ratchetDecrypt({
  sessionState,
  envelope,
  recipientId,
}) {
  const nextState = {
    ...sessionState,
    skippedKeys: { ...(sessionState.skippedKeys || {}) },
  };

  const aad = buildEnvelopeAad({
    conversationId: envelope.conversationId,
    senderId: envelope.senderId,
    recipientId: envelope.recipientId || recipientId,
    sessionId: envelope.sessionId,
    keyEpoch: envelope.keyEpoch,
    ratchetPublicKey: envelope.ratchetPublicKey,
    messageNumber: envelope.messageNumber,
    previousChainLength: envelope.previousChainLength || 0,
  });

  const skippedId = `${envelope.ratchetPublicKey}:${envelope.messageNumber}`;
  if (nextState.skippedKeys[skippedId]) {
    const skippedMsgKey = fromBase64(nextState.skippedKeys[skippedId]);
    try {
      const plainBytes = await aes256GcmDecrypt(
        skippedMsgKey,
        envelope.ciphertext,
        envelope.iv,
        aad,
      );
      delete nextState.skippedKeys[skippedId];
      nextState.ackReceived = true;
      return {
        nextState,
        payload: JSON.parse(bytesToUtf8(plainBytes)),
      };
    } finally {
      wipeBytes(skippedMsgKey);
    }
  }

  if (envelope.ratchetPublicKey !== nextState.dhPeer) {
    storeSkippedKeys(nextState, envelope.previousChainLength || 0);
    const dhOut = computeX25519SharedSecret(nextState.dhSelf.secretKey, envelope.ratchetPublicKey);
    const stepped = kdfRootKey(nextState.rootKey, dhOut);
    wipeBytes(dhOut);

    nextState.rootKey = stepped.nextRootKey;
    nextState.recvChainKey = stepped.chainKey;
    nextState.dhPeer = envelope.ratchetPublicKey;
    nextState.recvCount = 0;
    nextState.sendChainKey = null;
  }

  storeSkippedKeys(nextState, envelope.messageNumber);
  if (!nextState.recvChainKey) {
    throw new Error("No receive chain key available");
  }

  const { nextChainKey, msgKeyBytes } = kdfChainKey(nextState.recvChainKey);
  try {
    const plainBytes = await aes256GcmDecrypt(
      msgKeyBytes,
      envelope.ciphertext,
      envelope.iv,
      aad,
    );
    nextState.recvChainKey = nextChainKey;
    nextState.recvCount += 1;
    nextState.ackReceived = true;
    return {
      nextState,
      payload: JSON.parse(bytesToUtf8(plainBytes)),
    };
  } finally {
    wipeBytes(msgKeyBytes);
  }
}
