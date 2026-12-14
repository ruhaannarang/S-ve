const mongoose = require("mongoose");
const DirectConversation = require("../models/DirectConversation");
const EncryptedMessage = require("../models/EncryptedMessage");
const {
  assertNoForbiddenKeys,
  isBase64ByteLength,
  makePairKey,
  verifyMutualBond,
} = require("../utils/e2eeValidation");

const MAX_CIPHERTEXT_BYTES = 65536;

function formatEncryptedEnvelope(doc) {
  return {
    _id: doc._id.toString(),
    conversationId: doc.conversation.toString(),
    senderId: doc.sender.toString(),
    recipientId: doc.recipient.toString(),
    clientMessageId: doc.clientMessageId,
    version: doc.version || 1,
    sessionId: doc.sessionId,
    keyEpoch: doc.keyEpoch || 1,
    ratchetPublicKey: doc.ratchetPublicKey,
    messageNumber: doc.messageNumber,
    previousChainLength: doc.previousChainLength || 0,
    x3dhHeader: doc.x3dhHeader?.senderEphemeralKey ? doc.x3dhHeader : null,
    ciphertext: doc.ciphertext,
    iv: doc.iv,
    senderKeyFingerprint: doc.senderKeyFingerprint,
    deliveredAt: doc.deliveredAt || null,
    readAt: doc.readAt || null,
    createdAt: doc.createdAt,
  };
}

/**
 * Computes how much a newly sent encrypted message advances a pair's Bond Score,
 * using metadata only (zero plaintext access):
 * +1 base per message, +1 reply bonus for back-and-forth exchanges,
 * and +3 once per UTC day for keeping the bond active.
 */
function computeBondScoreDelta({ lastMessageSender, lastScoreDay, senderId, now = new Date() }) {
  const todayKey = now.toISOString().slice(0, 10);
  let delta = 1;
  if (lastMessageSender && lastMessageSender.toString() !== senderId.toString()) {
    delta += 1;
  }
  if (lastScoreDay !== todayKey) {
    delta += 3;
  }
  return { delta, todayKey };
}

async function getBondScoresForUser(userId, peerIds) {
  const myId = userId.toString();
  const uniquePeers = Array.from(new Set((peerIds || []).map((id) => id.toString()))).filter(
    (id) => id && id !== myId,
  );
  if (uniquePeers.length === 0) return new Map();

  const pairToPeer = new Map();
  for (const peerId of uniquePeers) {
    pairToPeer.set(makePairKey(myId, peerId), peerId);
  }

  const convs = await DirectConversation.find({
    pairKey: { $in: Array.from(pairToPeer.keys()) },
  }).select("pairKey bondScore messageCount");

  const result = new Map();
  for (const conv of convs || []) {
    const peerId = pairToPeer.get(conv.pairKey);
    if (peerId) {
      result.set(peerId, {
        bondScore: conv.bondScore || 0,
        messageCount: conv.messageCount || 0,
      });
    }
  }
  return result;
}

async function getOrCreateBondedConversation(currentUserId, peerUserId) {
  const bondCheck = await verifyMutualBond(currentUserId, peerUserId);
  if (!bondCheck.ok) {
    return bondCheck;
  }

  const pairKey = makePairKey(currentUserId, peerUserId);
  const participants = [currentUserId.toString(), peerUserId.toString()]
    .sort()
    .map((id) => new mongoose.Types.ObjectId(id));

  let conversation = await DirectConversation.findOne({ pairKey });
  if (!conversation) {
    try {
      conversation = await DirectConversation.create({
        pairKey,
        participants,
        keyEpoch: 1,
      });
    } catch (error) {
      if (error?.code === 11000) {
        conversation = await DirectConversation.findOne({ pairKey });
      } else {
        throw error;
      }
    }
  }

  return {
    ok: true,
    conversation,
    currentUser: bondCheck.currentUser,
    peerUser: bondCheck.peerUser,
  };
}

