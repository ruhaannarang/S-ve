<div align="center">
  <img src="frontend/public/sve.svg" alt="S+ve logo" width="68" height="68" />
  <h1>S+ve | Social Positive</h1>
  <p><em>"Being yourself is your biggest social strength."</em></p>
  <p>
    A full-stack social media web application built with React, Vite, Express, MongoDB, Socket.IO, and Google Gemini AI.
  </p>
  <br />
  <img src="docs/sve-hero.png" alt="S+ve — Social Positive illustration" width="680" />
</div>

---

## Features

- **User Authentication**: Sign up and log in with `bcryptjs` password hashing, JWT authentication (`auth-token` header), and mobile-friendly password visibility toggles.
- **Bonded Personal E2EE Chat & Pair Bond Score**: End-to-end encrypted 1-to-1 messaging strictly between mutually bonded users at `/messages` using X25519 + Ed25519 X3DH + Double Ratchet (`HKDF-SHA-256` & `AES-256-GCM`), authenticated `/direct` Socket.IO rooms, IndexedDB private key storage, seamless zero-knowledge account-password key backup & auto-rotation across devices, offline/pending queued sends, and unique per-pair **Bond Scores** (`BondScoreBadge`) that grow as two bonded people talk.
- **Community Feed & Image Sharing**: Opens on the full community feed with an **All community / Bonds** filter, quick-share bar, Cloudinary photo uploads, and post deletion for authors.
- **6 Custom Reactions & Comments**: React to posts with 6 custom-designed SVG reactions (**Love**, **Haha**, **Amazed**, **Shocked**, **Care**, **Celebrate**), view reaction breakdowns, and post or delete comments.
- **Mutual Bonds & Celebration**: Browse community members on `/bonds`, filter by **My bonds / All users / Requests**, send, cancel, accept, decline, or remove bond requests (mutual only after acceptance), with a flying-hearts celebration animation when a bond is accepted.
- **User Profiles & Avatars**: Dedicated `/profile` and `/profile/:username` pages with custom Cloudinary profile pictures, editable bio (up to 300 characters), bonds count, bonded friends list, and user posts.
- **Notifications**: Navbar notification bell dropdown with unread counts and a `/notifications` page tracking post reactions (with the exact reaction chosen), comments, bond requests, and accepted bonds.
- **Real-Time Public Chat**: Live multi-user chat room powered by Socket.IO with online user tracking, join/leave system notifications, and instant messaging.
- **S+ AI Assistant**: Streaming conversational AI (`gemini-2.5-flash-lite` via Vercel AI SDK) with prompt starters, session reset (`New chat`), stop/retry controls, and persistent MongoDB conversation history.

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
├── docs/
│   └── sve-hero.png                  # README hero illustration
├── Backend/
│   ├── middleware/
│   │   └── fetchuser.js              # JWT auth & optional user helper (`auth-token`)
│   ├── models/
│   │   ├── Chat.js                   # AI chat session schema
│   │   ├── DirectConversation.js     # Bonded 1-to-1 E2EE conversation metadata
│   │   ├── EncryptedMessage.js       # Ciphertext/IV/ratchet-header message schema
│   │   ├── Message.js                # AI chat message schema
│   │   ├── Notification.js           # User notification schema
│   │   ├── Posts.js                  # Feed post schema (6-type likes & comments)
│   │   ├── UserKeyBundle.js          # Public E2EE identity/prekey bundle & encrypted backup
│   │   └── user.js                   # User account schema (bio, profilePic, bonds)
│   ├── routes/
│   │   ├── auth.js                   # `/api/auth` endpoints (`createuser`, `login`, `getuser`)
│   │   ├── directChat.js             # `/api/direct-chat` bonded E2EE conversation endpoints
│   │   ├── e2eeKeys.js               # `/api/e2ee/keys` public key bundle & backup endpoints
│   │   ├── notifications.js          # `/api/notifications` endpoints
│   │   ├── posts.js                  # `/posts` endpoints (react, comment, delete)
│   │   └── users.js                  # `/api/users` endpoints (bonds, profile, bio, picture)
│   ├── services/
│   │   └── directChatService.js      # Shared bonded access checks & ciphertext persistence
│   ├── socket/
│   │   └── directChatSocket.js       # JWT-authenticated `/direct` Socket.IO namespace
│   ├── tests/
│   │   └── e2ee.test.mjs             # E2EE crypto, auth, anti-leak & Socket.IO tests
│   ├── utils/
│   │   ├── e2eeValidation.js         # Zero-plaintext guards, Ed25519 SPK verifier & bond checks
│   │   └── enrichPosts.js            # Attaches current author/commenter profile pictures
│   ├── db.js                         # MongoDB connection setup
│   ├── index.js                      # Express app, Socket.IO server, feed & AI chat routes
│   └── package.json
└── frontend/
    ├── public/
    │   └── sve.svg                   # S+ve brand mark
    ├── src/
    │   ├── assets/
    │   │   └── front_page_photo.png  # Landing page illustration
    │   ├── components/
    │   │   ├── AddPost.jsx           # Create post & upload photo to Cloudinary
    │   │   ├── AiChat.jsx            # Streaming AI chat UI (`S+ AI`)
    │   │   ├── Avatar.jsx            # Profile photo / initial fallback component
    │   │   ├── BondingCelebration.jsx # Flying-hearts celebration overlay on bond accept
    │   │   ├── BondScoreBadge.jsx    # Custom SVG Bond Score emblem, score & tier pill
    │   │   ├── Bonds.jsx             # Community users & bond request management
    │   │   ├── Brand.jsx             # `S+ve | Social Positive` navbar lockup
    │   │   ├── Feed.jsx              # All-community & bonds-filtered posts feed
    │   │   ├── HeroBlob.jsx          # Reusable illustrated organic blob
    │   │   ├── Home.jsx              # Landing page
    │   │   ├── Login.jsx             # Login form
    │   │   ├── Message.jsx           # Real-time public chat room (Socket.IO)
    │   │   ├── Messages.jsx          # Bonded 1-to-1 E2EE private chat inbox
    │   │   ├── Nav.jsx               # Top navigation & notification bell dropdown
    │   │   ├── Notifications.jsx     # Full notifications view
    │   │   ├── PasswordInput.jsx     # Password input with show/hide toggle
    │   │   ├── PostCard.jsx          # Post card with 6 custom reactions, comments & delete
    │   │   ├── Profile.jsx           # User profile, bio/photo editor & posts
    │   │   ├── ReactionIcon.jsx      # Custom SVG reaction & notification icons
    │   │   └── SignUp.jsx            # Registration form
    │   ├── config/
    │   │   └── api.js                # `API_BASE_URL` & safe JSON response helpers
    │   ├── context/
    │   │   └── AuthContext.jsx       # Global auth state (`localStorage` token)
    │   ├── crypto/
    │   │   ├── e2eeManager.js        # Session coordinator, safety numbers & backup sync
    │   │   ├── keyStore.js           # User-scoped IndexedDB keystore & wrapped local cache
    │   │   ├── primitives.js         # X25519, Ed25519, HKDF-SHA-256, AES-256-GCM, PBKDF2
    │   │   └── ratchet.js            # X3DH + Double Ratchet session state machine
    │   ├── utils/
    │   │   ├── celebration.js        # Bond celebration event trigger
    │   │   ├── cloudinary.js         # Shared Cloudinary upload helper
    │   │   ├── notifications.js      # Notification formatting & route mapping
    │   │   └── reactions.js          # 6 reaction definitions (`heart`..`celebrate`)
    │   ├── App.css
    │   ├── App.jsx                   # Client-side routes & global celebration layer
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

