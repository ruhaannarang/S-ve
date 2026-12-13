import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import Nav from "./Nav";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL } from "../config/api";

const ENDPOINT = `${API_BASE_URL}/chat`;
const NEW_CHAT_ENDPOINT = `${API_BASE_URL}/new-chat`;

const STARTER_PROMPTS = [
  { icon: "✨", label: "Give me a quick pep talk", prompt: "Give me a warm, encouraging pep talk for today." },
  { icon: "💬", label: "Help me write a kind caption", prompt: "Help me write a positive, authentic caption for a social post." },
  { icon: "🌿", label: "I need a fresh perspective", prompt: "I'm feeling a bit stuck—can you offer a gentle, fresh perspective?" },
  { icon: "🎉", label: "Celebrate a small win", prompt: "Help me celebrate a small win today and build momentum." },
];

const renderInline = (text) =>
  text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    return part;
  });

const FormattedMessage = ({ text }) => {
  const lines = text.split("\n");
  const blocks = [];
  let listItems = [];

  const flushList = (keyPrefix) => {
    if (!listItems.length) return;
    blocks.push(
      <ul key={`list-${keyPrefix}`}>
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((line, index) => {
    const bulletMatch = line.match(/^\s*[-*]\s+(.+)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }
    flushList(index);
    if (!line.trim()) {
      blocks.push(<div className="chat-para-break" key={`br-${index}`} />);
      return;
    }
    blocks.push(<p key={`p-${index}`}>{renderInline(line)}</p>);
  });
  flushList("end");

  return <div className="chat-formatted">{blocks}</div>;
};

const getMessageText = (message) => {
  if (Array.isArray(message.parts)) {
    return message.parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("");
  }
  return typeof message.content === "string" ? message.content : "";
};

const AiChat = () => {
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);
  const creatingChatRef = useRef(null);

  const [prompt, setPrompt] = useState("");
  const [copiedId, setCopiedId] = useState(null);
  const [startingChat, setStartingChat] = useState(false);

  const { user, loading: authLoading } = useAuth();
  const userId = user?.user?._id;
  const username = user?.user?.username || "You";
  const userInitial = username.charAt(0).toUpperCase();

  const createNewChat = useCallback(async () => {
    if (!userId) return null;
    if (creatingChatRef.current) return creatingChatRef.current;

    const promise = (async () => {
      try {
        const response = await fetch(NEW_CHAT_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId }),
        });
        if (!response.ok) return null;
        const data = await response.json();
        if (data?._id) {
          localStorage.setItem("chatId", data._id);
          return data._id;
        }
        return null;
      } catch (fetchError) {
        console.error("Could not start an AI chat:", fetchError);
        return null;
      } finally {
        creatingChatRef.current = null;
      }
    })();

    creatingChatRef.current = promise;
    return promise;
  }, [userId]);

  useEffect(() => {
    if (userId && !localStorage.getItem("chatId")) {
      createNewChat();
    }
  }, [userId, createNewChat]);

  const { messages, sendMessage, setMessages, stop, regenerate, clearError, error, status } = useChat({
    transport: new DefaultChatTransport({
      api: ENDPOINT,
      prepareSendMessagesRequest: ({ messages: chatMessages }) => ({
        body: { chatId: localStorage.getItem("chatId"), messages: chatMessages },
      }),
    }),
  });

  const isGenerating = status === "submitted" || status === "streaming";
  const lastMessage = messages[messages.length - 1];
  const hasStreamingAssistantText =
    lastMessage?.role === "assistant" && getMessageText(lastMessage).trim().length > 0;
  const showTypingBubble = isGenerating && !hasStreamingAssistantText;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, showTypingBubble]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 136)}px`;
  }, [prompt]);

  const sendPrompt = async (rawText) => {
    const text = rawText.trim();
    if (!text || isGenerating || !userId) return;
    if (!localStorage.getItem("chatId")) {
      await createNewChat();
    }
    clearError();
    sendMessage({ text, role: "user" });
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!prompt.trim() || isGenerating || !userId) return;
    const text = prompt;
    setPrompt("");
    sendPrompt(text);
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSubmit(event);
    }
  };

  const handleNewChat = async () => {
    if (startingChat) return;
    setStartingChat(true);
    if (isGenerating) stop();
    clearError();
    setMessages([]);
    localStorage.removeItem("chatId");
    await createNewChat();
    setStartingChat(false);
    textareaRef.current?.focus();
  };

  const handleCopy = async (id, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1800);
    } catch {
      // Clipboard access may be unavailable in restricted contexts
    }
  };

  const statusLabel =
    status === "submitted"
      ? "Thinking…"
      : status === "streaming"
        ? "Replying…"
        : "Online";

  return (
    <div className="app-shell">
      <Nav />
      <main className="chat-screen">
        <div className="chat-page-heading">
          <div className="eyebrow">A thoughtful little sidekick</div>
        </div>

        <section className="chat-container" aria-label="Chat with S+ AI">
          <header className="chat-top">
            <div className="chat-top-brand">
              <div className="chat-orb" aria-hidden="true">✦</div>
              <div>
                <div className="chat-title-row">
                  <h1>Chat with S+ AI</h1>
                  <span className={`chat-status-pill${isGenerating ? " busy" : ""}`}>
                    <span className="chat-status-dot" aria-hidden="true" />
                    {statusLabel}
                  </span>
                </div>
                <p>A friendly space to think things through.</p>
              </div>
            </div>

            {userId && (
              <button
                type="button"
                className="chat-new-btn"
                onClick={handleNewChat}
                disabled={startingChat || (messages.length === 0 && !error)}
                title="Start a fresh conversation"
              >
                <span aria-hidden="true">↻</span> New chat
              </button>
            )}
          </header>

          <div className="chat-messages" aria-live="polite">
            {messages.length === 0 && !showTypingBubble && (
              <div className="chat-welcome">
                <div className="chat-welcome-orb" aria-hidden="true">✦</div>
                <strong>What’s on your mind?</strong>
                <p>Ask for a fresh perspective, a little encouragement, or help finding the right words.</p>

                {!authLoading && !userId ? (
                  <div className="chat-auth-notice">
                    <span>Sign in to start a conversation with S+ AI.</span>
                    <Link className="button-primary" to="/login">Log in</Link>
                  </div>
                ) : (
                  <div className="chat-starters" role="list" aria-label="Suggested conversation starters">
                    {STARTER_PROMPTS.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        className="chat-starter-chip"
                        onClick={() => sendPrompt(item.prompt)}
                        disabled={!userId || isGenerating}
                      >
                        <span className="chat-starter-icon" aria-hidden="true">{item.icon}</span>
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {messages.map((message, index) => {
              const text = getMessageText(message);
              if (!text) return null;
              const isUser = message.role === "user";
              const isActivelyStreaming =
                !isUser && status === "streaming" && index === messages.length - 1;

              return (
                <div key={message.id} className={`chat-message ${isUser ? "user" : "assistant"}`}>
                  <div className="chat-message-meta">
                    {!isUser && <span className="chat-avatar assistant" aria-hidden="true">✦</span>}
                    <span className="chat-message-label">
                      {isUser ? username : "S+ AI"}
                      {isActivelyStreaming && <span className="chat-stream-dot" aria-hidden="true" />}
                    </span>
                    {!isUser && !isActivelyStreaming && (
                      <button
                        type="button"
                        className="chat-copy-btn"
                        onClick={() => handleCopy(message.id, text)}
                        aria-label="Copy response"
                      >
                        {copiedId === message.id ? "Copied ✓" : "Copy"}
                      </button>
                    )}
                    {isUser && <span className="chat-avatar user" aria-hidden="true">{userInitial}</span>}
                  </div>
                  <div className="chat-bubble">
                    {isUser ? text : <FormattedMessage text={text} />}
                  </div>
                </div>
              );
            })}

            {showTypingBubble && (
              <div className="chat-message assistant">
                <div className="chat-message-meta">
                  <span className="chat-avatar assistant" aria-hidden="true">✦</span>
                  <span className="chat-message-label">S+ AI</span>
                </div>
                <div className="chat-bubble chat-typing" aria-label="S+ AI is thinking">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {error && (
            <div className="chat-error" role="alert">
              <span>S+ AI is taking a short pause. Please try again in a moment.</span>
              <div className="chat-error-actions">
                <button
                  type="button"
                  className="chat-error-retry"
                  onClick={() => {
                    clearError();
                    regenerate();
                  }}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="chat-error-dismiss"
                  onClick={clearError}
                  aria-label="Dismiss error"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          <form className="chat-composer" onSubmit={handleSubmit}>
            <div className="chat-input-shell">
              <textarea
                ref={textareaRef}
                rows={1}
                aria-label="Your message"
                name="message"
                placeholder={userId ? "Write what’s on your mind…" : "Log in to chat with S+ AI…"}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={handleKeyDown}
                disabled={!userId}
              />
              {isGenerating ? (
                <button
                  type="button"
                  className="chat-send-btn stop"
                  onClick={stop}
                  aria-label="Stop response"
                  title="Stop generating"
                >
                  ■
                </button>
              ) : (
                <button
                  type="submit"
                  className="chat-send-btn"
                  aria-label="Send message"
                  disabled={!prompt.trim() || !userId}
                >
                  ↑
                </button>
              )}
            </div>
            <div className="chat-composer-hint">Press Enter to send · Shift + Enter for a new line</div>
          </form>
        </section>
      </main>
    </div>
  );
};

export default AiChat;
