# S+ve | Social Positive

> *"Being yourself is your biggest social strength."*

**S+ve (Social Positive)** is a full-stack social media web application built with React, Vite, Express, MongoDB, Socket.IO, and Google Gemini AI. It brings together user authentication, a photo-sharing social feed, real-time public group chat, and an integrated AI assistant (`S+ AI`).

---

## Features

- **User Authentication**: Sign up and log in with username/email and password (`bcryptjs` password hashing and JWT-based session authentication via `auth-token` headers).
- **Social Feed & Image Posts**: Browse community posts on the feed and publish new posts with captions and images uploaded directly to Cloudinary.
- **Real-Time Public Chat**: Live multi-user chat room powered by Socket.IO with active online user tracking, join/leave system notifications, and instant message broadcasting.
- **S+ AI Chatbot**: Streaming conversational AI assistant powered by Google's `gemini-2.5-flash-lite` model via the Vercel AI SDK, with persistent chat sessions and conversation history stored in MongoDB.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 7, React Router DOM 7, Socket.IO Client 4, Vercel AI SDK (`ai`, `@ai-sdk/react`) |
| **Backend** | Node.js, Express 5, Mongoose 9, Socket.IO 4, JSON Web Token (`jsonwebtoken`), `bcryptjs`, `cors`, `dotenv` |
| **AI** | Vercel AI SDK (`ai`, `@ai-sdk/google`) with `gemini-2.5-flash-lite` |
| **Database** | MongoDB |
| **Media Upload** | Cloudinary |

---

## Project Structure

```text
S+ve/
├── Backend/
│   ├── middleware/
│   │   └── fetchuser.js          # JWT verification middleware (`auth-token` header)
│   ├── models/
│   │   ├── Chat.js               # AI chat session schema
│   │   ├── Message.js            # AI chat message schema
│   │   ├── Posts.js              # Feed post schema
│   │   └── User.js               # User account schema
│   ├── routes/
│   │   └── auth.js               # Authentication endpoints (`/api/auth/*`)
│   ├── db.js                     # MongoDB connection setup
│   ├── index.js                  # Express app, Socket.IO server, posts & AI chat routes
│   └── package.json
└── frontend/
    ├── public/
    ├── src/
    │   ├── assets/
    │   ├── components/
    │   │   ├── AddPost.jsx       # Create post & upload image to Cloudinary
    │   │   ├── AiChat.jsx        # Streaming AI chat UI (`S+ AI`)
    │   │   ├── Feed.jsx          # Community posts feed
    │   │   ├── Home.jsx          # Landing page
    │   │   ├── Login.jsx         # Login form
    │   │   ├── Message.jsx       # Real-time public chat room (Socket.IO)
    │   │   ├── Nav.jsx           # Navigation bar & current user info
    │   │   └── SignUp.jsx        # Registration form
    │   ├── context/
    │   │   └── AuthContext.jsx   # Global auth state (`localStorage` token)
    │   ├── App.jsx               # Client-side routing
    │   └── main.jsx
    ├── index.html
    ├── package.json
    └── vite.config.js
```

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended)
- A [MongoDB](https://www.mongodb.com/) connection URI
- A [Google Gemini API key](https://ai.google.dev/)

### 1. Clone the Repository

```bash
git clone https://github.com/ruhaannarang/S-ve.git
cd S-ve
```

### 2. Backend Setup

```bash
cd Backend
npm install
```

Create a `.env` file inside `Backend/` with the following environment variables:

```env
db=your_mongodb_connection_string
JWT_SECRET=your_jwt_secret_key
GOOGLE_GENERATIVE_AI_API_KEY=your_google_gemini_api_key
```

Start the backend server (listens on port `3000`):

```bash
node index.js
# or for auto-reload during development:
npx nodemon index.js
```

### 3. Frontend Setup

In a separate terminal:

```bash
cd frontend
npm install
npm run dev
```

Available frontend scripts in `frontend/package.json`:

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Build production assets into `frontend/dist` |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run ESLint across the frontend codebase |

> **Local Development Notes:**
> - **API & CORS URLs**: The frontend (`AuthContext.jsx`, `Login.jsx`, `SignUp.jsx`, `Feed.jsx`, `AddPost.jsx`, `AiChat.jsx`, `Message.jsx`) currently points to `https://s-ve.onrender.com`, and `Backend/index.js` restricts Express and Socket.IO CORS to `https://s-ve-frontend.onrender.com`. To test against a local backend, update those origins/endpoints to your local URLs (e.g., `http://localhost:3000` and `http://localhost:5173`).
> - **Production Static Serving**: When built (`npm run build` in `frontend/`), `Backend/index.js` automatically serves `frontend/dist` and falls back to `frontend/dist/index.html` for client-side routes.
> - **Case-Sensitive Filesystems**: `Backend/routes/auth.js` currently imports `../models/user`, while the model file on disk is `Backend/models/User.js`. On Linux/case-sensitive deployments, make sure the import casing matches the filename.

---

## Environment Variables

### `Backend/.env`

| Variable | Required | Description |
| --- | --- | --- |
| `db` | Yes | MongoDB connection string used by Mongoose in `Backend/db.js` |
| `JWT_SECRET` | Yes | Secret key used to sign and verify JWT tokens |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Yes | API key used by `@ai-sdk/google` for `S+ AI` (`gemini-2.5-flash-lite`) |

---

## API & Realtime Reference

### REST Endpoints (`Backend`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/ping` | No | Health check (`"Server awake"`) |
| `POST` | `/api/auth/createuser` | No | Register a new user (`username`, `email`, `password` min 5 chars); returns JWT `authtoken` |
| `POST` | `/api/auth/login` | No | Authenticate with `username` & `password`; returns JWT `authtoken` |
| `GET` | `/api/auth/getuser` | `auth-token` header | Get authenticated user details (excluding password) |
| `GET` | `/getposts` | No | Retrieve all social feed posts |
| `POST` | `/addpost` | No | Create a new post (`username`, `caption`, `image` URL) |
| `POST` | `/new-chat` | No | Create a new AI chat session (`userId`) |
| `POST` | `/chat` | No | Stream an AI response for `chatId` & `messages`, persisting conversation history in MongoDB |

### Socket.IO Events

- `user-joined` — Registers a user as online, notifies other connected clients, and updates `online-users`.
- `send-message` / `receive-message` — Broadcasts public chat messages between connected users.
- `online-users` — Emits the current list of online usernames.
- `user-left` — Emits when a connected user disconnects.

### Frontend Routes

| Route | Component | Description |
| --- | --- | --- |
| `/` and `/home` | `Home` | Landing page with Sign Up / Login links (redirects authenticated users to `/feed`) |
| `/signup` | `SignUp` | User registration page |
| `/login` | `Login` | User login page |
| `/feed` | `Feed` | Social posts feed and navigation shortcuts |
| `/addpost` | `AddPost` | Upload an image (via Cloudinary) and publish a post |
| `/chat` | `AiChat` | Streaming `S+ AI` chatbot interface |
| `/message` | `Message` | Real-time public chat room |
