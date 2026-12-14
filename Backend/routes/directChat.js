const express = require("express");
const fetchuser = require("../middleware/fetchuser");
const User = require("../models/user");
const UserKeyBundle = require("../models/UserKeyBundle");
const DirectConversation = require("../models/DirectConversation");
const EncryptedMessage = require("../models/EncryptedMessage");
const {
  formatEncryptedEnvelope,
  getOrCreateBondedConversation,
  persistAndEmitEncryptedMessage,
  verifyConversationAccess,
} = require("../services/directChatService");
const { assertNoForbiddenKeys, makePairKey } = require("../utils/e2eeValidation");

const router = express.Router();

// List all mutually bonded users paired with conversation metadata (zero plaintext)
router.get("/conversations", fetchuser, async (req, res) => {
  try {
    const currentUser = await User.findById(req.user.id).select("bonds");
    if (!currentUser) {
      return res.status(404).json({ error: "User not found" });
    }

    const bondIds = (currentUser.bonds || []).map((id) => id.toString());
    if (bondIds.length === 0) {
      return res.json({ conversations: [] });
    }

    const pairKeys = bondIds.map((peerId) => makePairKey(req.user.id, peerId));

    const [peers, existingConversations, peerBundles, unreadAgg] = await Promise.all([
      User.find({ _id: { $in: bondIds } }).select("username bio profilePic bonds"),
      DirectConversation.find({ pairKey: { $in: pairKeys } }),
      UserKeyBundle.find({ user: { $in: bondIds } }).select(
        "user keyFingerprint keyVersion updatedAt",
      ),
      EncryptedMessage.aggregate([
        {
          $match: {
            recipient: currentUser._id,
            readAt: null,
          },
        },
        {
          $group: {
            _id: "$conversation",
            unreadCount: { $sum: 1 },
          },
        },
      ]),
    ]);

    const convByPair = new Map(existingConversations.map((c) => [c.pairKey, c]));
    const bundleByUser = new Map(peerBundles.map((b) => [b.user.toString(), b]));
    const unreadByConv = new Map(unreadAgg.map((u) => [u._id.toString(), u.unreadCount]));
    const myIdStr = req.user.id.toString();

    const list = peers
      .filter((peer) => (peer.bonds || []).some((id) => id.toString() === myIdStr))
      .map((peer) => {
        const peerIdStr = peer._id.toString();
        const pairKey = makePairKey(myIdStr, peerIdStr);
        const conv = convByPair.get(pairKey);
        const bundle = bundleByUser.get(peerIdStr);
        const convId = conv?._id?.toString() || null;

        return {
          conversationId: convId,
          keyEpoch: conv?.keyEpoch || 1,
          bondScore: conv?.bondScore || 0,
          messageCount: conv?.messageCount || 0,
          lastMessageAt: conv?.lastMessageAt || null,
          lastMessageSenderId: conv?.lastMessageSender?.toString() || null,
          unreadCount: convId ? unreadByConv.get(convId) || 0 : 0,
          peer: {
            _id: peerIdStr,
            username: peer.username,
            bio: peer.bio || "",
            profilePic: peer.profilePic || "",
            hasKeyBundle: Boolean(bundle),
            keyFingerprint: bundle?.keyFingerprint || null,
            keyVersion: bundle?.keyVersion || null,
          },
        };
      })
      .sort((a, b) => {
        const timeA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
        const timeB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
        if (timeB !== timeA) return timeB - timeA;
        return a.peer.username.localeCompare(b.peer.username);
      });

    return res.json({ conversations: list });
  } catch (error) {
    console.error("List bonded conversations error:", error.message);
    return res.status(500).json({ error: "Could not load bonded conversations" });
  }
});

// Get unread count across bonded conversations for navbar badge
router.get("/unread-count", fetchuser, async (req, res) => {
  try {
    const unreadCount = await EncryptedMessage.countDocuments({
      recipient: req.user.id,
      readAt: null,
    });
    return res.json({ unreadCount });
  } catch (error) {
    console.error("Unread direct message count error:", error.message);
    return res.status(500).json({ error: "Could not load unread message count" });
  }
});