function validateEncryptedPayload(payload) {
  const clean = assertNoForbiddenKeys(payload);
  if (!clean.ok) {
    return { ok: false, status: 400, error: clean.error };
  }

  if (!payload || typeof payload !== "object") {
    return { ok: false, status: 400, error: "Invalid encrypted message payload" };
  }

  const {
    clientMessageId,
    version,
    sessionId,
    keyEpoch,
    ratchetPublicKey,
    messageNumber,
    previousChainLength,
    x3dhHeader,
    ciphertext,
    iv,
    senderKeyFingerprint,
  } = payload;

  if (typeof clientMessageId !== "string" || clientMessageId.trim().length < 4 || clientMessageId.length > 128) {
    return { ok: false, status: 400, error: "Invalid clientMessageId" };
  }
  if (typeof sessionId !== "string" || sessionId.trim().length < 8 || sessionId.length > 128) {
    return { ok: false, status: 400, error: "Invalid sessionId" };
  }
  if (version !== undefined && version !== 1) {
    return { ok: false, status: 400, error: "Unsupported E2EE envelope version" };
  }
  if (!Number.isInteger(keyEpoch) || keyEpoch < 1) {
    return { ok: false, status: 400, error: "Invalid keyEpoch" };
  }
  if (!isBase64ByteLength(ratchetPublicKey, 32)) {
    return { ok: false, status: 400, error: "Invalid ratchetPublicKey (expected 32-byte X25519 key)" };
  }
  if (!Number.isInteger(messageNumber) || messageNumber < 0) {
    return { ok: false, status: 400, error: "Invalid messageNumber" };
  }
  if (previousChainLength !== undefined && (!Number.isInteger(previousChainLength) || previousChainLength < 0)) {
    return { ok: false, status: 400, error: "Invalid previousChainLength" };
  }
  if (!isBase64ByteLength(iv, 12)) {
    return { ok: false, status: 400, error: "Invalid AES-GCM IV (expected 12 bytes)" };
  }
  if (!isBase64ByteLength(ciphertext, 16, MAX_CIPHERTEXT_BYTES)) {
    return { ok: false, status: 400, error: "Invalid ciphertext payload (must include AES-GCM auth tag)" };
  }
  if (typeof senderKeyFingerprint !== "string" || !/^[0-9a-f]{32,128}$/i.test(senderKeyFingerprint.trim())) {
    return { ok: false, status: 400, error: "Invalid senderKeyFingerprint" };
  }

  let validatedX3dh = undefined;
  if (x3dhHeader !== null && x3dhHeader !== undefined) {
    if (typeof x3dhHeader !== "object") {
      return { ok: false, status: 400, error: "Invalid x3dhHeader" };
    }
    if (
      !isBase64ByteLength(x3dhHeader.senderIdentityDhKey, 32) ||
      !isBase64ByteLength(x3dhHeader.senderIdentitySigningKey, 32) ||
      !isBase64ByteLength(x3dhHeader.senderEphemeralKey, 32) ||
      !Number.isInteger(x3dhHeader.recipientSignedPreKeyId) ||
      x3dhHeader.recipientSignedPreKeyId < 0
    ) {
      return { ok: false, status: 400, error: "Invalid X3DH handshake header fields" };
    }
    if (
      x3dhHeader.recipientOneTimePreKeyId !== undefined &&
      x3dhHeader.recipientOneTimePreKeyId !== null &&
      (!Number.isInteger(x3dhHeader.recipientOneTimePreKeyId) || x3dhHeader.recipientOneTimePreKeyId < 0)
    ) {
      return { ok: false, status: 400, error: "Invalid recipientOneTimePreKeyId" };
    }
    validatedX3dh = {
      senderIdentityDhKey: x3dhHeader.senderIdentityDhKey.trim(),
      senderIdentitySigningKey: x3dhHeader.senderIdentitySigningKey.trim(),
      senderEphemeralKey: x3dhHeader.senderEphemeralKey.trim(),
      recipientSignedPreKeyId: x3dhHeader.recipientSignedPreKeyId,
      recipientOneTimePreKeyId:
        x3dhHeader.recipientOneTimePreKeyId === undefined ? null : x3dhHeader.recipientOneTimePreKeyId,
    };
  }

  return {
    ok: true,
    normalized: {
      clientMessageId: clientMessageId.trim(),
      version: 1,
      sessionId: sessionId.trim(),
      keyEpoch,
      ratchetPublicKey: ratchetPublicKey.trim(),
      messageNumber,
      previousChainLength: previousChainLength ?? 0,
      x3dhHeader: validatedX3dh,
      ciphertext: ciphertext.trim(),
      iv: iv.trim(),
      senderKeyFingerprint: senderKeyFingerprint.trim().toLowerCase(),
    },
  };
}

