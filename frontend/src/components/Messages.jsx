import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { io } from "socket.io-client";
import Nav from "./Nav";
import Avatar from "./Avatar";
import PasswordInput from "./PasswordInput";
import BondScoreBadge from "./BondScoreBadge";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import {
  clearDeviceE2eeData,
  createEncryptedKeyBackup,
  ensureLocalIdentity,
  generateAndPublishFreshIdentity,
  getPeerSafetyDetails,
  processEncryptedEnvelopes,
  restoreKeyBackupFromServer,
  rotateConversationKey,
  sendEncryptedMessage,
  setPeerVerificationStatus,
} from "../crypto/e2eeManager";

const notifyUnreadRefresh = () => {
  window.dispatchEvent(new Event("sve-direct-unread-refresh"));
};

const Messages = () => {
  const { peerId: routePeerId } = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();

  const userId = user?.user?._id;
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;

  const [identityState, setIdentityState] = useState({
    status: "loading",
    identity: null,
    hasBackup: false,
    error: "",
  });

  const [conversations, setConversations] = useState([]);
  const [convsLoading, setConvsLoading] = useState(true);
  const [convsError, setConvsError] = useState("");
  const [search, setSearch] = useState("");

  const [activeConversation, setActiveConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);

  const [safetyDetails, setSafetyDetails] = useState(null);
  const [safetyLoading, setSafetyLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(null); // "verify" | "backup" | null
  const [rotatingKey, setRotatingKey] = useState(false);

  const [recoveryPassphrase, setRecoveryPassphrase] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");

  const [backupPassphrase, setBackupPassphrase] = useState("");
  const [backupConfirm, setBackupConfirm] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState({ type: "", text: "" });

  const socketRef = useRef(null);
  const messagesEndRef = useRef(null);
  const activeConvRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const lastTypingEmitRef = useRef(0);

  useEffect(() => {
    activeConvRef.current = activeConversation;
  }, [activeConversation]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, peerTyping]);

  const initIdentity = useCallback(async () => {
    if (!userId || !token) return;
    setIdentityState((prev) => ({ ...prev, status: "loading", error: "" }));
    try {
      const res = await ensureLocalIdentity(userId, token);
      setIdentityState({
        status: res.status,
        identity: res.identity,
        hasBackup: Boolean(res.hasBackup),
        error: "",
      });
    } catch (err) {
      setIdentityState({
        status: "error",
        identity: null,
        hasBackup: false,
        error: err.message || "Could not initialize local E2EE keys",
      });
    }
  }, [userId, token]);

  useEffect(() => {
    if (userId && token) {
      initIdentity();
    } else if (!authLoading) {
      setIdentityState({ status: "idle", identity: null, hasBackup: false, error: "" });
    }
  }, [userId, token, authLoading, initIdentity]);

  const fetchConversations = useCallback(async () => {
    if (!userId || !token) {
      setConvsLoading(false);
      return;
    }
    setConvsLoading(true);
    setConvsError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/direct-chat/conversations`, {
        headers: { "auth-token": token },
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || data?.__nonJson) {
        throw new Error(getFriendlyApiError(response, data, "Could not load bonded chats"));
      }
      setConversations(Array.isArray(data.conversations) ? data.conversations : []);
    } catch (err) {
      setConvsError(err.message || "Could not load bonded conversations");
    } finally {
      setConvsLoading(false);
    }
  }, [userId, token]);

  useEffect(() => {
    if (userId && token) {
      fetchConversations();
    } else if (!authLoading) {
      setConvsLoading(false);
    }
  }, [userId, token, authLoading, fetchConversations]);

  const markConversationRead = useCallback(
    async (conversationId) => {
      if (!token || !conversationId) return;
      try {
        await fetch(`${API_BASE_URL}/api/direct-chat/conversations/${conversationId}/read`, {
          method: "POST",
          headers: { "auth-token": token },
        });
        setConversations((prev) =>
          prev.map((c) => (c.conversationId === conversationId ? { ...c, unreadCount: 0 } : c)),
        );
        notifyUnreadRefresh();
      } catch {
        // Non-blocking read marker
      }
    },
    [token],
  );

  const loadSafetyDetails = useCallback(
    async (peerId) => {
      if (!userId || !token || !peerId || identityState.status !== "ready") {
        setSafetyDetails(null);
        return;
      }
      setSafetyLoading(true);
      try {
        const info = await getPeerSafetyDetails(userId, peerId, token);
        setSafetyDetails(info);
      } catch (err) {
        setSafetyDetails({ available: false, error: err.message });
      } finally {
        setSafetyLoading(false);
      }
    },
    [userId, token, identityState.status],
  );

  const openPeerConversation = useCallback(
    async (peerId) => {
      if (!userId || !token || !peerId) return;
      setThreadLoading(true);
      setThreadError("");
      setMessages([]);
      setPeerTyping(false);

      try {
        const initRes = await fetch(`${API_BASE_URL}/api/direct-chat/conversations/${peerId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "auth-token": token },
          body: JSON.stringify({}),
        });
        const initData = await parseJsonSafe(initRes);
        if (!initRes.ok || initData?.__nonJson) {
          throw new Error(getFriendlyApiError(initRes, initData, "Could not open bonded conversation"));
        }

        const conv = initData.conversation;
        setActiveConversation(conv);
        setConversations((prev) => {
          const exists = prev.some((c) => c.peer._id === conv.peer._id);
          if (!exists) return [conv, ...prev];
          return prev.map((c) =>
            c.peer._id === conv.peer._id
              ? { ...c, conversationId: conv.conversationId, keyEpoch: conv.keyEpoch, peer: conv.peer }
              : c,
          );
        });

        const msgRes = await fetch(
          `${API_BASE_URL}/api/direct-chat/conversations/${conv.conversationId}/messages`,
          { headers: { "auth-token": token } },
        );
        const msgData = await parseJsonSafe(msgRes);
        if (!msgRes.ok || msgData?.__nonJson) {
          throw new Error(getFriendlyApiError(msgRes, msgData, "Could not load encrypted messages"));
        }

        const decrypted = await processEncryptedEnvelopes({
          userId,
          peerId: conv.peer._id,
          conversationId: conv.conversationId,
          envelopes: Array.isArray(msgData.messages) ? msgData.messages : [],
          token,
        });

        setMessages(decrypted);
        await markConversationRead(conv.conversationId);
        loadSafetyDetails(conv.peer._id);
      } catch (err) {
        setThreadError(err.message || "Could not load encrypted conversation");
      } finally {
        setThreadLoading(false);
      }
    },
    [userId, token, markConversationRead, loadSafetyDetails],
  );

  useEffect(() => {
    if (!userId || !token) return;
    if (routePeerId) {
      if (identityState.status === "ready") {
        openPeerConversation(routePeerId);
      }
    } else {
      setActiveConversation(null);
      setMessages([]);
      setSafetyDetails(null);
    }
  }, [routePeerId, userId, token, identityState.status, openPeerConversation]);

  // Authenticated Socket.IO /direct connection for real-time ciphertext delivery
  useEffect(() => {
    if (!userId || !token) return undefined;

    const directSocket = io(`${API_BASE_URL}/direct`, {
      auth: { token },
    });
    socketRef.current = directSocket;

    directSocket.on("connect", () => setSocketConnected(true));
    directSocket.on("disconnect", () => setSocketConnected(false));
    directSocket.on("connect_error", () => setSocketConnected(false));

    directSocket.on("direct:message", async (envelope) => {
      const current = activeConvRef.current;
      const isCurrentThread = current && current.conversationId === envelope.conversationId;

      setConversations((prev) =>
        prev
          .map((item) => {
            if (
              item.conversationId === envelope.conversationId ||
              item.peer._id === envelope.senderId ||
              item.peer._id === envelope.recipientId
            ) {
              const bumpUnread = !isCurrentThread && envelope.senderId !== userId;
              const nextScore =
                typeof envelope.bondScore === "number" ? envelope.bondScore : item.bondScore;
              const nextMsgCount =
                typeof envelope.messageCount === "number" ? envelope.messageCount : item.messageCount;
              return {
                ...item,
                conversationId: envelope.conversationId,
                bondScore: nextScore,
                messageCount: nextMsgCount,
                lastMessageAt: envelope.createdAt || new Date().toISOString(),
                unreadCount: bumpUnread ? (item.unreadCount || 0) + 1 : item.unreadCount,
              };
            }
            return item;
          })
          .sort((a, b) => {
            const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
            const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
            return tb - ta;
          }),
      );

      notifyUnreadRefresh();

      if (!isCurrentThread) return;

      if (typeof envelope.bondScore === "number") {
        setActiveConversation((prev) =>
          prev
            ? {
                ...prev,
                bondScore: envelope.bondScore,
                messageCount:
                  typeof envelope.messageCount === "number"
                    ? envelope.messageCount
                    : prev.messageCount,
              }
            : prev,
        );
      }

      const [decrypted] = await processEncryptedEnvelopes({
        userId,
        peerId: current.peer._id,
        conversationId: envelope.conversationId,
        envelopes: [envelope],
        token,
      });

      if (decrypted) {
        setMessages((prev) => {
          if (prev.some((m) => m.clientMessageId === decrypted.clientMessageId)) {
            return prev.map((m) =>
              m.clientMessageId === decrypted.clientMessageId ? { ...m, ...decrypted } : m,
            );
          }
          return [...prev, decrypted];
        });
      }

      if (envelope.senderId !== userId) {
        setPeerTyping(false);
        markConversationRead(envelope.conversationId);
        loadSafetyDetails(current.peer._id);
      }
    });

    directSocket.on("direct:typing", ({ conversationId, senderId, isTyping }) => {
      const current = activeConvRef.current;
      if (current && current.conversationId === conversationId && senderId !== userId) {
        setPeerTyping(Boolean(isTyping));
        clearTimeout(typingTimeoutRef.current);
        if (isTyping) {
          typingTimeoutRef.current = setTimeout(() => setPeerTyping(false), 3200);
        }
      }
    });

    directSocket.on("direct:read", ({ conversationId, readAt }) => {
      const current = activeConvRef.current;
      if (current && current.conversationId === conversationId) {
        setMessages((prev) =>
          prev.map((m) => (m.senderId === userId && !m.readAt ? { ...m, readAt } : m)),
        );
      }
    });

    directSocket.on("direct:key-rotated", ({ conversationId, keyEpoch }) => {
      setConversations((prev) =>
        prev.map((c) => (c.conversationId === conversationId ? { ...c, keyEpoch } : c)),
      );
      const current = activeConvRef.current;
      if (current && current.conversationId === conversationId) {
        setActiveConversation((prev) => (prev ? { ...prev, keyEpoch } : prev));
        setMessages((prev) => [
          ...prev,
          {
            clientMessageId: `system-rot-${keyEpoch}-${Date.now()}`,
            senderId: "system",
            text: `Session keys rotated (Epoch v${keyEpoch}). New X25519 keys will be negotiated on the next message.`,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    });

    directSocket.on("e2ee:key-updated", ({ userId: updatedPeerId, keyFingerprint, keyVersion }) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.peer._id === updatedPeerId
            ? { ...c, peer: { ...c.peer, hasKeyBundle: true, keyFingerprint, keyVersion } }
            : c,
        ),
      );
      const current = activeConvRef.current;
      if (current && current.peer._id === updatedPeerId) {
        setActiveConversation((prev) =>
          prev
            ? { ...prev, peer: { ...prev.peer, hasKeyBundle: true, keyFingerprint, keyVersion } }
            : prev,
        );
        loadSafetyDetails(updatedPeerId);
      }
    });

    return () => {
      clearTimeout(typingTimeoutRef.current);
      directSocket.disconnect();
      socketRef.current = null;
      setSocketConnected(false);
    };
  }, [userId, token, markConversationRead, loadSafetyDetails]);

  const emitSocketEnvelope = useCallback(({ conversationId, envelope }) => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 3500);
      socket.emit("direct:send", { conversationId, envelope }, (ack) => {
        clearTimeout(timer);
        if (ack?.ok && ack.message) {
          resolve(ack.message);
        } else {
          resolve(null);
        }
      });
    });
  }, []);

  const handleDraftChange = (event) => {
    const value = event.target.value;
    setDraft(value);

    const current = activeConvRef.current;
    const socket = socketRef.current;
    if (current?.conversationId && socket?.connected) {
      const now = Date.now();
      if (now - lastTypingEmitRef.current > 1200) {
        lastTypingEmitRef.current = now;
        socket.emit("direct:typing", {
          conversationId: current.conversationId,
          isTyping: Boolean(value.trim()),
        });
      }
    }
  };

  const handleSend = async (event) => {
    event.preventDefault();
    const plaintext = draft.trim();
    if (!plaintext || sending || !activeConversation || identityState.status !== "ready") return;

    setSending(true);
    setThreadError("");
    try {
      const sentMsg = await sendEncryptedMessage({
        userId,
        peerId: activeConversation.peer._id,
        conversationId: activeConversation.conversationId,
        keyEpoch: activeConversation.keyEpoch || 1,
        plaintext,
        token,
        emitOverSocket: emitSocketEnvelope,
      });

      setDraft("");
      if (socketRef.current?.connected) {
        socketRef.current.emit("direct:typing", {
          conversationId: activeConversation.conversationId,
          isTyping: false,
        });
      }

      setMessages((prev) => {
        if (prev.some((m) => m.clientMessageId === sentMsg.clientMessageId)) return prev;
        return [...prev, sentMsg];
      });

      if (typeof sentMsg.bondScore === "number") {
        setActiveConversation((prev) =>
          prev
            ? {
                ...prev,
                bondScore: sentMsg.bondScore,
                messageCount:
                  typeof sentMsg.messageCount === "number"
                    ? sentMsg.messageCount
                    : prev.messageCount,
              }
            : prev,
        );
      }

      setConversations((prev) =>
        prev.map((c) =>
          c.conversationId === activeConversation.conversationId
            ? {
                ...c,
                lastMessageAt: sentMsg.createdAt,
                bondScore:
                  typeof sentMsg.bondScore === "number" ? sentMsg.bondScore : c.bondScore,
                messageCount:
                  typeof sentMsg.messageCount === "number" ? sentMsg.messageCount : c.messageCount,
              }
            : c,
        ),
      );
      loadSafetyDetails(activeConversation.peer._id);
    } catch (err) {
      setThreadError(err.message || "Could not encrypt and send message");
    } finally {
      setSending(false);
    }
  };

  const handleRotateKey = async () => {
    if (!activeConversation?.conversationId || rotatingKey) return;
    setRotatingKey(true);
    setThreadError("");
    try {
      await rotateConversationKey({
        userId,
        peerId: activeConversation.peer._id,
        conversationId: activeConversation.conversationId,
        token,
      });
    } catch (err) {
      setThreadError(err.message || "Could not rotate conversation key");
    } finally {
      setRotatingKey(false);
    }
  };

  const handleToggleVerified = async () => {
    if (!activeConversation || !safetyDetails?.available) return;
    const nextVerified = !safetyDetails.trust?.verified;
    try {
      const updatedTrust = await setPeerVerificationStatus(
        userId,
        activeConversation.peer._id,
        nextVerified,
      );
      setSafetyDetails((prev) => (prev ? { ...prev, trust: updatedTrust } : prev));
    } catch (err) {
      setThreadError(err.message || "Could not update key verification state");
    }
  };

  const handleRestoreBackup = async (event) => {
    event.preventDefault();
    setRecoveryError("");
    setRecoveryBusy(true);
    try {
      const res = await restoreKeyBackupFromServer(userId, recoveryPassphrase, token);
      setIdentityState({
        status: res.status,
        identity: res.identity,
        hasBackup: true,
        error: "",
      });
      setRecoveryPassphrase("");
      if (routePeerId) {
        openPeerConversation(routePeerId);
      }
    } catch (err) {
      setRecoveryError(err.message || "Incorrect recovery passphrase or corrupted backup");
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleResetDeviceKeys = async () => {
    setRecoveryBusy(true);
    setRecoveryError("");
    try {
      await clearDeviceE2eeData(userId);
      const created = await generateAndPublishFreshIdentity(userId, token);
      setIdentityState({
        status: created.status,
        identity: created.identity,
        hasBackup: identityState.hasBackup,
        error: "",
      });
      if (routePeerId) {
        openPeerConversation(routePeerId);
      }
    } catch (err) {
      setRecoveryError(err.message || "Could not generate new device keys");
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleSaveBackup = async (event) => {
    event.preventDefault();
    setBackupFeedback({ type: "", text: "" });
    if (backupPassphrase.length < 8) {
      setBackupFeedback({ type: "error", text: "Passphrase must be at least 8 characters." });
      return;
    }
    if (backupPassphrase !== backupConfirm) {
      setBackupFeedback({ type: "error", text: "Passphrases do not match." });
      return;
    }

    setBackupBusy(true);
    try {
      await createEncryptedKeyBackup(userId, backupPassphrase, token);
      setIdentityState((prev) => ({ ...prev, hasBackup: true }));
      setBackupPassphrase("");
      setBackupConfirm("");
      setBackupFeedback({
        type: "success",
        text: "Encrypted key backup saved. Your passphrase never left this browser.",
      });
    } catch (err) {
      setBackupFeedback({
        type: "error",
        text: err.message || "Could not save encrypted backup.",
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.peer.username.toLowerCase().includes(q) ||
        (c.peer.bio || "").toLowerCase().includes(q),
    );
  }, [conversations, search]);

  const trust = safetyDetails?.trust;
  const peerKeyChanged = Boolean(trust?.keyChangedWarning);
  const peerVerified = Boolean(trust?.verified && !peerKeyChanged);

  return (
    <div className="app-shell">
      <Nav />
      <main className="dm-shell">
        {!authLoading && !userId ? (
          <div className="feed-state">
            <strong>Sign in to access private bonded chats</strong>
            <p>End-to-end encrypted conversations are exclusively for mutually bonded members.</p>
            <Link className="button-primary" to="/login">
              Log in
            </Link>
          </div>
        ) : (
          <div className={`dm-layout${activeConversation ? " has-active" : ""}`}>
            <aside className="dm-sidebar" aria-label="Bonded conversations">
              <div className="dm-sidebar-head">
                <div>
                  <h1>Messages</h1>
                  <p>End-to-end encrypted · Bonds only</p>
                </div>
                <button
                  type="button"
                  className={`dm-pill-btn${drawerOpen === "backup" ? " active" : ""}`}
                  onClick={() => setDrawerOpen(drawerOpen === "backup" ? null : "backup")}
                  title="Manage device encryption keys & recovery backup"
                >
                  Keys
                </button>
              </div>

              <div className="dm-search-wrap">
                <input
                  type="search"
                  className="bonds-search dm-search"
                  placeholder="Search bonded friends…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search bonded friends"
                />
              </div>

              {convsError && (
                <div className="errorbox dm-inline-err" role="alert">
                  {convsError}
                </div>
              )}

              <div className="dm-conv-list">
                {convsLoading ? (
                  <div className="dm-sidebar-empty">Loading bonded chats…</div>
                ) : filteredConversations.length === 0 ? (
                  <div className="dm-sidebar-empty">
                    <strong>No bonded friends yet</strong>
                    <p>Accept or create a bond first to start an encrypted chat.</p>
                    <Link className="button-primary" to="/bonds">
                      Find bonds
                    </Link>
                  </div>
                ) : (
                  filteredConversations.map((conv) => {
                    const isSelected = activeConversation?.peer._id === conv.peer._id;
                    return (
                      <button
                        key={conv.peer._id}
                        type="button"
                        className={`dm-conv-item${isSelected ? " active" : ""}`}
                        onClick={() => navigate(`/messages/${conv.peer._id}`)}
                      >
                        <span className="dm-conv-avatar">
                          <Avatar src={conv.peer.profilePic} name={conv.peer.username} />
                        </span>
                        <span className="dm-conv-meta">
                          <span className="dm-conv-top">
                            <strong>{conv.peer.username}</strong>
                            {conv.lastMessageAt && (
                              <span className="dm-conv-time">
                                {new Date(conv.lastMessageAt).toLocaleDateString([], {
                                  month: "short",
                                  day: "numeric",
                                })}
                              </span>
                            )}
                          </span>
                          <span className="dm-conv-sub-row">
                            <span className="dm-conv-sub">
                              {conv.peer.hasKeyBundle ? "X25519 E2EE active" : "Keys not set up yet"}
                            </span>
                            <BondScoreBadge score={conv.bondScore || 0} compact size={14} />
                          </span>
                        </span>
                        {conv.unreadCount > 0 && (
                          <span className="dm-unread-pill">{conv.unreadCount}</span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            <section className="dm-main" aria-label="Encrypted conversation">
              {identityState.status === "needs_recovery" ? (
                <div className="dm-recovery-panel">
                  <div className="dm-lock-badge">Zero-Knowledge Recovery</div>
                  <h2>Restore your E2EE keys on this device</h2>
                  <p>
                    An encrypted key backup exists for your account. Enter your recovery passphrase
                    to decrypt your private keys locally in your browser. Your passphrase never
                    leaves this device.
                  </p>
                  <form className="dm-recovery-form" onSubmit={handleRestoreBackup}>
                    <PasswordInput
                      id="e2ee-recovery-pass"
                      value={recoveryPassphrase}
                      onChange={(e) => setRecoveryPassphrase(e.target.value)}
                      placeholder="Enter your recovery passphrase"
                      required
                      disabled={recoveryBusy}
                    />
                    {recoveryError && (
                      <div className="errorbox" role="alert">
                        {recoveryError}
                      </div>
                    )}
                    <div className="dm-recovery-actions">
                      <button type="submit" className="button-primary" disabled={recoveryBusy}>
                        {recoveryBusy ? "Decrypting…" : "Restore device keys"}
                      </button>
                      <button
                        type="button"
                        className="button-outline"
                        disabled={recoveryBusy}
                        onClick={handleResetDeviceKeys}
                      >
                        Generate fresh device keys instead
                      </button>
                    </div>
                  </form>
                </div>
              ) : drawerOpen === "backup" ? (
                <div className="dm-security-panel">
                  <div className="dm-security-head">
                    <div>
                      <h2>Device keys & zero-knowledge backup</h2>
                      <p>
                        Private keys are stored only in this browser&apos;s IndexedDB and never
                        sent to S+ve servers.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="bond-btn ghost"
                      onClick={() => setDrawerOpen(null)}
                    >
                      Close
                    </button>
                  </div>

                  {identityState.identity && (
                    <div className="dm-key-box">
                      <div className="dm-key-label">Your device identity fingerprint (SHA-256)</div>
                      <code className="dm-fingerprint-code">
                        {identityState.identity.fingerprint}
                      </code>
                      <div className="dm-key-meta">
                        <span>Algorithm: X25519 + Ed25519</span>
                        <span>Cipher: HKDF-SHA-256 · AES-256-GCM</span>
                        <span>
                          Backup: {identityState.hasBackup ? "Encrypted backup saved" : "Device only"}
                        </span>
                      </div>
                    </div>
                  )}

                  <form className="dm-backup-form" onSubmit={handleSaveBackup}>
                    <h3>
                      {identityState.hasBackup
                        ? "Update encrypted recovery backup"
                        : "Back up keys for another device"}
                    </h3>
                    <p>
                      Encrypted locally with PBKDF2-SHA-256 + AES-256-GCM before upload so you can
                      restore on your phone later.
                    </p>
                    <PasswordInput
                      id="backup-pass"
                      value={backupPassphrase}
                      onChange={(e) => setBackupPassphrase(e.target.value)}
                      placeholder="Recovery passphrase (min 8 chars)"
                      required
                    />
                    <PasswordInput
                      id="backup-pass-confirm"
                      value={backupConfirm}
                      onChange={(e) => setBackupConfirm(e.target.value)}
                      placeholder="Confirm recovery passphrase"
                      required
                    />
                    {backupFeedback.text && (
                      <div
                        className={
                          backupFeedback.type === "error" ? "errorbox" : "dm-success-box"
                        }
                        role="status"
                      >
                        {backupFeedback.text}
                      </div>
                    )}
                    <div className="dm-backup-actions">
                      <button type="submit" className="button-primary" disabled={backupBusy}>
                        {backupBusy ? "Encrypting & saving…" : "Save encrypted backup"}
                      </button>
                      <button
                        type="button"
                        className="bond-btn ghost dm-danger-text"
                        onClick={handleResetDeviceKeys}
                        disabled={recoveryBusy}
                      >
                        Rotate my identity keys
                      </button>
                    </div>
                  </form>
                </div>
              ) : !activeConversation ? (
                <div className="dm-empty-thread">
                  <div className="dm-lock-badge">X25519 · HKDF-SHA-256 · AES-256-GCM</div>
                  <h2>Private bonded chat</h2>
                  <p>
                    Pick one of your bonded friends on the left to start an end-to-end encrypted
                    conversation.
                  </p>
                  {identityState.error && (
                    <div className="errorbox" role="alert">
                      {identityState.error}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <header className="dm-thread-head">
                    <div className="dm-thread-peer">
                      <button
                        type="button"
                        className="dm-back-btn"
                        onClick={() => navigate("/messages")}
                        aria-label="Back to conversations"
                      >
                        ←
                      </button>
                      <Link
                        to={`/profile/${encodeURIComponent(activeConversation.peer.username)}`}
                        className="dm-peer-avatar"
                      >
                        <Avatar
                          src={activeConversation.peer.profilePic}
                          name={activeConversation.peer.username}
                        />
                      </Link>
                      <div>
                        <div className="dm-peer-title">
                          <Link
                            to={`/profile/${encodeURIComponent(activeConversation.peer.username)}`}
                          >
                            <strong>{activeConversation.peer.username}</strong>
                          </Link>
                          <span
                            className={`dm-trust-pill${
                              peerKeyChanged
                                ? " warning"
                                : peerVerified
                                  ? " verified"
                                  : ""
                            }`}
                          >
                            {peerKeyChanged
                              ? "Key changed"
                              : peerVerified
                                ? "Verified"
                                : "E2EE locked"}
                          </span>
                        </div>
                        <div className="dm-peer-sub">
                          <span>Key epoch v{activeConversation.keyEpoch || 1}</span>
                          <span>·</span>
                          <span>{socketConnected ? "Live encrypted link" : "REST sync"}</span>
                        </div>
                      </div>
                    </div>

                    <div className="dm-thread-actions">
                      <BondScoreBadge
                        score={activeConversation.bondScore || 0}
                        showTier
                        size={17}
                      />
                      <button
                        type="button"
                        className={`dm-pill-btn${drawerOpen === "verify" ? " active" : ""}`}
                        onClick={() => {
                          const next = drawerOpen === "verify" ? null : "verify";
                          setDrawerOpen(next);
                          if (next === "verify") loadSafetyDetails(activeConversation.peer._id);
                        }}
                      >
                        Verify keys
                      </button>
                      <button
                        type="button"
                        className="dm-pill-btn"
                        onClick={handleRotateKey}
                        disabled={rotatingKey}
                        title="Rotate conversation key epoch (new X3DH + Double Ratchet session)"
                      >
                        {rotatingKey ? "Rotating…" : "Rotate key"}
                      </button>
                    </div>
                  </header>

                  {drawerOpen === "verify" && (
                    <div className="dm-verify-drawer" role="region" aria-label="Identity verification">
                      <div className="dm-verify-top">
                        <strong>Safety number with {activeConversation.peer.username}</strong>
                        <button
                          type="button"
                          className="bond-btn ghost"
                          onClick={() => setDrawerOpen(null)}
                        >
                          Done
                        </button>
                      </div>
                      {safetyLoading ? (
                        <p className="dm-verify-note">Computing safety number…</p>
                      ) : !safetyDetails?.available ? (
                        <p className="dm-verify-note">
                          {safetyDetails?.error ||
                            `${activeConversation.peer.username} must sign in once to publish their X25519/Ed25519 keys.`}
                        </p>
                      ) : (
                        <>
                          <p className="dm-verify-note">
                            Compare these 60 digits with {activeConversation.peer.username} in person
                            or over another trusted channel to guard against MITM interception.
                          </p>
                          <div className="dm-safety-grid">
                            <code>{safetyDetails.safetyNumber.formatted}</code>
                            <span className="dm-short-code">
                              Code: {safetyDetails.safetyNumber.shortCode}
                            </span>
                          </div>
                          <div className="dm-verify-actions">
                            <button
                              type="button"
                              className="bond-btn primary"
                              onClick={handleToggleVerified}
                            >
                              {peerVerified
                                ? "Marked verified ✓ (Click to clear)"
                                : "Mark as verified"}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {peerKeyChanged && (
                    <div className="dm-mitm-alert" role="alert">
                      <strong>Security alert: {activeConversation.peer.username}&apos;s identity key changed.</strong>{" "}
                      This happens if they reset their device keys or could indicate interception.{" "}
                      <button
                        type="button"
                        className="dm-inline-link"
                        onClick={() => setDrawerOpen("verify")}
                      >
                        Compare safety number
                      </button>
                    </div>
                  )}

                  {threadError && (
                    <div className="errorbox dm-thread-err" role="alert">
                      {threadError}
                    </div>
                  )}

                  <div className="dm-msg-list" aria-live="polite">
                    <div className="dm-e2ee-banner">
                      Messages are encrypted on your device using X25519 + HKDF-SHA-256 + AES-256-GCM
                      and only decrypted on {activeConversation.peer.username}&apos;s device.
                    </div>

                    {threadLoading ? (
                      <div className="dm-thread-state">Decrypting conversation…</div>
                    ) : messages.length === 0 ? (
                      <div className="dm-thread-state">
                        No messages yet. Say hello — only you and{" "}
                        {activeConversation.peer.username} can read it.
                      </div>
                    ) : (
                      messages.map((msg) => {
                        if (msg.senderId === "system") {
                          return (
                            <div key={msg.clientMessageId} className="public-system-msg">
                              {msg.text}
                            </div>
                          );
                        }
                        const isSelf = msg.senderId === userId;
                        const isError = msg.decryptionStatus === "error";
                        return (
                          <div
                            key={msg.clientMessageId || msg._id}
                            className={`public-msg-row${isSelf ? " self" : ""}`}
                          >
                            <div
                              className={`public-msg-bubble${isError ? " dm-bubble-error" : ""}`}
                            >
                              {msg.text}
                            </div>
                            <div className="public-msg-time">
                              {msg.createdAt
                                ? new Date(msg.createdAt).toLocaleTimeString([], {
                                    hour: "numeric",
                                    minute: "2-digit",
                                  })
                                : ""}
                              {isSelf && (msg.readAt ? " · Read" : " · Encrypted")}
                            </div>
                          </div>
                        );
                      })
                    )}

                    {peerTyping && (
                      <div className="public-system-msg">
                        {activeConversation.peer.username} is typing…
                      </div>
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  <form className="public-chat-input" onSubmit={handleSend}>
                    <input
                      aria-label={`Encrypted message to ${activeConversation.peer.username}`}
                      value={draft}
                      onChange={handleDraftChange}
                      placeholder={
                        !activeConversation.peer.hasKeyBundle
                          ? `Waiting for ${activeConversation.peer.username} to initialize E2EE keys…`
                          : `Message ${activeConversation.peer.username} securely…`
                      }
                      disabled={
                        sending ||
                        identityState.status !== "ready" ||
                        !activeConversation.peer.hasKeyBundle
                      }
                    />
                    <button
                      type="submit"
                      disabled={
                        !draft.trim() ||
                        sending ||
                        identityState.status !== "ready" ||
                        !activeConversation.peer.hasKeyBundle
                      }
                    >
                      {sending ? "…" : "Send"}
                    </button>
                  </form>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
};

export default Messages;
