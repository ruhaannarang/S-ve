import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api.js";
import {
  cacheDecryptedMessage,
  getCachedMessagesMap,
  getConversationState,
  getIdentityRecord,
  getPeerTrust,
  saveConversationState,
  saveIdentityRecord,
  savePeerTrust,
  wipeUserKeystore,
} from "./keyStore.js";
import {
  computeKeyFingerprint,
  computeSafetyNumber,
  decryptKeyBackupBlob,
  encryptKeyBackupBlob,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  signSignedPreKey,
  verifySignedPreKey,
} from "./primitives.js";
import {
  initiateX3dhSession,
  ratchetDecrypt,
  ratchetEncrypt,
  respondX3dhSession,
} from "./ratchet.js";

const INITIAL_OPK_BATCH = 20;
const OPK_REPLENISH_THRESHOLD = 5;
const SPK_ROTATE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS_PER_CONV = 6;
const conversationQueues = new Map();

function enqueueConversationTask(conversationId, task) {
  const key = String(conversationId);
  const previous = conversationQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  const settled = next.finally(() => {
    if (conversationQueues.get(key) === settled) {
      conversationQueues.delete(key);
    }
  });
  conversationQueues.set(key, settled);
  return next;
}

function createPreKeyBatch(startKeyId, count) {
  const opksMap = {};
  const publicBatch = [];
  for (let i = 0; i < count; i += 1) {
    const keyId = startKeyId + i;
    const kp = generateX25519KeyPair();
    opksMap[String(keyId)] = { keyId, ...kp };
    publicBatch.push({ keyId, publicKey: kp.publicKey });
  }
  return { opksMap, publicBatch, nextKeyId: startKeyId + count };
}

function buildPublicBundlePayload(identityRecord, opkArray = undefined) {
  const spk = identityRecord.signedPreKeys.find((k) => k.keyId === identityRecord.activeSpkId);
  return {
    identityDhKey: identityRecord.identityDh.publicKey,
    identitySigningKey: identityRecord.identitySigning.publicKey,
    signedPreKey: {
      keyId: spk.keyId,
      publicKey: spk.publicKey,
      signature: spk.signature,
    },
    ...(opkArray !== undefined ? { oneTimePreKeys: opkArray } : {}),
  };
}