// Get or initialize a bonded 1-to-1 conversation
router.post("/conversations/:peerId", fetchuser, async (req, res) => {
  try {
    const clean = assertNoForbiddenKeys(req.body);
    if (!clean.ok) {
      return res.status(400).json({ error: clean.error });
    }

    const result = await getOrCreateBondedConversation(req.user.id, req.params.peerId);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    const peerBundle = await UserKeyBundle.findOne({ user: req.params.peerId }).select(
      "keyFingerprint keyVersion",
    );

    return res.json({
      conversation: {
        conversationId: result.conversation._id.toString(),
        keyEpoch: result.conversation.keyEpoch,
        bondScore: result.conversation.bondScore || 0,
        messageCount: result.conversation.messageCount || 0,
        lastMessageAt: result.conversation.lastMessageAt,
        peer: {
          _id: result.peerUser._id.toString(),
          username: result.peerUser.username,
          bio: result.peerUser.bio || "",
          profilePic: result.peerUser.profilePic || "",
          hasKeyBundle: Boolean(peerBundle),
          keyFingerprint: peerBundle?.keyFingerprint || null,
          keyVersion: peerBundle?.keyVersion || null,
        },
      },
    });
  } catch (error) {
    console.error("Init conversation error:", error.message);
    return res.status(500).json({ error: "Could not initialize bonded conversation" });
  }
});

// Fetch encrypted message envelopes for a bonded conversation
router.get("/conversations/:conversationId/messages", fetchuser, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const access = await verifyConversationAccess(req.user.id, conversationId);
    if (!access.ok) {
      return res.status(access.status).json({ error: access.error });
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200);
    const messages = await EncryptedMessage.find({ conversation: conversationId })
      .sort({ createdAt: 1 })
      .limit(limit);

    return res.json({
      conversationId,
      keyEpoch: access.conversation.keyEpoch,
      bondScore: access.conversation.bondScore || 0,
      messageCount: access.conversation.messageCount || 0,
      messages: messages.map(formatEncryptedEnvelope),
    });
  } catch (error) {
    console.error("Fetch encrypted messages error:", error.message);
    return res.status(500).json({ error: "Could not fetch conversation messages" });
  }
});

// Send an encrypted message envelope over REST (stores ciphertext only and emits over Socket.IO)
router.post("/conversations/:conversationId/messages", fetchuser, async (req, res) => {
  try {
    const io = req.app.get("directIo");
    const result = await persistAndEmitEncryptedMessage({
      senderId: req.user.id,
      conversationId: req.params.conversationId,
      payload: req.body,
      io,
    });

    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    return res.status(result.status).json({
      success: true,
      duplicate: result.duplicate,
      message: result.envelope,
    });
  } catch (error) {
    console.error("Send encrypted message error:", error.message);
    return res.status(500).json({ error: "Could not deliver encrypted message" });
  }
});

// Mark incoming encrypted messages in a conversation as read
router.post("/conversations/:conversationId/read", fetchuser, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const access = await verifyConversationAccess(req.user.id, conversationId);
    if (!access.ok) {
      return res.status(access.status).json({ error: access.error });
    }

    const readAt = new Date();
    const updateResult = await EncryptedMessage.updateMany(
      {
        conversation: conversationId,
        recipient: req.user.id,
        readAt: null,
      },
      { $set: { readAt } },
    );

    const io = req.app.get("directIo");
    if (io && updateResult.modifiedCount > 0) {
      io.to(`user:${access.peerId}`).emit("direct:read", {
        conversationId,
        readerId: req.user.id.toString(),
        readAt,
      });
    }

    return res.json({ success: true, markedRead: updateResult.modifiedCount });
  } catch (error) {
    console.error("Mark direct messages read error:", error.message);
    return res.status(500).json({ error: "Could not mark messages read" });
  }
});

// Explicitly rotate the conversation key epoch (forces fresh X3DH + Double Ratchet session)
router.post("/conversations/:conversationId/rotate", fetchuser, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const access = await verifyConversationAccess(req.user.id, conversationId);
    if (!access.ok) {
      return res.status(access.status).json({ error: access.error });
    }

    const updated = await DirectConversation.findByIdAndUpdate(
      conversationId,
      { $inc: { keyEpoch: 1 } },
      { new: true },
    );

    const eventPayload = {
      conversationId,
      keyEpoch: updated.keyEpoch,
      rotatedBy: req.user.id.toString(),
      rotatedAt: new Date(),
    };

    const io = req.app.get("directIo");
    if (io) {
      io.to(`user:${access.peerId}`).emit("direct:key-rotated", eventPayload);
      io.to(`user:${req.user.id.toString()}`).emit("direct:key-rotated", eventPayload);
    }

    return res.json({ success: true, ...eventPayload });
  } catch (error) {
    console.error("Rotate conversation key error:", error.message);
    return res.status(500).json({ error: "Could not rotate conversation key" });
  }
});

module.exports = router;
