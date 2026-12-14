import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import http from "node:http";
import express from "express";
import { Server } from "socket.io";

const require = createRequire(import.meta.url);
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { io: ioClient } = require("../../frontend/node_modules/socket.io-client");

const User = require("../models/user");
const UserKeyBundle = require("../models/UserKeyBundle");
const DirectConversation = require("../models/DirectConversation");
const EncryptedMessage = require("../models/EncryptedMessage");
const e2eeKeysRouter = require("../routes/e2eeKeys");
const directChatRouter = require("../routes/directChat");
const usersRouter = require("../routes/users");
const setupDirectChatSocket = require("../socket/directChatSocket");
const { assertNoForbiddenKeys, verifyEd25519SignedPreKey } = require("../utils/e2eeValidation");
const { computeBondScoreDelta } = require("../services/directChatService");

const {
  aes256GcmDecrypt,
  computeKeyFingerprint,
  computeSafetyNumber,
  decryptKeyBackupBlob,
  encryptKeyBackupBlob,
  fromBase64,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  signSignedPreKey,
  utf8ToBytes,
} = await import("../../frontend/src/crypto/primitives.js");

const {
  buildEnvelopeAad,
  initiateX3dhSession,
  ratchetDecrypt,
  ratchetEncrypt,
  respondX3dhSession,
} = await import("../../frontend/src/crypto/ratchet.js");

function makeLocalUserIdentity() {
  const identityDh = generateX25519KeyPair();
  const identitySigning = generateEd25519KeyPair();
  const spk = generateX25519KeyPair();
  const spkSig = signSignedPreKey(identitySigning.secretKey, 1, spk.publicKey);
  const opk = generateX25519KeyPair();
  return {
    identityDh,
    identitySigning,
    fingerprint: computeKeyFingerprint(identityDh.publicKey, identitySigning.publicKey),
    activeSpkId: 1,
    signedPreKeys: [{ keyId: 1, ...spk, signature: spkSig, createdAt: Date.now() }],
    oneTimePreKeys: { 101: { keyId: 101, ...opk } },
    publicBundle: {
      identityDhKey: identityDh.publicKey,
      identitySigningKey: identitySigning.publicKey,
      signedPreKey: { keyId: 1, publicKey: spk.publicKey, signature: spkSig },
      oneTimePreKeys: [{ keyId: 101, publicKey: opk.publicKey }],
    },
  };
}

function createMemStores() {
  const users = new Map();
  const bundles = new Map();
  const conversations = new Map();
  const messages = [];

  const cloneDoc = (val) => {
    if (val === null || typeof val !== "object") return val;
    if (val instanceof Date) return new Date(val.getTime());
    if (val instanceof mongoose.Types.ObjectId || val?._bsontype === "ObjectId") {
      return new mongoose.Types.ObjectId(val.toString());
    }
    if (Array.isArray(val)) return val.map(cloneDoc);
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (typeof v !== "function") out[k] = cloneDoc(v);
    }
    return out;
  };
  const attachSelect = (val) => {
    const obj = Promise.resolve(val);
    obj.select = () => attachSelect(val);
    obj.sort = () => attachSelect(val);
    return obj;
  };

  const wrapUserDoc = (u) => ({
    ...u,
    _id: new mongoose.Types.ObjectId(u._id),
    bonds: (u.bonds || []).map((id) => new mongoose.Types.ObjectId(id)),
  });

  User.findById = (id) => {
    const found = users.get(id.toString()) || null;
    return attachSelect(found ? wrapUserDoc(found) : null);
  };

  User.find = (query) => {
    if (query?._id?.$in) {
      const ids = query._id.$in.map((x) => x.toString());
      const matched = ids.map((id) => users.get(id)).filter(Boolean).map(wrapUserDoc);
      return attachSelect(matched);
    }
    return attachSelect(Array.from(users.values()).map(wrapUserDoc));
  };

  const makeBundleDoc = (raw) => ({
    ...raw,
    save: async function save() {
      bundles.set(this.user.toString(), cloneDoc(this));
      return this;
    },
  });

  UserKeyBundle.findOne = (query) => {
    const found = bundles.get(query.user.toString()) || null;
    return attachSelect(found ? makeBundleDoc(cloneDoc(found)) : null);
  };

  UserKeyBundle.find = (query) => {
    const ids = query?.user?.$in?.map((x) => x.toString()) || [];
    const matched = ids
      .map((id) => bundles.get(id))
      .filter(Boolean)
      .map((b) => ({ ...cloneDoc(b), user: new mongoose.Types.ObjectId(b.user) }));
    return attachSelect(matched);
  };

  UserKeyBundle.findOneAndUpdate = async (query, update) => {
    const userId = query.user.toString();
    const existing = bundles.get(userId);
    if (query["oneTimePreKeys.keyId"] !== undefined) {
      if (!existing) return null;
      const targetId = query["oneTimePreKeys.keyId"];
      const idx = (existing.oneTimePreKeys || []).findIndex((k) => k.keyId === targetId);
      if (idx === -1) return null;
      const prev = cloneDoc(existing);
      existing.oneTimePreKeys.splice(idx, 1);
      bundles.set(userId, existing);
      return makeBundleDoc(prev);
    }

    const next = {
      ...(existing || {}),
      ...(update.$set || {}),
      user: userId,
      updatedAt: new Date(),
    };
    bundles.set(userId, next);
    return makeBundleDoc(cloneDoc(next));
  };

  UserKeyBundle.updateOne = async (query, update) => {
    const existing = bundles.get(query.user.toString());
    if (existing && update.$unset?.encryptedBackup) {
      delete existing.encryptedBackup;
    }
    return { modifiedCount: 1 };
  };

  DirectConversation.findOne = async (query) => {
    for (const conv of conversations.values()) {
      if (query.pairKey && conv.pairKey === query.pairKey) return cloneDoc(conv);
    }
    return null;
  };

  DirectConversation.find = (query) => {
    const keys = new Set(query?.pairKey?.$in || []);
    const matched = Array.from(conversations.values())
      .filter((c) => keys.has(c.pairKey))
      .map((c) => cloneDoc(c));
    return attachSelect(matched);
  };

  DirectConversation.findById = async (id) => {
    const conv = conversations.get(id.toString());
    return conv ? cloneDoc(conv) : null;
  };

  DirectConversation.create = async (data) => {
    const id = new mongoose.Types.ObjectId();
    const doc = {
      _id: id,
      pairKey: data.pairKey,
      participants: data.participants,
      keyEpoch: data.keyEpoch || 1,
      bondScore: 0,
      messageCount: 0,
      lastScoreDay: null,
      lastMessageAt: null,
      lastMessageSender: null,
      createdAt: new Date(),
    };
    conversations.set(id.toString(), doc);
    return cloneDoc(doc);
  };

  DirectConversation.updateOne = async (query, update) => {
    const conv = conversations.get(query._id.toString());
    if (conv && update.$set) Object.assign(conv, update.$set);
    return { modifiedCount: conv ? 1 : 0 };
  };

  DirectConversation.findByIdAndUpdate = async (id, update) => {
    const conv = conversations.get(id.toString());
    if (!conv) return null;
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        conv[k] = (conv[k] || 0) + v;
      }
    }
    if (update.$set) {
      Object.assign(conv, update.$set);
    }
    return cloneDoc(conv);
  };

  EncryptedMessage.findOne = async (query) => {
    return (
      messages.find(
        (m) =>
          m.conversation.toString() === query.conversation.toString() &&
          m.clientMessageId === query.clientMessageId,
      ) || null
    );
  };

  EncryptedMessage.find = (query) => {
    const convId = query.conversation.toString();
    const filtered = messages.filter((m) => m.conversation.toString() === convId);
    return {
      sort() {
        return this;
      },
      limit: async (n) => filtered.slice(0, n),
    };
  };

  EncryptedMessage.create = async (data) => {
    const doc = {
      ...data,
      _id: new mongoose.Types.ObjectId(),
      conversation: new mongoose.Types.ObjectId(data.conversation),
      sender: new mongoose.Types.ObjectId(data.sender),
      recipient: new mongoose.Types.ObjectId(data.recipient),
      deliveredAt: data.deliveredAt ?? null,
      readAt: data.readAt ?? null,
      createdAt: new Date(),
    };
    messages.push(doc);
    return doc;
  };

  EncryptedMessage.countDocuments = async (query) => {
    const rec = query.recipient.toString();
    return messages.filter((m) => m.recipient.toString() === rec && m.readAt === null).length;
  };

  EncryptedMessage.aggregate = async () => [];

  EncryptedMessage.updateMany = async (query, update) => {
    let modifiedCount = 0;
    for (const msg of messages) {
      if (
        msg.conversation.toString() === query.conversation.toString() &&
        msg.recipient.toString() === query.recipient.toString() &&
        msg.readAt === null
      ) {
        msg.readAt = update.$set.readAt;
        modifiedCount += 1;
      }
    }
    return { modifiedCount };
  };

  return { users, bundles, conversations, messages };
}

