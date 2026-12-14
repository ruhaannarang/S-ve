import { bytesToUtf8, fromBase64, randomBytes, toBase64, utf8ToBytes } from "./primitives.js";

const DB_NAME = "sve_e2ee_keystore_v1";
const DB_VERSION = 2;

const STORES = {
  IDENTITIES: "identities",
  CONVERSATIONS: "conversations",
  PEER_TRUST: "peerTrust",
  LOCAL_WRAPPERS: "localWrappers",
  CACHED_MESSAGES: "cachedMessages",
  PENDING_OUTGOING: "pendingOutgoing",
};

let openDbPromise = null;

function openKeystoreDb() {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is not available in this environment"));
  }
  if (openDbPromise) return openDbPromise;

  openDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.IDENTITIES)) {
        db.createObjectStore(STORES.IDENTITIES, { keyPath: "userId" });
      }
      if (!db.objectStoreNames.contains(STORES.CONVERSATIONS)) {
        const convStore = db.createObjectStore(STORES.CONVERSATIONS, { keyPath: "id" });
        convStore.createIndex("byUser", "userId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.PEER_TRUST)) {
        const trustStore = db.createObjectStore(STORES.PEER_TRUST, { keyPath: "id" });
        trustStore.createIndex("byUser", "userId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.LOCAL_WRAPPERS)) {
        db.createObjectStore(STORES.LOCAL_WRAPPERS, { keyPath: "userId" });
      }
      if (!db.objectStoreNames.contains(STORES.CACHED_MESSAGES)) {
        const msgStore = db.createObjectStore(STORES.CACHED_MESSAGES, { keyPath: "id" });
        msgStore.createIndex("byUserConversation", "userConvKey", { unique: false });
        msgStore.createIndex("byUser", "userId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.PENDING_OUTGOING)) {
        const pendingStore = db.createObjectStore(STORES.PENDING_OUTGOING, { keyPath: "id" });
        pendingStore.createIndex("byUserConversation", "userConvKey", { unique: false });
        pendingStore.createIndex("byUser", "userId", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      openDbPromise = null;
      reject(request.error || new Error("Failed to open IndexedDB keystore"));
    };
  });

  return openDbPromise;
}

function runTx(storeName, mode, operation) {
  return openKeystoreDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = operation(store);
        let reqResult;

        if (req && typeof req === "object" && "onsuccess" in req) {
          req.onsuccess = () => {
            reqResult = req.result;
          };
          req.onerror = () => reject(req.error);
        }

        tx.oncomplete = () => resolve(reqResult);
        tx.onerror = () => reject(tx.error || new Error(`IndexedDB error in ${storeName}`));
        tx.onabort = () => reject(tx.error || new Error(`IndexedDB transaction aborted in ${storeName}`));
      }),
  );
}

export async function getIdentityRecord(userId) {
  return runTx(STORES.IDENTITIES, "readonly", (store) => store.get(String(userId)));
}

export async function saveIdentityRecord(identityRecord) {
  return runTx(STORES.IDENTITIES, "readwrite", (store) =>
    store.put({ ...identityRecord, userId: String(identityRecord.userId) }),
  );
}

export async function getConversationState(userId, conversationId) {
  const id = `${userId}:${conversationId}`;
  return runTx(STORES.CONVERSATIONS, "readonly", (store) => store.get(id));
}

export async function saveConversationState(userId, conversationId, state) {
  const id = `${userId}:${conversationId}`;
  return runTx(STORES.CONVERSATIONS, "readwrite", (store) =>
    store.put({
      ...state,
      id,
      userId: String(userId),
      conversationId: String(conversationId),
    }),
  );
}

export async function getPeerTrust(userId, peerId) {
  const id = `${userId}:${peerId}`;
  return runTx(STORES.PEER_TRUST, "readonly", (store) => store.get(id));
}

export async function savePeerTrust(userId, peerId, trustRecord) {
  const id = `${userId}:${peerId}`;
  return runTx(STORES.PEER_TRUST, "readwrite", (store) =>
    store.put({
      ...trustRecord,
      id,
      userId: String(userId),
      peerId: String(peerId),
    }),
  );
}

/**
 * Generates or retrieves a non-extractable Web Crypto AES-256-GCM key stored in IndexedDB
 * so locally cached message history is also encrypted at rest inside browser storage.
 */
async function getOrCreateLocalWrappingKey(userId) {
  const existing = await runTx(STORES.LOCAL_WRAPPERS, "readonly", (store) =>
    store.get(String(userId)),
  );
  if (existing?.key) return existing.key;

  const key = await globalThis.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  await runTx(STORES.LOCAL_WRAPPERS, "readwrite", (store) =>
    store.put({ userId: String(userId), key }),
  );
  return key;
}

