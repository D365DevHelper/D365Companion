// storage.local wrappers (plan 4.1, decision 10). Document under `doc`; separate keys `recent`, `pairing`, `ui`.
// Rows and credentials are never stored here. The pairing code is NOT here either (content scripts can read storage.local):
// it is in shared/secrets.js (extension-origin IndexedDB), never exported.
import { ext } from "./api.js";
import { migrate, validate, forExport } from "./model.js";
import { getSecret, putSecret, deleteSecret } from "./secrets.js";

const area = () => ext.storage.local;
const get = async (key) => (await area().get(key))[key];
const set = (key, value) => area().set({ [key]: value });

/** Stored document, migrated and with defaults. */
export async function loadDoc() { return migrate(await get("doc")); }

/** Validates, then saves. Throws with the first error path on a bad document. */
export async function saveDoc(doc) {
  const v = validate(doc);
  if (!v.ok) throw new Error(`Invalid settings at ${v.errors[0].path}: ${v.errors[0].message}`);
  await set("doc", doc);
  return doc;
}

/** Read-modify-write: fn(doc) may mutate and/or return a new doc. */
export async function updateDoc(fn) {
  const doc = await loadDoc();
  return saveDoc((await fn(doc)) ?? doc);
}

/** The export file body: the document only (no pairing, no recent). */
export async function exportDoc(envShortForName) {
  const doc = await loadDoc();
  return { json: JSON.stringify(forExport(doc), null, 2), fileName: `companion-settings${envShortForName ? "-" + envShortForName : ""}.json` };
}

export async function getRecent(envId) { return ((await get("recent")) || {})[envId] || []; }
export async function addRecent(envId, entry, max = 30) {
  const all = (await get("recent")) || {};
  const key = (e) => JSON.stringify(e.target);
  const list = [{ ...entry, at: entry.at ?? Date.now() }, ...(all[envId] || []).filter((e) => key(e) !== key(entry))].slice(0, max);
  await set("recent", { ...all, [envId]: list });
  return list;
}

/** { port, token, pairedAt } | undefined. A pairing left in storage.local by an older build is moved out of it on first read. */
export async function getPairing() {
  const legacy = await get("pairing");
  if (legacy) { await putSecret("pairing", legacy); await area().remove("pairing"); }
  return (await getSecret("pairing")) ?? undefined;
}
export const setPairing = async (p) => { await area().remove("pairing"); await putSecret("pairing", p); };
export const clearPairing = async () => { await area().remove("pairing"); await deleteSecret("pairing"); };

export async function getUi() { return (await get("ui")) || {}; }
export async function setUi(patch) { const ui = { ...(await getUi()), ...patch }; await set("ui", ui); return ui; }

/** cb(newDoc) whenever the document changes (any extension page). Returns unsubscribe. */
export function onDocChange(cb) {
  const fn = (changes, areaName) => { if (areaName === "local" && changes.doc) cb(migrate(changes.doc.newValue)); };
  ext.storage.onChanged.addListener(fn);
  return () => ext.storage.onChanged.removeListener(fn);
}