test("Cryptographic primitives: X25519 + X3DH + Double Ratchet (HKDF-SHA-256 + AES-256-GCM)", async () => {
  const alice = makeLocalUserIdentity();
  const bob = makeLocalUserIdentity();

  // Backend Ed25519 verifier validates frontend signed prekey
  assert.equal(
    verifyEd25519SignedPreKey(
      bob.identitySigning.publicKey,
      1,
      bob.publicBundle.signedPreKey.publicKey,
      bob.publicBundle.signedPreKey.signature,
    ),
    true,
  );

  // Safety number is symmetric on both ends and detects MITM changes
  const snAlice = computeSafetyNumber(
    "userA",
    alice.identityDh.publicKey,
    alice.identitySigning.publicKey,
    "userB",
    bob.identityDh.publicKey,
    bob.identitySigning.publicKey,
  );
  const snBob = computeSafetyNumber(
    "userB",
    bob.identityDh.publicKey,
    bob.identitySigning.publicKey,
    "userA",
    alice.identityDh.publicKey,
    alice.identitySigning.publicKey,
  );
  assert.equal(snAlice.digits, snBob.digits);

  const eve = makeLocalUserIdentity();
  const snMitm = computeSafetyNumber(
    "userA",
    alice.identityDh.publicKey,
    alice.identitySigning.publicKey,
    "userB",
    eve.identityDh.publicKey,
    eve.identitySigning.publicKey,
  );
  assert.notEqual(snAlice.digits, snMitm.digits);

  // Forged signed prekey must be rejected
  assert.throws(() => {
    initiateX3dhSession({
      myIdentityBundle: alice,
      peerPublicBundle: {
        identityDhKey: bob.identityDh.publicKey,
        identitySigningKey: eve.identitySigning.publicKey, // mismatched identity key
        signedPreKey: bob.publicBundle.signedPreKey,
      },
    });
  }, /MITM|signature failed/);

  // Initiate X3DH + send out-of-order messages from Alice -> Bob, then Bob -> Alice DH ratchet
  const peerBundleForAlice = {
    identityDhKey: bob.identityDh.publicKey,
    identitySigningKey: bob.identitySigning.publicKey,
    signedPreKey: bob.publicBundle.signedPreKey,
    oneTimePreKey: bob.publicBundle.oneTimePreKeys[0],
  };

  let { sessionState: aliceSession } = initiateX3dhSession({
    myIdentityBundle: alice,
    peerPublicBundle: peerBundleForAlice,
    keyEpoch: 1,
  });

  const enc1 = await ratchetEncrypt({
    sessionState: aliceSession,
    plaintextText: "First confidential note",
    conversationId: "conv-1",
    senderId: "alice",
    recipientId: "bob",
    senderKeyFingerprint: alice.fingerprint,
    clientMessageId: "msg-1",
  });
  aliceSession = enc1.nextState;

  const enc2 = await ratchetEncrypt({
    sessionState: aliceSession,
    plaintextText: "Second confidential note",
    conversationId: "conv-1",
    senderId: "alice",
    recipientId: "bob",
    senderKeyFingerprint: alice.fingerprint,
    clientMessageId: "msg-2",
  });
  aliceSession = enc2.nextState;

  // Unique IV per message
  assert.notEqual(enc1.envelope.iv, enc2.envelope.iv);
  assert.notEqual(enc1.envelope.ciphertext, enc2.envelope.ciphertext);

  // Out-of-order delivery: Bob receives msg-2 FIRST, then msg-1
  let consumedOpk = null;
  let bobSession = respondX3dhSession({
    myIdentityBundle: bob,
    consumeOneTimePreKey: (id) => {
      consumedOpk = id;
      delete bob.oneTimePreKeys[String(id)];
    },
    x3dhHeader: enc2.envelope.x3dhHeader,
    firstRatchetPublicKey: enc2.envelope.ratchetPublicKey,
    keyEpoch: 1,
    sessionId: enc2.envelope.sessionId,
  });
  assert.equal(consumedOpk, 101);

  const dec2 = await ratchetDecrypt({
    sessionState: bobSession,
    envelope: { ...enc2.envelope, conversationId: "conv-1", senderId: "alice", recipientId: "bob" },
    recipientId: "bob",
  });
  bobSession = dec2.nextState;
  assert.equal(dec2.payload.text, "Second confidential note");

  const dec1 = await ratchetDecrypt({
    sessionState: bobSession,
    envelope: { ...enc1.envelope, conversationId: "conv-1", senderId: "alice", recipientId: "bob" },
    recipientId: "bob",
  });
  bobSession = dec1.nextState;
  assert.equal(dec1.payload.text, "First confidential note");

  // Bob replies (triggers DH ratchet rotation on Bob side)
  const bobReply = await ratchetEncrypt({
    sessionState: bobSession,
    plaintextText: "Decrypted safely on Bob's device",
    conversationId: "conv-1",
    senderId: "bob",
    recipientId: "alice",
    senderKeyFingerprint: bob.fingerprint,
    clientMessageId: "msg-3",
  });
  bobSession = bobReply.nextState;
  assert.notEqual(bobReply.envelope.ratchetPublicKey, enc1.envelope.ratchetPublicKey);

  // Tampered ciphertext must fail AES-GCM auth tag check
  const rawCipher = fromBase64(bobReply.envelope.ciphertext);
  rawCipher[0] ^= 0xff;
  const tamperedCipherB64 = Buffer.from(rawCipher).toString("base64");
  await assert.rejects(
    ratchetDecrypt({
      sessionState: aliceSession,
      envelope: {
        ...bobReply.envelope,
        ciphertext: tamperedCipherB64,
        conversationId: "conv-1",
        senderId: "bob",
        recipientId: "alice",
      },
      recipientId: "alice",
    }),
  );

  // Tampered AAD metadata (wrong conversationId) must fail AES-GCM auth tag check
  await assert.rejects(
    ratchetDecrypt({
      sessionState: aliceSession,
      envelope: {
        ...bobReply.envelope,
        conversationId: "conv-tampered",
        senderId: "bob",
        recipientId: "alice",
      },
      recipientId: "alice",
    }),
  );

  // Valid decryption on Alice's side succeeds
  const dec3 = await ratchetDecrypt({
    sessionState: aliceSession,
    envelope: {
      ...bobReply.envelope,
      conversationId: "conv-1",
      senderId: "bob",
      recipientId: "alice",
    },
    recipientId: "alice",
  });
  assert.equal(dec3.payload.text, "Decrypted safely on Bob's device");

  // Unauthorized attacker (Eve) cannot derive Bob's X3DH shared secret or decrypt Alice's ciphertext
  const eveWrongSession = respondX3dhSession({
    myIdentityBundle: eve,
    x3dhHeader: enc1.envelope.x3dhHeader,
    firstRatchetPublicKey: enc1.envelope.ratchetPublicKey,
    keyEpoch: 1,
    sessionId: enc1.envelope.sessionId,
  });
  await assert.rejects(
    ratchetDecrypt({
      sessionState: eveWrongSession,
      envelope: {
        ...enc1.envelope,
        conversationId: "conv-1",
        senderId: "alice",
        recipientId: "bob",
      },
      recipientId: "bob",
    }),
  );

  // Direct AES-256-GCM wrong-key failure check
  await assert.rejects(
    aes256GcmDecrypt(
      new Uint8Array(32).fill(7),
      enc1.envelope.ciphertext,
      enc1.envelope.iv,
      buildEnvelopeAad({
        conversationId: "conv-1",
        senderId: "alice",
        recipientId: "bob",
        sessionId: enc1.envelope.sessionId,
        keyEpoch: 1,
        ratchetPublicKey: enc1.envelope.ratchetPublicKey,
        messageNumber: enc1.envelope.messageNumber,
        previousChainLength: 0,
      }),
    ),
  );
  // Prevent unused import lint warnings
  assert.ok(utf8ToBytes("ok").length === 2);
});