Create a `.env` file inside `Backend/` with:

```env
db=your_mongodb_connection_string
JWT_SECRET=your_jwt_secret_key
GOOGLE_GENERATIVE_AI_API_KEY=your_google_gemini_api_key
```

Start the backend server (uses `process.env.PORT || 3000`):

```bash
npm start
# or for auto-reload during development:
npm run dev
```

### 3. Frontend Setup

In a separate terminal:

```bash
cd frontend
npm install
npm run dev
```

By default, [api.js](frontend/src/config/api.js) points to `https://s-ve.onrender.com`. To test against your local backend instead, add `VITE_API_URL=http://localhost:3000` in `frontend/.env` and restart `npm run dev`.

Available frontend scripts in `frontend/package.json`:

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Build production assets into `frontend/dist` |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run ESLint across the frontend codebase |

> **Static Serving Note:** When built (`npm run build` in `frontend/`), `Backend/index.js` serves `frontend/dist` automatically if present, and returns JSON `404` on unknown routes in standalone API-only deployments.

---

## Environment Variables

### `Backend/.env`

| Variable | Required | Description |
| --- | --- | --- |
| `db` | Yes | MongoDB connection string used by Mongoose in `Backend/db.js` |
| `JWT_SECRET` | Yes | Secret key used to sign and verify JWT tokens |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Yes | API key used by `@ai-sdk/google` for `S+ AI` (`gemini-2.5-flash-lite`) |
| `PORT` | No | Server port (defaults to `3000`) |
| `FRONTEND_URL` | No | Extra allowed CORS origin beyond Render and `localhost` |

### `frontend/.env`

| Variable | Required | Description |
| --- | --- | --- |
| `VITE_API_URL` | No | Overrides the default `https://s-ve.onrender.com` API/Socket URL |

---

## API & Realtime Reference