async function apiJson(path, { method = "GET", token, body } = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      "auth-token": token,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await parseJsonSafe(response);
  if (!response.ok || data?.__nonJson) {
    const error = new Error(getFriendlyApiError(response, data, "Request failed"));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

export async function generateAndPublishFreshIdentity(userId, token) {
  const identityDh = generateX25519KeyPair();
  const identitySigning = generateEd25519KeyPair();
  const spkPair = generateX25519KeyPair();
  const spkSignature = signSignedPreKey(identitySigning.secretKey, 1, spkPair.publicKey);
  const { opksMap, publicBatch, nextKeyId } = createPreKeyBatch(1, INITIAL_OPK_BATCH);
  const fingerprint = computeKeyFingerprint(identityDh.publicKey, identitySigning.publicKey);

  const identityRecord = {
    userId: String(userId),
    identityDh,
    identitySigning,
    fingerprint,
    activeSpkId: 1,
    signedPreKeys: [
      {
        keyId: 1,
        ...spkPair,
        signature: spkSignature,
        createdAt: Date.now(),
      },
    ],
    oneTimePreKeys: opksMap,
    nextPreKeyId: nextKeyId,
  };

  await apiJson("/api/e2ee/keys/bundle", {
    method: "PUT",
    token,
    body: {
      ...buildPublicBundlePayload(identityRecord, publicBatch),
      replaceOpks: true,
    },
  });

  await saveIdentityRecord(identityRecord);
  return { status: "ready", identity: identityRecord, hasBackup: false };
}

export async function ensureLocalIdentity(userId, token) {
  const [localIdentity, serverStatus] = await Promise.all([
    getIdentityRecord(userId),
    apiJson("/api/e2ee/keys/me", { token }),
  ]);

  if (!localIdentity) {
    if (serverStatus.hasBackup) {
      return {
        status: "needs_recovery",
        identity: null,
        hasBackup: true,
        serverFingerprint: serverStatus.bundle?.keyFingerprint || null,
      };
    }
    const created = await generateAndPublishFreshIdentity(userId, token);
    return { ...created, hasBackup: false };
  }

  let updatedRecord = { ...localIdentity };
  const activeSpk = (updatedRecord.signedPreKeys || []).find(
    (k) => k.keyId === updatedRecord.activeSpkId,
  );
  const spkStale = !activeSpk || Date.now() - (activeSpk.createdAt || 0) > SPK_ROTATE_INTERVAL_MS;
  const serverNeedsBundle =
    !serverStatus.hasBundle ||
    serverStatus.bundle?.identityDhKey !== updatedRecord.identityDh.publicKey ||
    serverStatus.bundle?.identitySigningKey !== updatedRecord.identitySigning.publicKey;

  if (spkStale) {
    const nextSpkId = (updatedRecord.activeSpkId || 1) + 1;
    const spkPair = generateX25519KeyPair();
    const spkSignature = signSignedPreKey(
      updatedRecord.identitySigning.secretKey,
      nextSpkId,
      spkPair.publicKey,
    );
    updatedRecord.signedPreKeys = [
      ...(updatedRecord.signedPreKeys || []).slice(-4),
      { keyId: nextSpkId, ...spkPair, signature: spkSignature, createdAt: Date.now() },
    ];
    updatedRecord.activeSpkId = nextSpkId;
  }

  const remainingOnServer = serverStatus.bundle?.remainingOneTimePreKeys ?? 0;
  let newOpksPublic;
  if (serverNeedsBundle || remainingOnServer < OPK_REPLENISH_THRESHOLD) {
    const startId = updatedRecord.nextPreKeyId || 1;
    const count = serverNeedsBundle ? INITIAL_OPK_BATCH : INITIAL_OPK_BATCH - remainingOnServer;
    const batch = createPreKeyBatch(startId, Math.max(count, 10));
    updatedRecord.oneTimePreKeys = {
      ...(updatedRecord.oneTimePreKeys || {}),
      ...batch.opksMap,
    };
    updatedRecord.nextPreKeyId = batch.nextKeyId;
    newOpksPublic = batch.publicBatch;
  }

  if (serverNeedsBundle || spkStale) {
    await apiJson("/api/e2ee/keys/bundle", {
      method: "PUT",
      token,
      body: {
        ...buildPublicBundlePayload(updatedRecord, newOpksPublic),
        replaceOpks: serverNeedsBundle,
      },
    });
    await saveIdentityRecord(updatedRecord);
  } else if (newOpksPublic?.length) {
    await apiJson("/api/e2ee/keys/opks", {
      method: "POST",
      token,
      body: { oneTimePreKeys: newOpksPublic },
    });
    await saveIdentityRecord(updatedRecord);
  }

  return {
    status: "ready",
    identity: updatedRecord,
    hasBackup: Boolean(serverStatus.hasBackup),
  };
}

export async function createEncryptedKeyBackup(userId, passphrase, token) {
  const localIdentity = await getIdentityRecord(userId);
  if (!localIdentity) {
    throw new Error("Initialize your local E2EE keys before creating a backup");
  }
  const encryptedBackup = await encryptKeyBackupBlob(passphrase, userId, localIdentity);
  await apiJson("/api/e2ee/keys/backup", {
    method: "PUT",
    token,
    body: encryptedBackup,
  });
  return { success: true };
}

export async function restoreKeyBackupFromServer(userId, passphrase, token) {
  const backupRes = await apiJson("/api/e2ee/keys/backup", { token });
  if (!backupRes?.backup) {
    throw new Error("No encrypted backup exists on server");
  }

  const restored = await decryptKeyBackupBlob(passphrase, userId, backupRes.backup);
  if (!restored?.identityDh?.secretKey || !restored?.identitySigning?.secretKey) {
    throw new Error("Decrypted key backup is malformed");
  }

  const normalized = {
    ...restored,
    userId: String(userId),
    fingerprint: computeKeyFingerprint(
      restored.identityDh.publicKey,
      restored.identitySigning.publicKey,
    ),
  };

  await saveIdentityRecord(normalized);
  return ensureLocalIdentity(userId, token);
}

export async function checkAndSyncPeerTrust(userId, peerId, peerBundle) {
  if (!peerBundle?.identityDhKey || !peerBundle?.identitySigningKey) {
    return null;
  }
  const spk = peerBundle.signedPreKey;
  if (
    spk &&
    !verifySignedPreKey(
      peerBundle.identitySigningKey,
      spk.keyId,
      spk.publicKey,
      spk.signature,
    )
  ) {
    throw new Error("Peer signed prekey signature is invalid (possible MITM attack)");
  }

  const fingerprint = computeKeyFingerprint(
    peerBundle.identityDhKey,
    peerBundle.identitySigningKey,
  );
  const existing = await getPeerTrust(userId, peerId);

  if (!existing) {
    const initial = {
      identityDhKey: peerBundle.identityDhKey,
      identitySigningKey: peerBundle.identitySigningKey,
      fingerprint,
      verified: false,
      verifiedAt: null,
      keyChangedWarning: false,
    };
    await savePeerTrust(userId, peerId, initial);
    return initial;
  }

  const keyChanged =
    existing.identityDhKey !== peerBundle.identityDhKey ||
    existing.identitySigningKey !== peerBundle.identitySigningKey;

  if (keyChanged) {
    const updated = {
      identityDhKey: peerBundle.identityDhKey,
      identitySigningKey: peerBundle.identitySigningKey,
      fingerprint,
      verified: false,
      verifiedAt: null,
      keyChangedWarning: true,
    };
    await savePeerTrust(userId, peerId, updated);
    return updated;
  }

  return existing;
}

export async function getPeerSafetyDetails(userId, peerId, token) {
  const [myIdentity, peerBundle] = await Promise.all([
    getIdentityRecord(userId),
    apiJson(`/api/e2ee/keys/bundle/${peerId}`, { token }).catch(() => null),
  ]);

  if (!myIdentity || !peerBundle?.hasBundle) {
    return {
      available: false,
      peerHasBundle: Boolean(peerBundle?.hasBundle),
      trust: await getPeerTrust(userId, peerId),
    };
  }

  const trust = await checkAndSyncPeerTrust(userId, peerId, peerBundle);
  const safetyNumber = computeSafetyNumber(
    userId,
    myIdentity.identityDh.publicKey,
    myIdentity.identitySigning.publicKey,
    peerId,
    peerBundle.identityDhKey,
    peerBundle.identitySigningKey,
  );

  return {
    available: true,
    peerHasBundle: true,
    safetyNumber,
    trust,
    peerKeyVersion: peerBundle.keyVersion || 1,
  };
}

export async function setPeerVerificationStatus(userId, peerId, verified) {
  const existing = await getPeerTrust(userId, peerId);
  if (!existing) {
    throw new Error("No peer identity key recorded yet");
  }
  const updated = {
    ...existing,
    verified: Boolean(verified),
    verifiedAt: verified ? new Date().toISOString() : null,
    keyChangedWarning: false,
  };
  await savePeerTrust(userId, peerId, updated);
  return updated;
}

function trimSessions(sessionsById) {
  const entries = Object.entries(sessionsById || {});
  if (entries.length <= MAX_SESSIONS_PER_CONV) return sessionsById || {};
  return Object.fromEntries(entries.slice(-MAX_SESSIONS_PER_CONV));
}

export function sendEncryptedMessage(params) {
  return enqueueConversationTask(params.conversationId, () => sendEncryptedMessageInternal(params));
}

async function sendEncryptedMessageInternal({
  userId,
  peerId,
  conversationId,
  keyEpoch,
  plaintext,
  token,
  emitOverSocket,
}) {
  const localIdentity = await getIdentityRecord(userId);
  if (!localIdentity) {
    throw new Error("Local E2EE keys are not unlocked");
  }

  let convState = (await getConversationState(userId, conversationId)) || {
    peerId: String(peerId),
    keyEpoch: keyEpoch || 1,
    activeSendSessionId: null,
    sessionsById: {},
  };

  let activeSession =
    convState.activeSendSessionId && convState.sessionsById?.[convState.activeSendSessionId]
      ? convState.sessionsById[convState.activeSendSessionId]
      : null;

  if (!activeSession || activeSession.keyEpoch !== keyEpoch) {
    const peerBundle = await apiJson(`/api/e2ee/keys/bundle/${peerId}?consume=true`, { token });
    await checkAndSyncPeerTrust(userId, peerId, peerBundle);
    const { sessionState } = initiateX3dhSession({
      myIdentityBundle: localIdentity,
      peerPublicBundle: peerBundle,
      keyEpoch,
    });
    activeSession = sessionState;
    convState.keyEpoch = keyEpoch;
    convState.activeSendSessionId = sessionState.sessionId;
    convState.sessionsById = trimSessions({
      ...(convState.sessionsById || {}),
      [sessionState.sessionId]: sessionState,
    });
  }

  const clientMessageId =
    globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const { nextState, envelope } = await ratchetEncrypt({
    sessionState: activeSession,
    plaintextText: plaintext,
    conversationId,
    senderId: String(userId),
    recipientId: String(peerId),
    senderKeyFingerprint: localIdentity.fingerprint,
    clientMessageId,
  });

  convState.sessionsById[nextState.sessionId] = nextState;
  await saveConversationState(userId, conversationId, convState);

  const createdAt = new Date().toISOString();
  await cacheDecryptedMessage({
    userId,
    conversationId,
    clientMessageId,
    record: {
      clientMessageId,
      senderId: String(userId),
      recipientId: String(peerId),
      text: plaintext,
      createdAt,
      keyEpoch: envelope.keyEpoch,
      decryptionStatus: "ok",
    },
  });

  let savedEnvelope = null;
  if (typeof emitOverSocket === "function") {
    savedEnvelope = await emitOverSocket({ conversationId, envelope });
  }
  if (!savedEnvelope) {
    const restRes = await apiJson(`/api/direct-chat/conversations/${conversationId}/messages`, {
      method: "POST",
      token,
      body: envelope,
    });
    savedEnvelope = restRes.message;
  }

  return {
    _id: savedEnvelope?._id || clientMessageId,
    clientMessageId,
    senderId: String(userId),
    recipientId: String(peerId),
    text: plaintext,
    createdAt: savedEnvelope?.createdAt || createdAt,
    deliveredAt: savedEnvelope?.deliveredAt || null,
    readAt: savedEnvelope?.readAt || null,
    keyEpoch: envelope.keyEpoch,
    bondScore: savedEnvelope?.bondScore,
    messageCount: savedEnvelope?.messageCount,
    decryptionStatus: "ok",
  };
}

export function processEncryptedEnvelopes(params) {
  return enqueueConversationTask(params.conversationId, () =>
    processEncryptedEnvelopesInternal(params),
  );
}

async function processEncryptedEnvelopesInternal({
  userId,
  peerId,
  conversationId,
  envelopes,
  token,
}) {
  const localIdentity = await getIdentityRecord(userId);
  const cachedMap = await getCachedMessagesMap(userId, conversationId);
  let convState = (await getConversationState(userId, conversationId)) || {
    peerId: String(peerId),
    keyEpoch: 1,
    activeSendSessionId: null,
    sessionsById: {},
  };

  let stateDirty = false;
  let identityDirty = false;
  const output = [];

  for (const env of envelopes) {
    const cached = cachedMap.get(env.clientMessageId);
    if (cached) {
      output.push({
        ...cached,
        _id: env._id,
        createdAt: env.createdAt || cached.createdAt,
        deliveredAt: env.deliveredAt || null,
        readAt: env.readAt || null,
      });
      continue;
    }

    if (env.senderId === String(userId)) {
      output.push({
        _id: env._id,
        clientMessageId: env.clientMessageId,
        senderId: env.senderId,
        recipientId: env.recipientId,
        text: "Encrypted message sent from another device session.",
        createdAt: env.createdAt,
        deliveredAt: env.deliveredAt || null,
        readAt: env.readAt || null,
        keyEpoch: env.keyEpoch,
        decryptionStatus: "other_device",
      });
      continue;
    }

    if (!localIdentity) {
      output.push({
        _id: env._id,
        clientMessageId: env.clientMessageId,
        senderId: env.senderId,
        recipientId: env.recipientId,
        text: "Unlock your E2EE keys to decrypt this message.",
        createdAt: env.createdAt,
        keyEpoch: env.keyEpoch,
        decryptionStatus: "locked",
      });
      continue;
    }

    try {
      let session = convState.sessionsById?.[env.sessionId];
      if (!session) {
        if (!env.x3dhHeader) {
          throw new Error("Missing X3DH key-agreement header for this message session");
        }

        const peerBundle = await apiJson(`/api/e2ee/keys/bundle/${peerId}`, { token }).catch(
          () => null,
        );
        if (peerBundle?.hasBundle) {
          await checkAndSyncPeerTrust(userId, peerId, peerBundle);
          if (peerBundle.identityDhKey !== env.x3dhHeader.senderIdentityDhKey) {
            throw new Error("Sender identity key does not match bonded peer bundle");
          }
        }

        let consumedOpkId = null;
        session = respondX3dhSession({
          myIdentityBundle: localIdentity,
          consumeOneTimePreKey: (opkId) => {
            consumedOpkId = opkId;
          },
          x3dhHeader: env.x3dhHeader,
          firstRatchetPublicKey: env.ratchetPublicKey,
          keyEpoch: env.keyEpoch,
          sessionId: env.sessionId,
        });

        if (consumedOpkId !== null && localIdentity.oneTimePreKeys?.[String(consumedOpkId)]) {
          delete localIdentity.oneTimePreKeys[String(consumedOpkId)];
          identityDirty = true;
        }
      }

      const { nextState, payload } = await ratchetDecrypt({
        sessionState: session,
        envelope: env,
        recipientId: String(userId),
      });

      convState.sessionsById = trimSessions({
        ...(convState.sessionsById || {}),
        [nextState.sessionId]: nextState,
      });

      if (
        !convState.activeSendSessionId ||
        nextState.keyEpoch >= (convState.keyEpoch || 1)
      ) {
        const currentActive = convState.sessionsById[convState.activeSendSessionId];
        const shouldSwitch =
          !currentActive ||
          nextState.keyEpoch > currentActive.keyEpoch ||
          (currentActive.role === "initiator" &&
            !currentActive.ackReceived &&
            String(userId) > String(peerId));
        if (shouldSwitch) {
          convState.activeSendSessionId = nextState.sessionId;
          convState.keyEpoch = nextState.keyEpoch;
        }
      }

      stateDirty = true;

      const decryptedRecord = {
        clientMessageId: env.clientMessageId,
        senderId: env.senderId,
        recipientId: env.recipientId,
        text: payload.text,
        createdAt: env.createdAt || payload.sentAt,
        keyEpoch: env.keyEpoch,
        decryptionStatus: "ok",
      };

      await cacheDecryptedMessage({
        userId,
        conversationId,
        clientMessageId: env.clientMessageId,
        record: decryptedRecord,
      });

      output.push({
        ...decryptedRecord,
        _id: env._id,
        deliveredAt: env.deliveredAt || null,
        readAt: env.readAt || null,
      });
    } catch (decryptError) {
      output.push({
        _id: env._id,
        clientMessageId: env.clientMessageId,
        senderId: env.senderId,
        recipientId: env.recipientId,
        text: decryptError?.message || "Could not decrypt message",
        createdAt: env.createdAt,
        keyEpoch: env.keyEpoch,
        decryptionStatus: "error",
      });
    }
  }

  if (identityDirty && localIdentity) {
    await saveIdentityRecord(localIdentity);
  }
  if (stateDirty) {
    await saveConversationState(userId, conversationId, convState);
  }

  return output;
}

export function rotateConversationKey(params) {
  return enqueueConversationTask(params.conversationId, async () => {
    const { userId, peerId, conversationId, token } = params;
    const res = await apiJson(`/api/direct-chat/conversations/${conversationId}/rotate`, {
      method: "POST",
      token,
    });

    const existing = (await getConversationState(userId, conversationId)) || {
      peerId: String(peerId),
      sessionsById: {},
    };

    await saveConversationState(userId, conversationId, {
      ...existing,
      keyEpoch: res.keyEpoch,
      activeSendSessionId: null,
    });

    return res;
  });
}

export async function clearDeviceE2eeData(userId) {
  await wipeUserKeystore(userId);
}
