// IndexedDB cache `companion` (plan section 6): stores entities (key env id), fields (key env id + entity), catalog, guides.
// Metadata is read once per environment and refreshed only by "Refresh metadata". Rows are never stored here.
// `idb` is injectable (an IDBFactory) so the module is testable without a browser.
export const DB_NAME = "companion";
export const DB_VERSION = 1;
export const STORES = ["entities", "fields", "catalog", "guides"];

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
const fieldKey = (envId, entity) => `${envId}\u0000${entity}`;

export function openCache(idb = globalThis.indexedDB) {
  const req = idb.open(DB_NAME, DB_VERSION);
  req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
  return wrap(req).then(api);
}

function api(db) {
  const get = async (store, key) => wrap(db.transaction(store).objectStore(store).get(key));
  const put = async (store, key, value) => { const tx = db.transaction(store, "readwrite"); tx.objectStore(store).put(value, key); await done(tx); };
  return {
    close: () => db.close(),
    /** { list, at } or undefined */
    getEntities: (envId) => get("entities", envId),
    putEntities: (envId, list) => put("entities", envId, { list, at: Date.now() }),
    getFields: (envId, entity) => get("fields", fieldKey(envId, entity)),
    putFields: (envId, entity, value) => put("fields", fieldKey(envId, entity), { ...value, at: Date.now() }),
    getCatalog: () => get("catalog", "current"),
    putCatalog: (value) => put("catalog", "current", value),
    getGuides: () => get("guides", "current"),
    putGuides: (value) => put("guides", "current", value),
    /** "Refresh metadata": drop the entity list and every field list of one environment. */
    async clearEnv(envId) {
      const tx = db.transaction(["entities", "fields"], "readwrite");
      tx.objectStore("entities").delete(envId);
      const fields = tx.objectStore("fields");
      const keys = await wrap(fields.getAllKeys());
      for (const k of keys) if (String(k).startsWith(envId + "\u0000")) fields.delete(k);
      await done(tx);
    },
  };
}

/** Cache-first helpers: read once, refresh only when `refresh` is true. */
export async function cachedEntities(cache, env, load, refresh = false) {
  if (refresh) await cache.clearEnv(env.id);
  const hit = await cache.getEntities(env.id);
  if (hit) return hit.list;
  const list = await load(env);
  await cache.putEntities(env.id, list);
  return list;
}
export async function cachedFields(cache, env, entity, load) {
  const hit = await cache.getFields(env.id, entity.publicEntityName);
  if (hit) return hit;
  const value = await load(env, entity);
  await cache.putFields(env.id, entity.publicEntityName, value);
  return value;
}