test("Zero-knowledge encrypted key backup only restores with exact passphrase & userId", async () => {
  const alice = makeLocalUserIdentity();
  const backup = await encryptKeyBackupBlob("correct-horse-battery", "alice-id", alice, 100000);

  assert.equal(JSON.stringify(backup).includes(alice.identityDh.secretKey), false);
  const restored = await decryptKeyBackupBlob("correct-horse-battery", "alice-id", backup);
  assert.equal(restored.identityDh.secretKey, alice.identityDh.secretKey);

  await assert.rejects(decryptKeyBackupBlob("wrong-passphrase", "alice-id", backup));
  await assert.rejects(decryptKeyBackupBlob("correct-horse-battery", "other-user-id", backup));
});

test("Backend validation rejects plaintext messages and private key material", () => {
  assert.equal(assertNoForbiddenKeys({ plaintext: "hi" }).ok, false);
  assert.equal(assertNoForbiddenKeys({ nested: { privateKey: "abc" } }).ok, false);
  assert.equal(assertNoForbiddenKeys({ passphrase: "secret" }).ok, false);
  assert.equal(assertNoForbiddenKeys({ ciphertext: "Zm9v", iv: "YmFy" }).ok, true);
});

describeServerSuite();

function describeServerSuite() {
  let baseUrl;
  let httpServer;
  let stores;
  let aliceId;
  let bobId;
  let charlieId;
  let eveId;
  let aliceToken;
  let bobToken;
  let eveToken;
  const origMethods = {
    userFindById: User.findById,
    userFind: User.find,
    bundleFindOne: UserKeyBundle.findOne,
    bundleFind: UserKeyBundle.find,
    bundleFindOneAndUpdate: UserKeyBundle.findOneAndUpdate,
    bundleUpdateOne: UserKeyBundle.updateOne,
    convFindOne: DirectConversation.findOne,
    convFind: DirectConversation.find,
    convFindById: DirectConversation.findById,
    convCreate: DirectConversation.create,
    convUpdateOne: DirectConversation.updateOne,
    convFindByIdAndUpdate: DirectConversation.findByIdAndUpdate,
    msgFindOne: EncryptedMessage.findOne,
    msgFind: EncryptedMessage.find,
    msgCreate: EncryptedMessage.create,
    msgCount: EncryptedMessage.countDocuments,
    msgAgg: EncryptedMessage.aggregate,
    msgUpdateMany: EncryptedMessage.updateMany,
  };

  before(async () => {
    process.env.JWT_SECRET = "test-jwt-secret-sve";
    stores = createMemStores();

    aliceId = new mongoose.Types.ObjectId().toString();
    bobId = new mongoose.Types.ObjectId().toString();
    charlieId = new mongoose.Types.ObjectId().toString();
    eveId = new mongoose.Types.ObjectId().toString();

    // Alice is mutually bonded with Bob AND Charlie separately; Eve is NOT bonded
    stores.users.set(aliceId, { _id: aliceId, username: "alice", bonds: [bobId, charlieId], bio: "" });
    stores.users.set(bobId, { _id: bobId, username: "bob", bonds: [aliceId], bio: "" });
    stores.users.set(charlieId, { _id: charlieId, username: "charlie", bonds: [aliceId], bio: "" });
    stores.users.set(eveId, { _id: eveId, username: "eve", bonds: [], bio: "" });

    aliceToken = jwt.sign({ user: { id: aliceId } }, process.env.JWT_SECRET);
    bobToken = jwt.sign({ user: { id: bobId } }, process.env.JWT_SECRET);
    eveToken = jwt.sign({ user: { id: eveId } }, process.env.JWT_SECRET);

    const app = express();
    app.use(express.json());
    app.use("/api/users", usersRouter);
    app.use("/api/e2ee/keys", e2eeKeysRouter);
    app.use("/api/direct-chat", directChatRouter);

    httpServer = http.createServer(app);
    const io = new Server(httpServer);
    const directIo = setupDirectChatSocket(io);
    app.set("directIo", directIo);

    await new Promise((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    User.findById = origMethods.userFindById;
    User.find = origMethods.userFind;
    UserKeyBundle.findOne = origMethods.bundleFindOne;
    UserKeyBundle.find = origMethods.bundleFind;
    UserKeyBundle.findOneAndUpdate = origMethods.bundleFindOneAndUpdate;
    UserKeyBundle.updateOne = origMethods.bundleUpdateOne;
    DirectConversation.findOne = origMethods.convFindOne;
    DirectConversation.find = origMethods.convFind;
    DirectConversation.findById = origMethods.convFindById;
    DirectConversation.create = origMethods.convCreate;
    DirectConversation.updateOne = origMethods.convUpdateOne;
    DirectConversation.findByIdAndUpdate = origMethods.convFindByIdAndUpdate;
    EncryptedMessage.findOne = origMethods.msgFindOne;
    EncryptedMessage.find = origMethods.msgFind;
    EncryptedMessage.create = origMethods.msgCreate;
    EncryptedMessage.countDocuments = origMethods.msgCount;
    EncryptedMessage.aggregate = origMethods.msgAgg;
    EncryptedMessage.updateMany = origMethods.msgUpdateMany;

    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
  });

  test("Server rejects unauthenticated sockets, forged signatures, plaintext leaks, and non-bonded peers", async () => {
    // 1. Unauthenticated socket rejected on /direct
    await assert.rejects(
      new Promise((resolve, reject) => {
        const s = ioClient(`${baseUrl}/direct`, { reconnection: false });
        s.on("connect", () => {
          s.close();
          resolve("connected");
        });
        s.on("connect_error", (err) => {
          s.close();
          reject(err);
        });
      }),
      /Authentication required/,
    );

    // 2. Publish Alice and Bob public key bundles
    const aliceKeys = makeLocalUserIdentity();
    const bobKeys = makeLocalUserIdentity();

    // Reject if privateKey leaked into upload
    const leakRes = await fetch(`${baseUrl}/api/e2ee/keys/bundle`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "auth-token": aliceToken },
      body: JSON.stringify({
        ...aliceKeys.publicBundle,
        privateKey: aliceKeys.identityDh.secretKey,
      }),
    });
    assert.equal(leakRes.status, 400);

    // Reject invalid Ed25519 signature
    const badSigBundle = structuredClone(aliceKeys.publicBundle);
    badSigBundle.signedPreKey.signature = Buffer.alloc(64, 1).toString("base64");
    const badSigRes = await fetch(`${baseUrl}/api/e2ee/keys/bundle`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "auth-token": aliceToken },
      body: JSON.stringify(badSigBundle),
    });
    assert.equal(badSigRes.status, 400);

    const putAlice = await fetch(`${baseUrl}/api/e2ee/keys/bundle`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "auth-token": aliceToken },
      body: JSON.stringify(aliceKeys.publicBundle),
    });
    assert.equal(putAlice.status, 200);

    const putBob = await fetch(`${baseUrl}/api/e2ee/keys/bundle`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "auth-token": bobToken },
      body: JSON.stringify(bobKeys.publicBundle),
    });
    assert.equal(putBob.status, 200);

    // Non-bonded Eve cannot fetch Bob's public keys or open conversation
    const eveBundleRes = await fetch(`${baseUrl}/api/e2ee/keys/bundle/${bobId}`, {
      headers: { "auth-token": eveToken },
    });
    assert.equal(eveBundleRes.status, 403);

    const eveConvRes = await fetch(`${baseUrl}/api/direct-chat/conversations/${bobId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "auth-token": eveToken },
      body: JSON.stringify({}),
    });
    assert.equal(eveConvRes.status, 403);

    // Alice opens bonded conversation with Bob
    const initConvRes = await fetch(`${baseUrl}/api/direct-chat/conversations/${bobId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "auth-token": aliceToken },
      body: JSON.stringify({}),
    });
    assert.equal(initConvRes.status, 200);
    const { conversation } = await initConvRes.json();

    // Non-bonded Eve cannot read Alice-Bob encrypted conversation messages
    const eveMsgsRes = await fetch(
      `${baseUrl}/api/direct-chat/conversations/${conversation.conversationId}/messages`,
      { headers: { "auth-token": eveToken } },
    );
    assert.equal(eveMsgsRes.status, 403);

    // Plaintext in REST message endpoint is rejected
    const plaintextRestRes = await fetch(
      `${baseUrl}/api/direct-chat/conversations/${conversation.conversationId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "auth-token": aliceToken },
        body: JSON.stringify({ text: "Oops forgot encryption" }),
      },
    );
    assert.equal(plaintextRestRes.status, 400);

    // Connect Alice, Bob, and Eve to authenticated /direct sockets
    const connectAuthed = (token) =>
      new Promise((resolve, reject) => {
        const s = ioClient(`${baseUrl}/direct`, { auth: { token }, reconnection: false });
        s.on("connect", () => resolve(s));
        s.on("connect_error", reject);
      });

    const [aliceSocket, bobSocket, eveSocket] = await Promise.all([
      connectAuthed(aliceToken),
      connectAuthed(bobToken),
      connectAuthed(eveToken),
    ]);

    try {
      const eveReceived = [];
      eveSocket.on("direct:message", (env) => eveReceived.push(env));

      const bobReceivedPromise = new Promise((resolve) => {
        bobSocket.once("direct:message", resolve);
      });

      // Alice fetches Bob's public bundle (consumes OPK) and encrypts SECRET_TEXT client-side
      const bobBundleRes = await fetch(`${baseUrl}/api/e2ee/keys/bundle/${bobId}?consume=true`, {
        headers: { "auth-token": aliceToken },
      });
      assert.equal(bobBundleRes.status, 200);
      const bobPublicForAlice = await bobBundleRes.json();
      assert.equal(bobPublicForAlice.oneTimePreKey.keyId, 101);

      const SECRET_TEXT = "Meet me at the cafe at 5pm - never touches server!";
      const { sessionState: aliceSession } = initiateX3dhSession({
        myIdentityBundle: aliceKeys,
        peerPublicBundle: bobPublicForAlice,
        keyEpoch: conversation.keyEpoch,
      });

      const { envelope } = await ratchetEncrypt({
        sessionState: aliceSession,
        plaintextText: SECRET_TEXT,
        conversationId: conversation.conversationId,
        senderId: aliceId,
        recipientId: bobId,
        senderKeyFingerprint: aliceKeys.fingerprint,
        clientMessageId: "live-e2ee-msg-1",
      });

      // Plaintext must never appear in the wire payload sent to Socket.IO
      assert.equal(JSON.stringify(envelope).includes(SECRET_TEXT), false);

      // Plaintext over Socket.IO is rejected
      const badSockAck = await new Promise((resolve) => {
        aliceSocket.emit(
          "direct:send",
          { conversationId: conversation.conversationId, plaintext: "leak" },
          resolve,
        );
      });
      assert.equal(badSockAck.ok, false);

      // Eve trying to send into Alice-Bob conversation over Socket.IO gets 403
      const eveSockAck = await new Promise((resolve) => {
        eveSocket.emit(
          "direct:send",
          { conversationId: conversation.conversationId, envelope },
          resolve,
        );
      });
      assert.equal(eveSockAck.ok, false);
      assert.equal(eveSockAck.status, 403);

      // Send legitimate encrypted envelope from Alice to Bob
      const sendAck = await new Promise((resolve) => {
        aliceSocket.emit(
          "direct:send",
          { conversationId: conversation.conversationId, envelope },
          resolve,
        );
      });
      assert.equal(sendAck.ok, true);

      const deliveredToBob = await bobReceivedPromise;
      // Eve must NEVER receive private direct:message events
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(eveReceived.length, 0);

      // Inspect stored DB record: zero plaintext, zero private keys
      assert.equal(stores.messages.length, 1);
      const storedSerialized = JSON.stringify(stores.messages[0]);
      assert.equal(storedSerialized.includes(SECRET_TEXT), false);
      assert.equal(storedSerialized.includes(aliceKeys.identityDh.secretKey), false);
      assert.equal(storedSerialized.includes(bobKeys.identityDh.secretKey), false);

      // Bob decrypts the received envelope locally on his device
      const bobSession = respondX3dhSession({
        myIdentityBundle: bobKeys,
        x3dhHeader: deliveredToBob.x3dhHeader,
        firstRatchetPublicKey: deliveredToBob.ratchetPublicKey,
        keyEpoch: deliveredToBob.keyEpoch,
        sessionId: deliveredToBob.sessionId,
      });
      const decryptedByBob = await ratchetDecrypt({
        sessionState: bobSession,
        envelope: deliveredToBob,
        recipientId: bobId,
      });
      assert.equal(decryptedByBob.payload.text, SECRET_TEXT);

      // Verify Bob replies cleanly and per-pair Bond Score increases uniquely for Alice-Bob vs Alice-Charlie
      assert.equal(deliveredToBob.bondScore, 4); // +1 base + +3 new day spark

      const bobReply = await ratchetEncrypt({
        sessionState: bobSession,
        plaintextText: "Replying securely back to Alice",
        conversationId: conversation.conversationId,
        senderId: bobId,
        recipientId: aliceId,
        senderKeyFingerprint: bobKeys.fingerprint,
        clientMessageId: "live-e2ee-msg-2",
      });
      const bobReplyRes = await fetch(
        `${baseUrl}/api/direct-chat/conversations/${conversation.conversationId}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "auth-token": bobToken },
          body: JSON.stringify(bobReply.envelope),
        },
      );
      assert.equal(bobReplyRes.status, 201);
      const bobReplyJson = await bobReplyRes.json();
      assert.equal(bobReplyJson.message.bondScore, 6); // +1 base + +1 reply bonus

      // Also verify Alice <-> Charlie keeps its own completely independent Bond Score
      const charlieKeys = makeLocalUserIdentity();
      const charlieConvRes = await fetch(`${baseUrl}/api/direct-chat/conversations/${charlieId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "auth-token": aliceToken },
        body: JSON.stringify({}),
      });
      assert.equal(charlieConvRes.status, 200);
      const { conversation: charlieConv } = await charlieConvRes.json();
      assert.equal(charlieConv.bondScore, 0);

      const { sessionState: aliceCharlieSession } = initiateX3dhSession({
        myIdentityBundle: aliceKeys,
        peerPublicBundle: {
          identityDhKey: charlieKeys.identityDh.publicKey,
          identitySigningKey: charlieKeys.identitySigning.publicKey,
          signedPreKey: charlieKeys.publicBundle.signedPreKey,
        },
        keyEpoch: 1,
      });
      const charlieMsg = await ratchetEncrypt({
        sessionState: aliceCharlieSession,
        plaintextText: "Hey Charlie",
        conversationId: charlieConv.conversationId,
        senderId: aliceId,
        recipientId: charlieId,
        senderKeyFingerprint: aliceKeys.fingerprint,
        clientMessageId: "alice-charlie-1",
      });
      const sendCharlieRes = await fetch(
        `${baseUrl}/api/direct-chat/conversations/${charlieConv.conversationId}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "auth-token": aliceToken },
          body: JSON.stringify(charlieMsg.envelope),
        },
      );
      assert.equal(sendCharlieRes.status, 201);

      // Verify Alice sees different pair Bond Scores in /api/direct-chat/conversations and /api/users
      const listConvRes = await fetch(`${baseUrl}/api/direct-chat/conversations`, {
        headers: { "auth-token": aliceToken },
      });
      const { conversations: aliceConvs } = await listConvRes.json();
      const bobConvSummary = aliceConvs.find((c) => c.peer._id === bobId);
      const charlieConvSummary = aliceConvs.find((c) => c.peer._id === charlieId);
      assert.equal(bobConvSummary.bondScore, 6);
      assert.equal(charlieConvSummary.bondScore, 4);

      const bondsListRes = await fetch(`${baseUrl}/api/users`, {
        headers: { "auth-token": aliceToken },
      });
      const { bonds: aliceBonds } = await bondsListRes.json();
      assert.equal(aliceBonds.find((b) => b._id.toString() === bobId).bondScore, 6);
      assert.equal(aliceBonds.find((b) => b._id.toString() === charlieId).bondScore, 4);

      // Check Bond Score calculation helper awards reply and daily bonuses deterministically
      assert.equal(
        computeBondScoreDelta({
          lastMessageSender: aliceId,
          lastScoreDay: "2026-12-14",
          senderId: bobId,
          now: new Date("2026-12-15T01:00:00Z"),
        }).delta,
        5,
      );

      // Key rotation endpoint increments epoch cleanly
      const rotRes = await fetch(
        `${baseUrl}/api/direct-chat/conversations/${conversation.conversationId}/rotate`,
        {
          method: "POST",
          headers: { "auth-token": aliceToken },
        },
      );
      assert.equal(rotRes.status, 200);
      const rotJson = await rotRes.json();
      assert.equal(rotJson.keyEpoch, 2);

      // Unread count & mark-read flow for Bob
      const unreadBefore = await fetch(`${baseUrl}/api/direct-chat/unread-count`, {
        headers: { "auth-token": bobToken },
      });
      assert.equal((await unreadBefore.json()).unreadCount, 1);

      const markReadRes = await fetch(
        `${baseUrl}/api/direct-chat/conversations/${conversation.conversationId}/read`,
        { method: "POST", headers: { "auth-token": bobToken } },
      );
      assert.equal(markReadRes.status, 200);
      assert.equal((await markReadRes.json()).markedRead, 1);

      const unreadAfter = await fetch(`${baseUrl}/api/direct-chat/unread-count`, {
        headers: { "auth-token": bobToken },
      });
      assert.equal((await unreadAfter.json()).unreadCount, 0);

      // Zero-knowledge encrypted backup route rejects plaintext/passphrase and stores ciphertext only
      const backupPayload = await encryptKeyBackupBlob("my-recovery-pin", aliceId, aliceKeys, 100000);
      const badBackupRes = await fetch(`${baseUrl}/api/e2ee/keys/backup`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "auth-token": aliceToken },
        body: JSON.stringify({ ...backupPayload, passphrase: "leak" }),
      });
      assert.equal(badBackupRes.status, 400);

      const putBackupRes = await fetch(`${baseUrl}/api/e2ee/keys/backup`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "auth-token": aliceToken },
        body: JSON.stringify(backupPayload),
      });
      assert.equal(putBackupRes.status, 200);

      const getBackupRes = await fetch(`${baseUrl}/api/e2ee/keys/backup`, {
        headers: { "auth-token": aliceToken },
      });
      assert.equal(getBackupRes.status, 200);
      const fetchedBackup = await getBackupRes.json();
      const restoredKeys = await decryptKeyBackupBlob("my-recovery-pin", aliceId, fetchedBackup.backup);
      assert.equal(restoredKeys.identityDh.secretKey, aliceKeys.identityDh.secretKey);
    } finally {
      aliceSocket.disconnect();
      bobSocket.disconnect();
      eveSocket.disconnect();
    }
  });

  test("Automatic key setup, restore + SPK/OPK refresh + epoch rotation, wrong-password/network rules, and Pending message queue", async () => {
    function createFakeIndexedDB() {
      const profiles = new Map();
      let activeProfile = "default";
      const schemas = new Map();

      const getActiveStoreData = () => {
        if (!profiles.has(activeProfile)) profiles.set(activeProfile, new Map());
        return profiles.get(activeProfile);
      };

      const makeReq = (executor) => {
        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          try {
            req.result = executor();
            req.onsuccess?.({ target: req });
          } catch (err) {
            req.error = err;
            req.onerror?.({ target: req });
          }
        });
        return req;
      };

      const ensureStore = (name) => {
        const storeData = getActiveStoreData();
        if (!storeData.has(name)) storeData.set(name, new Map());
        return storeData.get(name);
      };

      const db = {
        objectStoreNames: {
          contains: (name) => schemas.has(name),
        },
        createObjectStore(name, opts) {
          schemas.set(name, { keyPath: opts?.keyPath || "id", indexes: new Map() });
          ensureStore(name);
          return {
            createIndex(indexName, keyPath) {
              schemas.get(name).indexes.set(indexName, keyPath);
            },
          };
        },
        transaction(storeName) {
          const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
          const map = ensureStore(storeName);
          const schema = schemas.get(storeName);

          const wrapOp = (fn) => {
            const req = makeReq(fn);
            queueMicrotask(() => tx.oncomplete?.({ target: tx }));
            return req;
          };

          const makeIndexView = (indexName) => {
            const field = schema.indexes.get(indexName);
            return {
              getAll: (val) =>
                wrapOp(() => Array.from(map.values()).filter((r) => r[field] === val)),
              getAllKeys: (val) =>
                wrapOp(() =>
                  Array.from(map.entries())
                    .filter(([, r]) => r[field] === val)
                    .map(([k]) => k),
                ),
            };
          };

          tx.objectStore = () => ({
            get: (key) => wrapOp(() => map.get(key)),
            put: (value) =>
              wrapOp(() => {
                const key = value[schema.keyPath];
                map.set(key, value);
                return key;
              }),
            delete: (key) => wrapOp(() => map.delete(key)),
            index: makeIndexView,
          });

          return tx;
        },
      };

      return {
        open() {
          const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
          queueMicrotask(() => {
            req.onupgradeneeded?.({ target: req });
            req.onsuccess?.({ target: req });
          });
          return req;
        },
        useProfile(name) {
          activeProfile = name;
        },
        resetProfileData() {
          profiles.set(activeProfile, new Map());
        },
        dumpStore(name) {
          return Array.from((getActiveStoreData().get(name) || new Map()).values());
        },
      };
    }

    const fakeIdb = createFakeIndexedDB();
    globalThis.indexedDB = fakeIdb;
    globalThis.__SVE_API_BASE_URL__ = baseUrl;

    const manager = await import("../../frontend/src/crypto/e2eeManager.js");
    const {
      ensureLocalIdentity,
      flushPendingMessages,
      getPendingMessagesForConversation,
      processEncryptedEnvelopes,
      sendEncryptedMessage,
      setupKeysOnAuth,
    } = manager;

    // Fresh user Dan (never had E2EE keys) bonded with Alice
    const danId = new mongoose.Types.ObjectId().toString();
    const danToken = jwt.sign({ user: { id: danId } }, process.env.JWT_SECRET);
    const aliceDoc = stores.users.get(aliceId);
    aliceDoc.bonds.push(danId);
    stores.users.set(danId, { _id: danId, username: "dan", bonds: [aliceId], bio: "" });

    // Clear Alice's server bundle/conversations to test automated signup + restore cleanly
    stores.bundles.delete(aliceId);
    stores.conversations.clear();
    stores.messages.length = 0;

    // 1. Alice signs up with 5-char password ("pass1") on Profile 1: keys + backup created silently & serialized
    fakeIdb.useProfile("alice-p1");
    const [setup1, setup2] = await Promise.all([
      setupKeysOnAuth({ userId: aliceId, password: "pass1", token: aliceToken }),
      ensureLocalIdentity(aliceId, aliceToken),
    ]);
    assert.equal(setup1.status, "ready");
    assert.equal(setup2.status, "ready");
    assert.equal(setup1.identity.fingerprint, setup2.identity.fingerprint);
    const origFingerprint = setup1.identity.fingerprint;
    const origSpkId = setup1.identity.activeSpkId;
    const origBackupBeforeWrongPass = stores.bundles.get(aliceId).encryptedBackup.encryptedBlob;

    // 2. Alice opens conversation with Dan BEFORE Dan has any keys -> input works -> Pending stored encrypted in IndexedDB
    const danConvRes = await fetch(`${baseUrl}/api/direct-chat/conversations/${danId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "auth-token": aliceToken },
      body: JSON.stringify({}),
    });
    const { conversation: aliceDanConv } = await danConvRes.json();

    const pendingMsg = await sendEncryptedMessage({
      userId: aliceId,
      peerId: danId,
      conversationId: aliceDanConv.conversationId,
      keyEpoch: aliceDanConv.keyEpoch,
      plaintext: "Welcome when you log in Dan!",
      token: aliceToken,
    });
    assert.equal(pendingMsg.pending, true);
    assert.equal(stores.messages.length, 0); // NOT sent to server yet

    // Pending row in IndexedDB must NOT expose plaintext AND cachedMessages must NOT cache it as sent yet
    const pendingRowsRaw = JSON.stringify(fakeIdb.dumpStore("pendingOutgoing"));
    assert.equal(pendingRowsRaw.includes("Welcome when you log in Dan!"), false);
    assert.equal(fakeIdb.dumpStore("cachedMessages").length, 0);

    // 3. Saved token on a fresh browser profile (no local keys) with server backup -> must ask to log in again & NOT overwrite backup
    fakeIdb.useProfile("alice-saved-token-no-keys");
    const savedTokenCheck = await ensureLocalIdentity(aliceId, aliceToken);
    assert.equal(savedTokenCheck.status, "needs_login");
    assert.equal(
      stores.bundles.get(aliceId).encryptedBackup.encryptedBlob,
      origBackupBeforeWrongPass,
    );

    // 4. Network error during setupKeysOnAuth must NOT overwrite server backup or generate fresh keys
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (String(url).includes("/api/e2ee/keys/backup")) {
        return new Response(JSON.stringify({ error: "Upstream unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return realFetch(url, opts);
    };
    await assert.rejects(
      setupKeysOnAuth({ userId: aliceId, password: "pass1", token: aliceToken }),
    );
    globalThis.fetch = realFetch;
    assert.equal(stores.bundles.get(aliceId).identityDhKey, setup1.identity.identityDh.publicKey);
    assert.equal(
      stores.bundles.get(aliceId).encryptedBackup.encryptedBlob,
      origBackupBeforeWrongPass,
    );

    // 5. Correct password login on a fresh profile restores same identity, publishes new SPK, replaces OPKs, and rotates epochs
    fakeIdb.useProfile("alice-p3-restored");
    const oldOpkIds = stores.bundles.get(aliceId).oneTimePreKeys.map((k) => k.keyId);
    const epochBeforeRestore = aliceDanConv.keyEpoch;
    const restoredAlice = await setupKeysOnAuth({
      userId: aliceId,
      password: "pass1",
      token: aliceToken,
    });
    assert.equal(restoredAlice.status, "ready");
    assert.equal(restoredAlice.restored, true);
    assert.equal(restoredAlice.identity.fingerprint, origFingerprint);
    assert.ok(restoredAlice.identity.activeSpkId > origSpkId);

    const newServerBundle = stores.bundles.get(aliceId);
    assert.equal(newServerBundle.signedPreKey.keyId, restoredAlice.identity.activeSpkId);
    assert.equal(newServerBundle.oneTimePreKeys.length, 20);
    // Replaced OPKs match restored device's private OPKs (none of old stale OPKs left)
    assert.notDeepEqual(
      newServerBundle.oneTimePreKeys.map((k) => k.keyId),
      oldOpkIds,
    );
    // Conversation epoch rotated
    const convAfterRestore = await DirectConversation.findById(aliceDanConv.conversationId);
    assert.equal(convAfterRestore.keyEpoch, epochBeforeRestore + 1);

    // 6. Wrong-password decrypt (old passphrase backup) creates fresh keys instead
    fakeIdb.useProfile("alice-wrong-pass");
    const wrongPassReset = await setupKeysOnAuth({
      userId: aliceId,
      password: "different-password",
      token: aliceToken,
    });
    assert.equal(wrongPassReset.status, "ready");
    assert.equal(wrongPassReset.restored, false);
    assert.notEqual(wrongPassReset.identity.fingerprint, origFingerprint);

    // Switch back to Alice's Profile 1, where she ALREADY had a pending message queued before Dan ever signed up!
    // Re-sync Alice Profile 1 against the latest server epoch cleanly
    fakeIdb.useProfile("alice-p1");
    await setupKeysOnAuth({ userId: aliceId, password: "pass1", token: aliceToken });
    const convBeforeDanJoin = await DirectConversation.findById(aliceDanConv.conversationId);

    // Verify Alice Profile 1 still holds her Pending message encrypted in IndexedDB (not cached as sent yet)
    const pendingBeforeDan = await getPendingMessagesForConversation(
      aliceId,
      aliceDanConv.conversationId,
    );
    assert.equal(pendingBeforeDan.length, 1);
    assert.equal(pendingBeforeDan[0].clientMessageId, pendingMsg.clientMessageId);

    // Dan signs up on Profile 2 ("dan-p2") -> creates keys silently!
    fakeIdb.useProfile("dan-p2");
    const danSetup = await setupKeysOnAuth({
      userId: danId,
      password: "dan-pass-1",
      token: danToken,
    });
    assert.equal(danSetup.status, "ready");

    // Back on Alice Profile 1: flush Pending using the EXACT same clientMessageId
    fakeIdb.useProfile("alice-p1");
    const flushed = await flushPendingMessages({
      userId: aliceId,
      peerId: danId,
      conversationId: aliceDanConv.conversationId,
      keyEpoch: convBeforeDanJoin.keyEpoch,
      token: aliceToken,
    });
    assert.equal(flushed.length, 1);
    assert.equal(flushed[0].clientMessageId, pendingMsg.clientMessageId);
    assert.equal(flushed[0].pending, false);
    assert.equal(fakeIdb.dumpStore("pendingOutgoing").length, 0);
    assert.equal(fakeIdb.dumpStore("cachedMessages").length, 1);
    assert.equal(
      JSON.stringify(stores.messages).includes("Welcome when you log in Dan!"),
      false,
    );

    // Switch back to Dan's Profile 2 and decrypt Alice's flushed message cleanly
    fakeIdb.useProfile("dan-p2");
    const msgRes = await fetch(
      `${baseUrl}/api/direct-chat/conversations/${aliceDanConv.conversationId}/messages`,
      { headers: { "auth-token": danToken } },
    );
    const msgJson = await msgRes.json();
    const danDecrypted = await processEncryptedEnvelopes({
      userId: danId,
      peerId: aliceId,
      conversationId: aliceDanConv.conversationId,
      envelopes: msgJson.messages,
      token: danToken,
    });
    assert.equal(danDecrypted.at(-1).text, "Welcome when you log in Dan!");
    assert.equal(danDecrypted.at(-1).decryptionStatus, "ok");
  });
}
