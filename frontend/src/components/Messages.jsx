import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { io } from "socket.io-client";
import Nav from "./Nav";
import Avatar from "./Avatar";
import BondScoreBadge from "./BondScoreBadge";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import {
  clearConversationSendSession,
  ensureLocalIdentity,
  flushPendingMessages,
  getPendingMessagesForConversation,
  processEncryptedEnvelopes,
  sendEncryptedMessage,
} from "../crypto/e2eeManager";

const notifyUnreadRefresh = () => {
  window.dispatchEvent(new Event("sve-direct-unread-refresh"));
};

function mergeTimelineMessages(serverMessages, pendingMessages) {
  const byClientId = new Map();
  for (const msg of serverMessages || []) {
    const key = msg.clientMessageId || msg._id;
    byClientId.set(key, msg);
  }
  for (const pending of pendingMessages || []) {
    if (!byClientId.has(pending.clientMessageId)) {
      byClientId.set(pending.clientMessageId, pending);
    }
  }
  return Array.from(byClientId.values()).sort(
    (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
  );
}

const Messages = () => {
  const { peerId: routePeerId } = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading, logout } = useAuth();

  const userId = user?.user?._id;
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;

  const [identityState, setIdentityState] = useState({
    status: "loading",
    identity: null,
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

  const socketRef = useRef(null);
  const messagesEndRef = useRef(null);
  const activeConvRef = useRef(null);
  const conversationsRef = useRef([]);
  const typingTimeoutRef = useRef(null);
  const lastTypingEmitRef = useRef(0);

  useEffect(() => {
    activeConvRef.current = activeConversation;
  }, [activeConversation]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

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
        error: "",
      });
    } catch (err) {
      setIdentityState({
        status: "error",
        identity: null,
        error: err.message || "Could not prepare messages right now.",
      });
    }
  }, [userId, token]);

  useEffect(() => {
    if (userId && token) {
      initIdentity();
    } else if (!authLoading) {
      setIdentityState({ status: "idle", identity: null, error: "" });
    }
  }, [userId, token, authLoading, initIdentity]);

  useEffect(() => {
    const handleNeedsLogin = () => {
      setIdentityState({ status: "needs_login", identity: null, error: "" });
    };
    window.addEventListener("sve-e2ee-needs-login", handleNeedsLogin);
    return () => window.removeEventListener("sve-e2ee-needs-login", handleNeedsLogin);
  }, []);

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

  const applySentMessagesUpdate = useCallback((sentList, conversationId) => {
    if (!Array.isArray(sentList) || sentList.length === 0) return;
    const latest = sentList[sentList.length - 1];

    setConversations((prev) =>
      prev.map((c) =>
        c.conversationId === conversationId
          ? {
              ...c,
              lastMessageAt: latest.createdAt || c.lastMessageAt,
              bondScore:
                typeof latest.bondScore === "number" ? latest.bondScore : c.bondScore,
              messageCount:
                typeof latest.messageCount === "number" ? latest.messageCount : c.messageCount,
              peer: { ...c.peer, hasKeyBundle: true },
            }
          : c,
      ),
    );

    const current = activeConvRef.current;
    if (current && current.conversationId === conversationId) {
      setActiveConversation((prev) =>
        prev
          ? {
              ...prev,
              bondScore:
                typeof latest.bondScore === "number" ? latest.bondScore : prev.bondScore,
              messageCount:
                typeof latest.messageCount === "number"
                  ? latest.messageCount
                  : prev.messageCount,
              peer: { ...prev.peer, hasKeyBundle: true },
            }
          : prev,
      );

      setMessages((prev) => {
        let next = [...prev];
        for (const sentMsg of sentList) {
          const idx = next.findIndex((m) => m.clientMessageId === sentMsg.clientMessageId);
          if (idx >= 0) {
            next[idx] = { ...next[idx], ...sentMsg, pending: false };
          } else {
            next.push(sentMsg);
          }
        }
        return next;
      });
    }
  }, []);

  const flushConversationPending = useCallback(
    async (conv) => {
      if (!userId || !token || !conv?.conversationId || !conv?.peer?._id) return [];
      const flushed = await flushPendingMessages({
        userId,
        peerId: conv.peer._id,
        conversationId: conv.conversationId,
        keyEpoch: conv.keyEpoch || 1,
        token,
        emitOverSocket: emitSocketEnvelope,
      });
      if (flushed.length > 0) {
        applySentMessagesUpdate(flushed, conv.conversationId);
      }
      return flushed;
    },
    [userId, token, emitSocketEnvelope, applySentMessagesUpdate],
  );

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
        throw new Error(getFriendlyApiError(response, data, "Could not load chats"));
      }
      const list = Array.isArray(data.conversations) ? data.conversations : [];
      setConversations(list);

      if (identityState.status === "ready") {
        for (const conv of list) {
          if (conv.conversationId && conv.peer?.hasKeyBundle) {
            flushConversationPending(conv).catch(() => {});
          }
        }
      }
    } catch (err) {
      setConvsError(err.message || "Could not load conversations");
    } finally {
      setConvsLoading(false);
    }
  }, [userId, token, identityState.status, flushConversationPending]);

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
          throw new Error(getFriendlyApiError(initRes, initData, "Could not open conversation"));
        }

        const conv = initData.conversation;
        setActiveConversation(conv);
        setConversations((prev) => {
          const exists = prev.some((c) => c.peer._id === conv.peer._id);
          if (!exists) return [conv, ...prev];
          return prev.map((c) =>
            c.peer._id === conv.peer._id
              ? {
                  ...c,
                  conversationId: conv.conversationId,
                  keyEpoch: conv.keyEpoch,
                  bondScore: conv.bondScore,
                  messageCount: conv.messageCount,
                  peer: conv.peer,
                }
              : c,
          );
        });

        const [msgRes, pendingList] = await Promise.all([
          fetch(`${API_BASE_URL}/api/direct-chat/conversations/${conv.conversationId}/messages`, {
            headers: { "auth-token": token },
          }),
          getPendingMessagesForConversation(userId, conv.conversationId),
        ]);
        const msgData = await parseJsonSafe(msgRes);
        if (!msgRes.ok || msgData?.__nonJson) {
          throw new Error(getFriendlyApiError(msgRes, msgData, "Could not load messages"));
        }

        const decrypted = await processEncryptedEnvelopes({
          userId,
          peerId: conv.peer._id,
          conversationId: conv.conversationId,
          envelopes: Array.isArray(msgData.messages) ? msgData.messages : [],
          token,
        });

        setMessages(mergeTimelineMessages(decrypted, pendingList));
        await markConversationRead(conv.conversationId);

        if (pendingList.length > 0 && conv.peer?.hasKeyBundle) {
          flushConversationPending(conv).catch(() => {});
        }
      } catch (err) {
        setThreadError(err.message || "Could not load this conversation");
      } finally {
        setThreadLoading(false);
      }
    },
    [userId, token, markConversationRead, flushConversationPending],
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
    }
  }, [routePeerId, userId, token, identityState.status, openPeerConversation]);

  // Poll gently while the active peer doesn't have keys yet so Pending messages auto-send as soon as they appear
  useEffect(() => {
    if (
      !userId ||
      !token ||
      identityState.status !== "ready" ||
      !activeConversation?.conversationId ||
      activeConversation?.peer?.hasKeyBundle
    ) {
      return undefined;
    }

    const checkAndFlush = async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/api/e2ee/keys/bundle/${activeConversation.peer._id}`,
          { headers: { "auth-token": token } },
        );
        if (!res.ok) return;
        const data = await parseJsonSafe(res);
        if (data?.hasBundle) {
          await flushConversationPending({
            ...activeConversation,
            peer: { ...activeConversation.peer, hasKeyBundle: true },
          });
        }
      } catch {
        // Retry on next tick
      }
    };

    const intervalId = setInterval(checkAndFlush, 4000);
    return () => clearInterval(intervalId);
  }, [userId, token, identityState.status, activeConversation, flushConversationPending]);

  // Authenticated Socket.IO /direct connection for real-time delivery
  useEffect(() => {
    if (!userId || !token) return undefined;

    const directSocket = io(`${API_BASE_URL}/direct`, {
      auth: { token },
    });
    socketRef.current = directSocket;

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
                typeof envelope.messageCount === "number"
                  ? envelope.messageCount
                  : item.messageCount;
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
              m.clientMessageId === decrypted.clientMessageId
                ? { ...m, ...decrypted, pending: false }
                : m,
            );
          }
          return [...prev, decrypted];
        });
      }

      if (envelope.senderId !== userId) {
        setPeerTyping(false);
        markConversationRead(envelope.conversationId);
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
          prev.map((m) => (m.senderId === userId && !m.pending && !m.readAt ? { ...m, readAt } : m)),
        );
      }
    });

    directSocket.on("direct:key-rotated", ({ conversationId, keyEpoch }) => {
      setConversations((prev) =>
        prev.map((c) => (c.conversationId === conversationId ? { ...c, keyEpoch } : c)),
      );
      clearConversationSendSession(userId, conversationId, keyEpoch).catch(() => {});
      const current = activeConvRef.current;
      if (current && current.conversationId === conversationId) {
        setActiveConversation((prev) => (prev ? { ...prev, keyEpoch } : prev));
      }
    });

    directSocket.on("e2ee:key-updated", ({ userId: updatedPeerId, keyFingerprint, keyVersion }) => {
      const existingFromList = conversationsRef.current.find(
        (c) => c.peer._id === updatedPeerId,
      );
      const current = activeConvRef.current;

      setConversations((prev) =>
        prev.map((c) =>
          c.peer._id === updatedPeerId
            ? { ...c, peer: { ...c.peer, hasKeyBundle: true, keyFingerprint, keyVersion } }
            : c,
        ),
      );

      let targetConv = existingFromList
        ? {
            ...existingFromList,
            peer: { ...existingFromList.peer, hasKeyBundle: true, keyFingerprint, keyVersion },
          }
        : null;

      if (current && current.peer._id === updatedPeerId) {
        const updatedActive = {
          ...current,
          peer: { ...current.peer, hasKeyBundle: true, keyFingerprint, keyVersion },
        };
        setActiveConversation(updatedActive);
        targetConv = updatedActive;
      }

      if (targetConv?.conversationId) {
        flushConversationPending(targetConv).catch(() => {});
      }
    });

    return () => {
      clearTimeout(typingTimeoutRef.current);
      directSocket.disconnect();
      socketRef.current = null;
    };
  }, [userId, token, markConversationRead, flushConversationPending]);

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

      if (sentMsg.pending) {
        setMessages((prev) => {
          if (prev.some((m) => m.clientMessageId === sentMsg.clientMessageId)) return prev;
          return [...prev, sentMsg];
        });
      } else {
        applySentMessagesUpdate([sentMsg], activeConversation.conversationId);
      }
    } catch (err) {
      setThreadError(err.message || "Couldn’t send that message. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleRelogin = () => {
    logout();
    navigate("/login");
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

  return (
    <div className="app-shell">
      <Nav />
      <main className="dm-shell">
        {!authLoading && !userId ? (
          <div className="feed-state">
            <strong>Sign in to message your bonds</strong>
            <p>Private personal chat is available with your bonded friends.</p>
            <Link className="button-primary" to="/login">
              Log in
            </Link>
          </div>
        ) : (
          <div
            className={`dm-layout${
              activeConversation ||
              identityState.status === "needs_login" ||
              identityState.status === "error"
                ? " has-active"
                : ""
            }`}
          >
            <aside className="dm-sidebar" aria-label="Bonded conversations">
              <div className="dm-sidebar-head">
                <div>
                  <h1>Messages</h1>
                  <p>End-to-end encrypted</p>
                </div>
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
                  <div className="dm-sidebar-empty">Loading chats…</div>
                ) : filteredConversations.length === 0 ? (
                  <div className="dm-sidebar-empty">
                    <strong>No bonded friends yet</strong>
                    <p>Accept or create a bond first to start chatting.</p>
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
                              {conv.peer.bio || "Bonded friend"}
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

            <section className="dm-main" aria-label="Conversation">
              {identityState.status === "needs_login" ? (
                <div className="dm-empty-thread">
                  <h2>Please log in again</h2>
                  <p>Log in again so we can restore your messages on this device.</p>
                  <button
                    type="button"
                    className="button-primary"
                    style={{ marginTop: 18 }}
                    onClick={handleRelogin}
                  >
                    Log in again
                  </button>
                </div>
              ) : identityState.status === "error" ? (
                <div className="dm-empty-thread">
                  <h2>Couldn’t open messages</h2>
                  <p>{identityState.error || "Check your connection and try again."}</p>
                  <button
                    type="button"
                    className="button-primary"
                    style={{ marginTop: 18 }}
                    onClick={initIdentity}
                  >
                    Try again
                  </button>
                </div>
              ) : !activeConversation ? (
                <div className="dm-empty-thread">
                  <h2>Your private messages</h2>
                  <p>Pick a bonded friend on the left to start talking.</p>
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
                        </div>
                        <div className="dm-peer-sub">
                          <span>{activeConversation.peer.bio || "Bonded friend"}</span>
                        </div>
                      </div>
                    </div>

                    <div className="dm-thread-actions">
                      <BondScoreBadge
                        score={activeConversation.bondScore || 0}
                        showTier
                        size={17}
                      />
                    </div>
                  </header>

                  {threadError && (
                    <div className="errorbox dm-thread-err" role="alert">
                      {threadError}
                    </div>
                  )}

                  <div className="dm-msg-list" aria-live="polite">
                    {threadLoading ? (
                      <div className="dm-thread-state">Loading conversation…</div>
                    ) : messages.length === 0 ? (
                      <div className="dm-thread-state">
                        No messages yet. Say hello to {activeConversation.peer.username}!
                      </div>
                    ) : (
                      messages.map((msg) => {
                        const isSelf = msg.senderId === userId;
                        const isUnavailable =
                          msg.decryptionStatus === "error" ||
                          msg.decryptionStatus === "other_device" ||
                          msg.decryptionStatus === "locked";
                        return (
                          <div
                            key={msg.clientMessageId || msg._id}
                            className={`public-msg-row${isSelf ? " self" : ""}`}
                          >
                            <div
                              className={`public-msg-bubble${isUnavailable ? " dm-bubble-muted" : ""}`}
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
                              {isSelf &&
                                (msg.pending ? " · Pending" : msg.readAt ? " · Read" : "")}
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
                      aria-label={`Message ${activeConversation.peer.username}`}
                      value={draft}
                      onChange={handleDraftChange}
                      placeholder={`Message ${activeConversation.peer.username}…`}
                      disabled={sending || identityState.status !== "ready"}
                    />
                    <button
                      type="submit"
                      disabled={!draft.trim() || sending || identityState.status !== "ready"}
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
