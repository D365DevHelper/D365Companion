// The pairing code (the one stored secret) lives in an extension-origin IndexedDB, not in storage.local: content scripts run
// inside every F&O tab and can read storage.local, but they have the page's IndexedDB, never this one. `idb` is injectable (tests).
export const SECRETS_DB = "companion-secrets";
const STORE = "secrets";

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

async function run(mode, fn, idb) {
  const open = idb.open(SECRETS_DB, 1);
  open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE); };
  const db = await wrap(open);
  try {
    const tx = db.transaction(STORE, mode);
    const out = await wrap(fn(tx.objectStore(STORE)));
    return out;
  } finally { db.close(); }
}

export const getSecret = (key, idb = globalThis.indexedDB) => run("readonly", (s) => s.get(key), idb);
export const putSecret = (key, value, idb = globalThis.indexedDB) => run("readwrite", (s) => s.put(value, key), idb);
export const deleteSecret = (key, idb = globalThis.indexedDB) => run("readwrite", (s) => s.delete(key), idb);