### REST Endpoints (`Backend`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/ping` | No | Health check (`"Server awake"`) |
| `POST` | `/api/auth/createuser` | No | Register user (`username`, `email`, `password` min 5 chars); returns JWT `authtoken` |
| `POST` | `/api/auth/login` | No | Log in with `username` & `password`; returns JWT `authtoken` |
| `GET` | `/api/auth/getuser` | `auth-token` | Get authenticated user details (excluding password) |
| `GET` | `/getposts` | Optional (`scope=bonds`) | Retrieve all posts, or `?scope=bonds` for bonded + own posts |
| `POST` | `/addpost` | No | Create a new post (`username`, `caption`, `image` URL) |
| `POST` | `/posts/:postId/react` | `auth-token` | Toggle or switch reaction (`heart`, `laugh`, `amazed`, `shocked`, `care`, `celebrate`) |
| `POST` | `/posts/:postId/comment` | `auth-token` | Add a comment (`text` up to 500 chars) |
| `DELETE` | `/posts/:postId/comment/:commentId` | `auth-token` | Delete a comment (comment author or post owner) |
| `DELETE` | `/posts/:postId` | `auth-token` | Delete a post (post owner only) |
| `GET` | `/api/users` | `auth-token` | List all users with `bondStatus`, `incomingRequests`, and `bonds` |
| `POST` | `/api/users/bonds/request/:targetUserId` | `auth-token` | Send a bond request (stays pending until accepted) |
| `POST` | `/api/users/bonds/accept/:requesterId` | `auth-token` | Accept a pending bond request |
| `POST` | `/api/users/bonds/decline/:requesterId` | `auth-token` | Decline an incoming bond request |
| `POST` | `/api/users/bonds/cancel/:targetUserId` | `auth-token` | Cancel an outgoing bond request |
| `POST` | `/api/users/bonds/remove/:otherUserId` | `auth-token` | Remove an existing bond |
| `GET` | `/api/users/profile/:username` | Optional | Fetch user profile (`bio`, `profilePic`, `bondsCount`, `bonds`) & posts |
| `PUT` | `/api/users/profile/bio` | `auth-token` | Update authenticated user's `bio` (max 300 chars) |
| `PUT` | `/api/users/profile/picture` | `auth-token` | Update or clear authenticated user's `profilePic` URL |
| `GET` | `/api/notifications` | `auth-token` | Fetch latest 40 notifications & `unreadCount` |
| `POST` | `/api/notifications/read-all` | `auth-token` | Mark all notifications as read |
| `POST` | `/api/notifications/:id/read` | `auth-token` | Mark a single notification as read |
| `POST` | `/new-chat` | No | Create a new AI chat session (`userId`) |
| `POST` | `/chat` | No | Stream an AI response for `chatId` & `messages`, persisting history in MongoDB |
| `GET`/`PUT` | `/api/e2ee/keys/me`, `/bundle` | `auth-token` | Fetch or publish/rotate public X25519/Ed25519 identity & prekey bundle |
| `POST`/`GET` | `/api/e2ee/keys/opks`, `/bundle/:peerId` | `auth-token` | Replenish OPKs or fetch a mutually bonded peer's verified public bundle |
| `GET`/`PUT`/`DELETE` | `/api/e2ee/keys/backup` | `auth-token` | Store or fetch zero-knowledge passphrase-encrypted key backup blob |
| `GET`/`POST` | `/api/direct-chat/conversations`, `/conversations/:peerId` | `auth-token` | List or open E2EE conversations (mutually bonded users only) |
| `GET`/`POST` | `/api/direct-chat/conversations/:id/messages` | `auth-token` | Fetch or send encrypted message envelopes (`ciphertext`, `iv`, ratchet headers only) |
| `POST` | `/api/direct-chat/conversations/:id/rotate`, `/read` | `auth-token` | Rotate conversation key epoch or mark encrypted messages read |

### Socket.IO Events

- Public `/` namespace: `user-joined`, `send-message` / `receive-message`, `online-users`, `user-left` — Broadcasts public chat messages between connected users.
- Private `/direct` namespace (JWT required in `auth.token`): `direct:send`, `direct:message`, `direct:typing`, `direct:read`, `direct:key-rotated`, `e2ee:key-updated` — Delivers ciphertext envelopes strictly between mutually bonded participants.

### Frontend Routes

| Route | Component | Description |
| --- | --- | --- |
| `/` and `/home` | `Home` | Landing page (redirects authenticated users to `/feed`) |
| `/signup` | `SignUp` | User registration page |
| `/login` | `Login` | User login page |
| `/feed` | `Feed` | All-community & bonds-filtered posts feed |
| `/addpost` | `AddPost` | Upload a photo (via Cloudinary) and publish a post |
| `/bonds` | `Bonds` | Browse users and send/accept/manage bond requests |
| `/profile` and `/profile/:username` | `Profile` | User profile with bio, photo upload, bonds count & posts |
| `/notifications` | `Notifications` | Full notifications history & unread filter |
| `/chat` | `AiChat` | Streaming `S+ AI` chatbot interface |
| `/message` | `Message` | Real-time public chat room |
| `/messages` and `/messages/:peerId` | `Messages` | Bonded 1-to-1 end-to-end encrypted personal chat |
