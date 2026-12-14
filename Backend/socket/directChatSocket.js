const jwt = require("jsonwebtoken");
const {
  persistAndEmitEncryptedMessage,
  verifyConversationAccess,
} = require("../services/directChatService");
const { assertNoForbiddenKeys } = require("../utils/e2eeValidation");

/**
 * Sets up the dedicated `/direct` Socket.IO namespace with mandatory JWT
 * authentication, mutual-bond authorization, and zero-plaintext delivery.
 */
function setupDirectChatSocket(io) {
  const directIo = io.of("/direct");

  directIo.use((socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.["auth-token"];

    if (!token || typeof token !== "string") {
      return next(new Error("Authentication required"));
    }

    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      const userId = payload?.user?.id;
      if (!userId) {
        return next(new Error("Invalid authentication token"));
      }
      socket.data.userId = userId.toString();
      return next();
    } catch {
      return next(new Error("Invalid authentication token"));
    }
  });

  directIo.on("connection", (socket) => {
    const userId = socket.data.userId;
    socket.join(`user:${userId}`);

    socket.on("direct:send", async (data, ack) => {
      try {
        const clean = assertNoForbiddenKeys(data);
        if (!clean.ok) {
          if (typeof ack === "function") ack({ ok: false, error: clean.error });
          return;
        }

        const conversationId = data?.conversationId;
        const envelopePayload = data?.envelope || data;

        const result = await persistAndEmitEncryptedMessage({
          senderId: userId,
          conversationId,
          payload: envelopePayload,
          io: directIo,
        });

        if (!result.ok) {
          if (typeof ack === "function") ack({ ok: false, error: result.error, status: result.status });
          return;
        }

        if (typeof ack === "function") {
          ack({
            ok: true,
            duplicate: result.duplicate,
            message: result.envelope,
          });
        }
      } catch (error) {
        console.error("Socket direct:send error:", error.message);
        if (typeof ack === "function") {
          ack({ ok: false, error: "Could not deliver encrypted message" });
        }
      }
    });

    socket.on("direct:typing", async (data) => {
      try {
        if (!data || typeof data !== "object" || !data.conversationId) return;
        const access = await verifyConversationAccess(userId, data.conversationId);
        if (!access.ok) return;

        directIo.to(`user:${access.peerId}`).emit("direct:typing", {
          conversationId: data.conversationId.toString(),
          senderId: userId,
          isTyping: Boolean(data.isTyping),
        });
      } catch {
        // Ignore transient typing indicator errors
      }
    });
  });

  return directIo;
}

module.exports = setupDirectChatSocket;