export async function cacheDecryptedMessage({
  userId,
  conversationId,
  clientMessageId,
  record,
}) {
  const wrapKey = await getOrCreateLocalWrappingKey(userId);
  const iv = randomBytes(12);
  const userConvKey = `${userId}:${conversationId}`;
  const id = `${userConvKey}:${clientMessageId}`;
  const aad = utf8ToBytes(`S+ve-LocalCache-v1:${id}`);

  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
    wrapKey,
    utf8ToBytes(JSON.stringify(record)),
  );

  await runTx(STORES.CACHED_MESSAGES, "readwrite", (store) =>
    store.put({
      id,
      userId: String(userId),
      userConvKey,
      clientMessageId: String(clientMessageId),
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(cipherBuf)),
    }),
  );
}

export async function getCachedMessagesMap(userId, conversationId) {
  const userConvKey = `${userId}:${conversationId}`;
  const rows = await runTx(STORES.CACHED_MESSAGES, "readonly", (store) =>
    store.index("byUserConversation").getAll(userConvKey),
  );
  if (!Array.isArray(rows) || rows.length === 0) return new Map();

  const wrapKey = await getOrCreateLocalWrappingKey(userId);
  const decoded = new Map();

  for (const row of rows) {
    try {
      const aad = utf8ToBytes(`S+ve-LocalCache-v1:${row.id}`);
      const plainBuf = await globalThis.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(row.iv), additionalData: aad, tagLength: 128 },
        wrapKey,
        fromBase64(row.ciphertext),
      );
      decoded.set(row.clientMessageId, JSON.parse(bytesToUtf8(new Uint8Array(plainBuf))));
    } catch {
      // Skip corrupted local cache entry cleanly
    }
  }

  return decoded;
}

export async function savePendingOutgoingEncrypted({
  userId,
  conversationId,
  peerId,
  clientMessageId,
  plaintext,
  createdAt,
}) {
  const wrapKey = await getOrCreateLocalWrappingKey(userId);
  const iv = randomBytes(12);
  const userConvKey = `${userId}:${conversationId}`;
  const id = `${userConvKey}:${clientMessageId}`;
  const aad = utf8ToBytes(`S+ve-Pending-v1:${id}`);

  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
    wrapKey,
    utf8ToBytes(
      JSON.stringify({
        clientMessageId: String(clientMessageId),
        conversationId: String(conversationId),
        peerId: String(peerId),
        plaintext,
        createdAt,
      }),
    ),
  );

  await runTx(STORES.PENDING_OUTGOING, "readwrite", (store) =>
    store.put({
      id,
      userId: String(userId),
      userConvKey,
      clientMessageId: String(clientMessageId),
      createdAt,
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(cipherBuf)),
    }),
  );
}

export async function getPendingOutgoingList(userId, conversationId) {
  const userConvKey = `${userId}:${conversationId}`;
  const rows = await runTx(STORES.PENDING_OUTGOING, "readonly", (store) =>
    store.index("byUserConversation").getAll(userConvKey),
  );
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const wrapKey = await getOrCreateLocalWrappingKey(userId);
  const items = [];

  for (const row of rows) {
    try {
      const aad = utf8ToBytes(`S+ve-Pending-v1:${row.id}`);
      const plainBuf = await globalThis.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(row.iv), additionalData: aad, tagLength: 128 },
        wrapKey,
        fromBase64(row.ciphertext),
      );
      items.push(JSON.parse(bytesToUtf8(new Uint8Array(plainBuf))));
    } catch {
      // Ignore unreadable local pending entry
    }
  }

  return items.sort(
    (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
  );
}

export async function removePendingOutgoing({ userId, conversationId, clientMessageId }) {
  const id = `${userId}:${conversationId}:${clientMessageId}`;
  await runTx(STORES.PENDING_OUTGOING, "readwrite", (store) => store.delete(id));
}

export async function clearUserSessions(userId) {
  const db = await openKeystoreDb();
  const uid = String(userId);
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.CONVERSATIONS, "readwrite");
    const store = tx.objectStore(STORES.CONVERSATIONS);
    const req = store.index("byUser").getAllKeys(uid);
    req.onsuccess = () => {
      for (const key of req.result || []) {
        store.delete(key);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function wipeUserKeystore(userId) {
  const db = await openKeystoreDb();
  const uid = String(userId);

  const deleteByUserIndex = (storeName) =>
    new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      const req = store.index("byUser").getAllKeys(uid);
      req.onsuccess = () => {
        for (const key of req.result || []) {
          store.delete(key);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

  await Promise.all([
    runTx(STORES.IDENTITIES, "readwrite", (store) => store.delete(uid)),
    runTx(STORES.LOCAL_WRAPPERS, "readwrite", (store) => store.delete(uid)),
    deleteByUserIndex(STORES.CONVERSATIONS),
    deleteByUserIndex(STORES.PEER_TRUST),
    deleteByUserIndex(STORES.CACHED_MESSAGES),
    deleteByUserIndex(STORES.PENDING_OUTGOING),
  ]);
}
