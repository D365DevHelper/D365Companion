// Minimal in-memory IDBFactory for pure-module tests: open / onupgradeneeded / get, put, delete on named stores.
export function fakeIdb() {
  const dbs = new Map();
  const request = (fn) => { const r = {}; queueMicrotask(() => { try { r.result = fn(r); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } }); return r; };
  return {
    open(name) {
      return request((r) => {
        let db = dbs.get(name);
        if (!db) {
          const stores = new Map();
          db = { objectStoreNames: { contains: (s) => stores.has(s) }, createObjectStore: (s) => stores.set(s, new Map()), close() {},
            transaction: (s) => ({ objectStore: () => { const m = stores.get(s); return {
              get: (k) => request(() => m.get(k)), put: (v, k) => request(() => { m.set(k, structuredClone(v)); return k; }), delete: (k) => request(() => { m.delete(k); }) }; } }) };
          dbs.set(name, db);
          r.result = db; r.onupgradeneeded?.();
        }
        return db;
      });
    },
  };
}
