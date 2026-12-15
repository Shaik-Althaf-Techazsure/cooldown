// Encrypted on-device storage. Only numbers are stored, never camera frames.
// Each value is encrypted with AES-GCM under a key that is created on this device,
// marked non-extractable, and kept in IndexedDB.

const DB_NAME = 'cooldown';
const STORE = 'kv';
const KEY_ID = '__key';

let dbPromise = null;
let keyPromise = null;
const memory = {};

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function getKey() {
  if (!keyPromise) {
    keyPromise = (async () => {
      let key = await tx('readonly', (s) => s.get(KEY_ID));
      if (!key) {
        key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        await tx('readwrite', (s) => s.put(key, KEY_ID));
      }
      return key;
    })();
  }
  return keyPromise;
}

const secure = typeof window !== 'undefined' && !!(window.isSecureContext && window.crypto?.subtle && window.indexedDB);

export const store = {
  secure,

  async get(name, fallback) {
    if (!secure) return name in memory ? structuredClone(memory[name]) : fallback;
    try {
      const rec = await tx('readonly', (s) => s.get(name));
      if (!rec) return fallback;
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, await getKey(), rec.ct);
      return JSON.parse(new TextDecoder().decode(plain));
    } catch (err) {
      console.warn('Could not read', name, err);
      return fallback;
    }
  },

  async set(name, value) {
    if (!secure) {
      memory[name] = structuredClone(value);
      return;
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(JSON.stringify(value));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(), data);
    await tx('readwrite', (s) => s.put({ iv, ct }, name));
  },

  async clearAll() {
    if (!secure) {
      for (const k of Object.keys(memory)) delete memory[k];
      return;
    }
    await tx('readwrite', (s) => s.clear());
    keyPromise = null;
  },
};

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