async function verifyConversationAccess(userId, conversationId) {
  if (!mongoose.Types.ObjectId.isValid(conversationId)) {
    return { ok: false, status: 400, error: "Invalid conversation ID" };
  }

  const conversation = await DirectConversation.findById(conversationId);
  if (!conversation) {
    return { ok: false, status: 404, error: "Conversation not found" };
  }

  const userStr = userId.toString();
  const participantIds = (conversation.participants || []).map((p) => p.toString());
  if (!participantIds.includes(userStr)) {
    return { ok: false, status: 403, error: "You are not a participant in this conversation" };
  }

  const peerId = participantIds.find((id) => id !== userStr);
  const bondCheck = await verifyMutualBond(userStr, peerId);
  if (!bondCheck.ok) {
    return bondCheck;
  }

  return {
    ok: true,
    conversation,
    peerId,
    currentUser: bondCheck.currentUser,
    peerUser: bondCheck.peerUser,
  };
}

async function persistAndEmitEncryptedMessage({ senderId, conversationId, payload, io }) {
  const access = await verifyConversationAccess(senderId, conversationId);
  if (!access.ok) {
    return access;
  }

  const validation = validateEncryptedPayload(payload);
  if (!validation.ok) {
    return validation;
  }

  const existing = await EncryptedMessage.findOne({
    conversation: conversationId,
    clientMessageId: validation.normalized.clientMessageId,
  });
  if (existing) {
    if (existing.sender.toString() !== senderId.toString()) {
      return { ok: false, status: 403, error: "Duplicate clientMessageId collision" };
    }
    return {
      ok: true,
      status: 200,
      duplicate: true,
      envelope: formatEncryptedEnvelope(existing),
      bondScore: access.conversation.bondScore || 0,
      messageCount: access.conversation.messageCount || 0,
    };
  }

  const recipientRoom = `user:${access.peerId}`;
  const roomMap = io?.adapter?.rooms || io?.sockets?.adapter?.rooms;
  const recipientOnline = Boolean(roomMap?.get(recipientRoom)?.size);

  let saved;
  try {
    saved = await EncryptedMessage.create({
      conversation: conversationId,
      sender: senderId,
      recipient: access.peerId,
      ...validation.normalized,
      deliveredAt: recipientOnline ? new Date() : null,
    });
  } catch (error) {
    if (error?.code === 11000) {
      const raced = await EncryptedMessage.findOne({
        conversation: conversationId,
        clientMessageId: validation.normalized.clientMessageId,
      });
      if (raced && raced.sender.toString() === senderId.toString()) {
        return {
          ok: true,
          status: 200,
          duplicate: true,
          envelope: formatEncryptedEnvelope(raced),
          bondScore: access.conversation.bondScore || 0,
          messageCount: access.conversation.messageCount || 0,
        };
      }
    }
    throw error;
  }

  const { delta, todayKey } = computeBondScoreDelta({
    lastMessageSender: access.conversation.lastMessageSender,
    lastScoreDay: access.conversation.lastScoreDay,
    senderId,
    now: saved.createdAt || new Date(),
  });

  const updatedConv = await DirectConversation.findByIdAndUpdate(
    conversationId,
    {
      $inc: { bondScore: delta, messageCount: 1 },
      $set: {
        lastMessageAt: saved.createdAt,
        lastMessageSender: senderId,
        lastScoreDay: todayKey,
      },
    },
    { new: true },
  );

  const bondScore = updatedConv?.bondScore ?? (access.conversation.bondScore || 0) + delta;
  const messageCount = updatedConv?.messageCount ?? (access.conversation.messageCount || 0) + 1;

  const envelope = {
    ...formatEncryptedEnvelope(saved),
    bondScore,
    messageCount,
  };

  if (io) {
    io.to(recipientRoom).emit("direct:message", envelope);
    io.to(`user:${senderId.toString()}`).emit("direct:message", envelope);
  }

  return { ok: true, status: 201, duplicate: false, envelope, bondScore, messageCount };
}

module.exports = {
  formatEncryptedEnvelope,
  computeBondScoreDelta,
  getBondScoresForUser,
  getOrCreateBondedConversation,
  validateEncryptedPayload,
  verifyConversationAccess,
  persistAndEmitEncryptedMessage,
};
