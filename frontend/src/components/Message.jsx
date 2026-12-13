import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { io } from "socket.io-client";
import Nav from "./Nav";
import { API_BASE_URL } from "../config/api";

const socket = io(API_BASE_URL);

const Message = () => {
  const messagesEndRef = useRef(null);
  const { user } = useAuth();
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const username = user?.user?.username;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!username) return undefined;
    socket.emit("user-joined", username);

    const handleMessage = (message, sender) => {
      if (username === sender) return;
      setMessages((previous) => [...previous, message]);
    };
    const handleJoin = (joinedUser) => setMessages((previous) => [...previous, {
      id: crypto.randomUUID(), sender: "system", content: `${joinedUser} joined the chat`, createdAt: new Date(),
    }]);
    const handleLeave = (leftUser) => setMessages((previous) => [...previous, {
      id: crypto.randomUUID(), sender: "system", content: `${leftUser} left the chat`, createdAt: new Date(),
    }]);

    socket.on("receive-message", handleMessage);
    socket.on("user-joined", handleJoin);
    socket.on("user-left", handleLeave);
    socket.on("online-users", setOnlineUsers);
    return () => {
      socket.off("receive-message", handleMessage);
      socket.off("user-joined", handleJoin);
      socket.off("user-left", handleLeave);
      socket.off("online-users", setOnlineUsers);
    };
  }, [username]);

  const sendMessage = (event) => {
    event.preventDefault();
    const content = text.trim();
    if (!content || !username) return;
    const message = { id: Date.now() + Math.random(), sender: username, content, createdAt: new Date() };
    setMessages((previous) => [...previous, message]);
    socket.emit("send-message", message);
    setText("");
  };

  return (
    <div className="app-shell">
      <Nav />
      <main className="public-chat-page">
        <div className="feed-eyebrow">Say hello to someone new</div>
        <h1>Public chat</h1>
        <div className="online-box"><strong>Here right now</strong>{onlineUsers.length ? onlineUsers.map((onlineUser, index) => <span className="online-user" key={`${onlineUser}-${index}`}>{onlineUser}</span>) : <span>A calm moment in the chat</span>}</div>
        <section className="public-chat-wrap" aria-label="Public community chat">
          <div className="public-msg-list" aria-live="polite">
            {messages.length === 0 && <div className="public-empty">No messages yet.<br />Be the first to say hi 👋</div>}
            {messages.map((message, index) => {
              if (message.sender === "system") return <div key={message.id || index} className="public-system-msg">{message.content}</div>;
              const isSelf = message.sender === username;
              return (
                <div key={message.id || index} className={`public-msg-row${isSelf ? " self" : ""}`}>
                  <div className="public-msg-author">{isSelf ? "You" : message.sender}</div>
                  <div className="public-msg-bubble">{message.content}</div>
                  <div className="public-msg-time">{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
          <form className="public-chat-input" onSubmit={sendMessage}>
            <input aria-label="Write a public message" value={text} onChange={(event) => setText(event.target.value)} placeholder="Write a message…" />
            <button type="submit" disabled={!text.trim()}>Send</button>
          </form>
        </section>
      </main>
    </div>
  );
};

export default Message;
