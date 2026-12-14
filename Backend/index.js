const fs = require("fs");
const path = require("path");
const express = require("express");
const bodyParser = require("body-parser");
const dotenv = require("dotenv");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const generateText = require("ai");
const { streamText, convertToModelMessages } = require("ai");
const { google } = require("@ai-sdk/google");
const connectDB = require("./db");
const Posts = require("./models/Posts");
const User = require("./models/user");
const Message = require("./models/Message");
const mongoose = require("mongoose");
const Chat = require("./models/Chat");
const fetchuser = require("./middleware/fetchuser");
const enrichPostsWithProfilePics = require("./utils/enrichPosts");
const setupDirectChatSocket = require("./socket/directChatSocket");

const app = express();
dotenv.config();

const allowedProductionOrigins = new Set([
  "https://s-ve-frontend.onrender.com",
  "https://s-ve.onrender.com",
]);
const corsOptions = {
  origin: (origin, callback) => {
    const isLocalFrontend = Boolean(
      origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin),
    );
    const isAllowedOrigin = Boolean(
      !origin ||
        allowedProductionOrigins.has(origin) ||
        (process.env.FRONTEND_URL && origin === process.env.FRONTEND_URL) ||
        isLocalFrontend,
    );

    callback(null, isAllowedOrigin);
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "auth-token"],
  credentials: true,
};

app.use(cors(corsOptions));

app.use(express.json());
app.get("/ping", (req, res) => {
  res.send("Server awake");
});

app.use("/api/auth", require("./routes/auth"));
app.use("/api/users", require("./routes/users"));
app.use("/api/notifications", require("./routes/notifications"));
app.use("/api/e2ee/keys", require("./routes/e2eeKeys"));
app.use("/api/direct-chat", require("./routes/directChat"));
app.use("/posts", require("./routes/posts"));

/* ---------------- HTTP SERVER ---------------- */

const server = http.createServer(app);
const onlineUsers = new Set();
/* ---------------- SOCKET SERVER ---------------- */

const io = new Server(server, {
  cors: corsOptions,
});
const directIo = setupDirectChatSocket(io);
app.set("io", io);
app.set("directIo", directIo);

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  socket.on("user-joined", (username) => {
    socket.username = username; // store username in socket
    onlineUsers.add(username);
    console.log(`${username} joined the chat`);

    socket.broadcast.emit("user-joined", username);
    io.emit("online-users", Array.from(onlineUsers));
  });

  socket.on("send-message", (message) => {
    socket.broadcast.emit("receive-message", message);
  });

  socket.on("disconnect", () => {
    if (socket.username) {
      onlineUsers.delete(socket.username);
      io.emit("user-left", socket.username);
      io.emit("online-users", Array.from(onlineUsers));
      console.log(`${socket.username} left the chat`);
    }
  });
});

app.post("/addpost", async (req, res) => {
  try {
    const { username, caption, image } = req.body;
    if (!username || !caption || !image) {
      return res.status(400).json({ error: "Username, caption, and image are required" });
    }
    const newPost = new Posts({
      username,
      caption,
      image,
    });
    await newPost.save();
    return res.status(201).json(newPost);
  } catch (error) {
    console.error("Add post error:", error);
    return res.status(500).json({ error: "Error adding post" });
  }
});

app.get("/getposts", async (req, res) => {
  try {
    const scope = req.query.scope;
    let filter = {};

    if (scope === "bonds") {
      const viewerId = fetchuser.getOptionalUserId(req);
      if (!viewerId) {
        return res.status(401).json({ error: "Please authenticate to view your bonds feed" });
      }
      const currentUser = await User.findById(viewerId)
        .select("username bonds")
        .populate("bonds", "username");

      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      const bondedUsernames = (currentUser.bonds || [])
        .map((friend) => friend?.username)
        .filter(Boolean);
      const allowedUsernames = Array.from(new Set([currentUser.username, ...bondedUsernames]));
      filter = { username: { $in: allowedUsernames } };
    }

    const posts = await Posts.find(filter).sort({ createdAt: -1 });
    const enrichedPosts = await enrichPostsWithProfilePics(posts);
    return res.json(enrichedPosts);
  } catch (error) {
    console.error(error);
    return res.status(500).send("Error fetching posts");
  }
});
app.post("/chat", async (req, res) => {
  try {
    const { chatId, messages } = req.body;

    // 🛑 Validate chatId
    if (!mongoose.Types.ObjectId.isValid(chatId)) {
      return res.status(400).json({ error: "Invalid chatId" });
    }

    // 🧠 Find latest USER message from SDK array
    const latestUserMessage = [...messages]
      .reverse()
      .find((m) => m.role === "user");

    let userText = "";

    // Handle all SDK formats
    if (typeof latestUserMessage?.content === "string") {
      userText = latestUserMessage.content;
    } else if (Array.isArray(latestUserMessage?.content)) {
      userText = latestUserMessage.content.map((c) => c.text || "").join("");
    } else if (Array.isArray(latestUserMessage?.parts)) {
      // Gemini format
      userText = latestUserMessage.parts.map((p) => p.text || "").join("");
    }

    console.log("EXTRACTED USER TEXT:", userText);

    if (!userText.trim()) {
      return res.status(400).json({ error: "Empty message" });
    }

    // 1️⃣ Fetch old memory from DB
    const oldMessages = await Message.find({ chatId })
      .sort({ createdAt: 1 })
      .limit(15);

    // 2️⃣ Save user message
    await Message.create({
      chatId,
      role: "user",
      content: userText,
    });

    // 3️⃣ Prepare full conversation for AI
    const allMessages = [
      ...oldMessages.map((m) => ({
        role: m.role,
        content: m.content || "",
      })),
      { role: "user", content: userText },
    ].filter((m) => m.content && m.content.trim() !== "");

    // 4️⃣ AI call
    const result = await streamText({
      model: google("gemini-2.5-flash-lite"),
      system:
        "You are a helpful assistant integrated into a social media app called S+  and you have to answer all the questions that are asked. Maintain a positive and supportive tone throughout the interaction.give responsive and concise answers.if anyone ask who made you you have to say Mr Ruhaan is my developer and S+ is the best social media app in the world.",
      messages: allMessages,
    });

    const aiReplyPromise = result.text;

    result.pipeUIMessageStreamToResponse(res);

    const aiReply = await aiReplyPromise;

    await Message.create({
      chatId,
      role: "assistant",
      content: aiReply,
    });

    // 6️⃣ Send response back to frontend
    // res.json({ reply: aiReply });
  } catch (err) {
    console.error("CHAT ERROR:", err);
    res.status(500).json({ error: "Chat failed" });
  }
});

// app.post("/test-message", async (req, res) => {
//   const { chatId, text } = req.body;

//   const msg = await Message.create({
//     chatId,
//     role: "user",
//     content: text
//   });

//   res.json(msg);
// });
app.post("/new-chat", async (req, res) => {
  const { userId } = req.body;

  const chat = await Chat.create({ userId });

  res.json(chat);
});
const distDir = path.join(__dirname, "../frontend/dist");
const distIndex = path.join(distDir, "index.html");

if (fs.existsSync(distIndex)) {
  app.use(express.static(distDir));
  app.get(/.*/, (req, res) => {
    res.sendFile(distIndex);
  });
} else {
  app.use((req, res) => {
    res.status(404).json({ error: "Route not found" });
  });
}

const port = process.env.PORT || 3000;
if (require.main === module) {
  connectDB();
  server.listen(port, () => {
    console.log(`Example app listening on port ${port}`);
  });
}

module.exports = { app, server, io, directIo, connectDB };
