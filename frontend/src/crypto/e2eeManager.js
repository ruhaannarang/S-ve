import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api.js";
import {
  cacheDecryptedMessage,
  clearUserSessions,
  getCachedMessagesMap,
  getConversationState,
  getIdentityRecord,
  getPeerTrust,
  getPendingOutgoingList,
  removePendingOutgoing,
  saveConversationState,
  saveIdentityRecord,
  savePeerTrust,
  savePendingOutgoingEncrypted,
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
const keySetupQueues = new Map();

function enqueueConversationTask(conversationId, task) {
  const key = String(conversationId);
  const previous = conversationQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  const settled = next.catch(() => {}).finally(() => {
    if (conversationQueues.get(key) === settled) {
      conversationQueues.delete(key);
    }
  });
  conversationQueues.set(key, settled);
  return next;
}

function enqueueKeySetup(userId, task) {
  const key = String(userId);
  const previous = keySetupQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  const settled = next.catch(() => {}).finally(() => {
    if (keySetupQueues.get(key) === settled) {
      keySetupQueues.delete(key);
    }
  });
  keySetupQueues.set(key, settled);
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

async function rotateConversationKeyInternal({ userId, peerId, conversationId, token }) {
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
}

async function rotateAllConversations(userId, token) {
  try {
    const data = await apiJson("/api/direct-chat/conversations", { token });
    const list = Array.isArray(data?.conversations) ? data.conversations : [];
    const targets = list.filter((c) => c?.conversationId);
    await Promise.allSettled(
      targets.map((conv) =>
        enqueueConversationTask(conv.conversationId, () =>
          rotateConversationKeyInternal({
            userId,
            peerId: conv.peer._id,
            conversationId: conv.conversationId,
            token,
          }),
        ),
      ),
    );
  } catch {
    // Non-blocking best-effort rotation across active threads
  }
}

async function createFreshKeysAndPublish(userId, token, { minSpkId = 1 } = {}) {
  const identityDh = generateX25519KeyPair();
  const identitySigning = generateEd25519KeyPair();
  const spkId = Math.max(1, Number(minSpkId) || 1);
  const spkPair = generateX25519KeyPair();
  const spkSignature = signSignedPreKey(identitySigning.secretKey, spkId, spkPair.publicKey);
  const { opksMap, publicBatch, nextKeyId } = createPreKeyBatch(1, INITIAL_OPK_BATCH);
  const fingerprint = computeKeyFingerprint(identityDh.publicKey, identitySigning.publicKey);

  const identityRecord = {
    userId: String(userId),
    identityDh,
    identitySigning,
    fingerprint,
    activeSpkId: spkId,
    signedPreKeys: [
      {
        keyId: spkId,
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

  await clearUserSessions(userId);
  await saveIdentityRecord(identityRecord);
  return { status: "ready", identity: identityRecord, hasBackup: false };
}

export function generateAndPublishFreshIdentity(userId, token) {
  return enqueueKeySetup(userId, () => createFreshKeysAndPublish(userId, token));
}

async function syncMatchingLocalIdentity(userId, localIdentity, serverStatus, token) {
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
    const serverSpkId = Number(serverStatus.bundle?.signedPreKey?.keyId) || 0;
    const nextSpkId = Math.max(updatedRecord.activeSpkId || 1, serverSpkId) + 1;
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

  return updatedRecord;
}

function hasMatchingIdentity(localIdentity, serverStatus) {
  if (!localIdentity?.identityDh?.secretKey || !localIdentity?.identitySigning?.secretKey) {
    return false;
  }
  if (!serverStatus.hasBundle) return true;
  if (
    serverStatus.bundle?.identityDhKey &&
    serverStatus.bundle.identityDhKey !== localIdentity.identityDh.publicKey
  ) {
    return false;
  }
  if (
    serverStatus.bundle?.identitySigningKey &&
    serverStatus.bundle.identitySigningKey !== localIdentity.identitySigning.publicKey
  ) {
    return false;
  }
  return true;
}

/**
 * Ensures device keys are available for a saved session token without overwriting
 * any existing server backup when local keys are missing or mismatched.
 */
export function ensureLocalIdentity(userId, token) {
  return enqueueKeySetup(userId, async () => {
    const localIdentity = await getIdentityRecord(userId);
    const serverStatus = await apiJson("/api/e2ee/keys/me", { token });

    if (hasMatchingIdentity(localIdentity, serverStatus)) {
      const updatedRecord = await syncMatchingLocalIdentity(
        userId,
        localIdentity,
        serverStatus,
        token,
      );
      return {
        status: "ready",
        identity: updatedRecord,
        hasBackup: Boolean(serverStatus.hasBackup),
      };
    }

    if (serverStatus.hasBackup) {
      return {
        status: "needs_login",
        identity: null,
        hasBackup: true,
        serverFingerprint: serverStatus.bundle?.keyFingerprint || null,
      };
    }

    const minSpkId = (Number(serverStatus.bundle?.signedPreKey?.keyId) || 0) + 1;
    const created = await createFreshKeysAndPublish(userId, token, { minSpkId });
    await rotateAllConversations(userId, token);
    return { ...created, hasBackup: false };
  });
}

async function saveEncryptedKeyBackup(userId, passphrase, identityRecord, token) {
  if (!passphrase || typeof passphrase !== "string") return { success: false };
  const encryptedBackup = await encryptKeyBackupBlob(passphrase, userId, identityRecord);
  await apiJson("/api/e2ee/keys/backup", {
    method: "PUT",
    token,
    body: encryptedBackup,
  });
  return { success: true };
}

export async function createEncryptedKeyBackup(userId, passphrase, token) {
  const localIdentity = await getIdentityRecord(userId);
  if (!localIdentity) {
    throw new Error("Initialize your local E2EE keys before creating a backup");
  }
  return saveEncryptedKeyBackup(userId, passphrase, localIdentity, token);
}

/**
 * Automatically sets up E2EE keys silently right after login or signup using the
 * account password:
 * - If matching keys exist on this device: syncs them and refreshes the encrypted backup.
 * - If no matching keys exist and a server backup exists: decrypts it locally,
 *   publishes a fresh signed prekey + replaces OPKs, saves locally, refreshes the backup,
 *   and rotates every conversation's key epoch.
 * - If backup decryption fails due to wrong/old password, creates fresh keys + backup + rotates epochs.
 * - Never creates fresh keys on a network error.
 */
export function setupKeysOnAuth({ userId, password, token }) {
  return enqueueKeySetup(userId, async () => {
    const localIdentity = await getIdentityRecord(userId);
    const serverStatus = await apiJson("/api/e2ee/keys/me", { token });

    if (hasMatchingIdentity(localIdentity, serverStatus)) {
      const synced = await syncMatchingLocalIdentity(
        userId,
        localIdentity,
        serverStatus,
        token,
      );
      await saveEncryptedKeyBackup(userId, password, synced, token);
      return { status: "ready", identity: synced, hasBackup: true };
    }

    const serverSpkId = Number(serverStatus.bundle?.signedPreKey?.keyId) || 0;

    if (serverStatus.hasBackup) {
      let backupRes;
      try {
        backupRes = await apiJson("/api/e2ee/keys/backup", { token });
      } catch (err) {
        if (err?.status !== 404) {
          throw err;
        }
        backupRes = null;
      }

      if (backupRes?.backup) {
        let restored = null;
        let decryptFailed = false;
        try {
          restored = await decryptKeyBackupBlob(password, userId, backupRes.backup);
          if (!restored?.identityDh?.secretKey || !restored?.identitySigning?.secretKey) {
            decryptFailed = true;
          }
        } catch {
          decryptFailed = true;
        }

        if (!decryptFailed && restored) {
          const nextSpkId =
            Math.max(Number(restored.activeSpkId) || 0, serverSpkId, 1) + 1;
          const spkPair = generateX25519KeyPair();
          const spkSignature = signSignedPreKey(
            restored.identitySigning.secretKey,
            nextSpkId,
            spkPair.publicKey,
          );
          const opkStartId = Math.max(Number(restored.nextPreKeyId) || 1, 1);
          const batch = createPreKeyBatch(opkStartId, INITIAL_OPK_BATCH);

          const restoredRecord = {
            userId: String(userId),
            identityDh: restored.identityDh,
            identitySigning: restored.identitySigning,
            fingerprint: computeKeyFingerprint(
              restored.identityDh.publicKey,
              restored.identitySigning.publicKey,
            ),
            activeSpkId: nextSpkId,
            signedPreKeys: [
              ...(restored.signedPreKeys || []).slice(-4),
              {
                keyId: nextSpkId,
                ...spkPair,
                signature: spkSignature,
                createdAt: Date.now(),
              },
            ],
            oneTimePreKeys: batch.opksMap,
            nextPreKeyId: batch.nextKeyId,
          };

          await apiJson("/api/e2ee/keys/bundle", {
            method: "PUT",
            token,
            body: {
              ...buildPublicBundlePayload(restoredRecord, batch.publicBatch),
              replaceOpks: true,
            },
          });

          await clearUserSessions(userId);
          await saveIdentityRecord(restoredRecord);
          await saveEncryptedKeyBackup(userId, password, restoredRecord, token);
          await rotateAllConversations(userId, token);

          return {
            status: "ready",
            restored: true,
            identity: restoredRecord,
            hasBackup: true,
          };
        }
      }
    }

    const created = await createFreshKeysAndPublish(userId, token, {
      minSpkId: serverSpkId + 1,
    });
    await saveEncryptedKeyBackup(userId, password, created.identity, token);
    await rotateAllConversations(userId, token);

    return {
      status: "ready",
      restored: false,
      identity: created.identity,
      hasBackup: true,
    };
  });
}

export async function restoreKeyBackupFromServer(userId, passphrase, token) {
  return setupKeysOnAuth({ userId, password: passphrase, token });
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
    throw new Error("Could not verify recipient identity");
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

async function sendEncryptedMessageCore({
  userId,
  peerId,
  conversationId,
  keyEpoch,
  plaintext,
  token,
  emitOverSocket,
  existingClientMessageId = null,
  existingCreatedAt = null,
}) {
  const localIdentity = await getIdentityRecord(userId);
  if (!localIdentity) {
    throw new Error("Please log in again to send messages");
  }

  const clientMessageId =
    existingClientMessageId ||
    globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const createdAt = existingCreatedAt || new Date().toISOString();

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
    let peerBundle;
    try {
      peerBundle = await apiJson(`/api/e2ee/keys/bundle/${peerId}?consume=true`, { token });
    } catch (err) {
      if (err?.status === 404) {
        if (!existingClientMessageId) {
          await savePendingOutgoingEncrypted({
            userId,
            conversationId,
            peerId,
            clientMessageId,
            plaintext,
            createdAt,
          });
        }
        return {
          _id: clientMessageId,
          clientMessageId,
          senderId: String(userId),
          recipientId: String(peerId),
          text: plaintext,
          createdAt,
          keyEpoch: keyEpoch || 1,
          pending: true,
          decryptionStatus: "pending",
        };
      }
      throw err;
    }

    await checkAndSyncPeerTrust(userId, peerId, peerBundle);
    const { sessionState } = initiateX3dhSession({
      myIdentityBundle: localIdentity,
      peerPublicBundle: peerBundle,
      keyEpoch: keyEpoch || 1,
    });
    activeSession = sessionState;
    convState.keyEpoch = keyEpoch || 1;
    convState.activeSendSessionId = sessionState.sessionId;
    convState.sessionsById = trimSessions({
      ...(convState.sessionsById || {}),
      [sessionState.sessionId]: sessionState,
    });
  }

  const { nextState, envelope } = await ratchetEncrypt({
    sessionState: activeSession,
    plaintextText: plaintext,
    conversationId,
    senderId: String(userId),
    recipientId: String(peerId),
    senderKeyFingerprint: localIdentity.fingerprint,
    clientMessageId,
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

  // Persist ratchet state, cache sent copy, and drop pending record ONLY after server acceptance
  convState.sessionsById[nextState.sessionId] = nextState;
  await saveConversationState(userId, conversationId, convState);

  await cacheDecryptedMessage({
    userId,
    conversationId,
    clientMessageId,
    record: {
      clientMessageId,
      senderId: String(userId),
      recipientId: String(peerId),
      text: plaintext,
      createdAt: savedEnvelope?.createdAt || createdAt,
      keyEpoch: envelope.keyEpoch,
      decryptionStatus: "ok",
    },
  });

  if (existingClientMessageId) {
    await removePendingOutgoing({ userId, conversationId, clientMessageId });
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
    pending: false,
    decryptionStatus: "ok",
  };
}

export function sendEncryptedMessage(params) {
  return enqueueConversationTask(params.conversationId, () => sendEncryptedMessageCore(params));
}

export async function getPendingMessagesForConversation(userId, conversationId) {
  const list = await getPendingOutgoingList(userId, conversationId);
  return list.map((item) => ({
    _id: item.clientMessageId,
    clientMessageId: item.clientMessageId,
    senderId: String(userId),
    recipientId: String(item.peerId),
    text: item.plaintext,
    createdAt: item.createdAt,
    pending: true,
    decryptionStatus: "pending",
  }));
}

export function flushPendingMessages({
  userId,
  peerId,
  conversationId,
  keyEpoch,
  token,
  emitOverSocket,
}) {
  return enqueueConversationTask(conversationId, async () => {
    const pendingList = await getPendingOutgoingList(userId, conversationId);
    if (pendingList.length === 0) return [];

    const localIdentity = await getIdentityRecord(userId);
    if (!localIdentity) return [];

    try {
      const check = await apiJson(`/api/e2ee/keys/bundle/${peerId}`, { token });
      if (!check?.hasBundle) return [];
    } catch {
      return [];
    }

    const flushed = [];
    for (const item of pendingList) {
      try {
        const sent = await sendEncryptedMessageCore({
          userId,
          peerId,
          conversationId,
          keyEpoch,
          plaintext: item.plaintext,
          token,
          emitOverSocket,
          existingClientMessageId: item.clientMessageId,
          existingCreatedAt: item.createdAt,
        });
        if (!sent.pending) {
          flushed.push(sent);
        } else {
          break;
        }
      } catch {
        break;
      }
    }

    return flushed;
  });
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
        text: "This earlier message isn’t available on this device.",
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
        text: "Please log in again to read this message.",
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
          throw new Error("unavailable");
        }

        const peerBundle = await apiJson(`/api/e2ee/keys/bundle/${peerId}`, { token }).catch(
          () => null,
        );
        if (peerBundle?.hasBundle) {
          await checkAndSyncPeerTrust(userId, peerId, peerBundle);
          if (peerBundle.identityDhKey !== env.x3dhHeader.senderIdentityDhKey) {
            throw new Error("unavailable");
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
    } catch {
      output.push({
        _id: env._id,
        clientMessageId: env.clientMessageId,
        senderId: env.senderId,
        recipientId: env.recipientId,
        text: "This message couldn’t be loaded on this device.",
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
  return enqueueConversationTask(params.conversationId, () =>
    rotateConversationKeyInternal(params),
  );
}

export async function clearConversationSendSession(userId, conversationId, keyEpoch) {
  return enqueueConversationTask(conversationId, async () => {
    const existing = await getConversationState(userId, conversationId);
    if (!existing) return;
    await saveConversationState(userId, conversationId, {
      ...existing,
      keyEpoch: keyEpoch || existing.keyEpoch,
      activeSendSessionId: null,
    });
  });
}

export async function clearDeviceE2eeData(userId) {
  await wipeUserKeystore(userId);
}
