// AOT catalog and process guides (plan section 6, docs/BRIDGE.md). Source: the bridge or a catalog file in Options. Kept in
// IndexedDB with its stamp, so lookups keep working after the bridge stops. Guides fall back to the bundled snapshot.
// Pure part first (indexCatalog, similarEntities, validateCatalog; unit-tested), then the cached lookups used by panel and viewer.
import { openCache } from "./metacache.js";

export const MAX_FILE_BYTES = 40 * 1024 * 1024;
const LIMIT = 200;
const arr = (x) => (Array.isArray(x) ? x : []);
const lc = (s) => String(s ?? "").toLowerCase();

/** Names starting with `prefix` first, then names containing it; each group alphabetical; capped. */
function pick(list, prefix, limit = LIMIT) {
  const p = lc(prefix).trim();
  if (!p) return [];
  const starts = [], inside = [];
  for (const x of list) {
    const i = lc(x.name).indexOf(p);
    if (i === 0) starts.push(x); else if (i > 0) inside.push(x);
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  return starts.sort(byName).concat(inside.sort(byName)).slice(0, limit);
}

/** -> { ok, error? }. A catalog needs `tables`, `entities`, `menuItems` arrays of named objects. */
export function validateCatalog(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return { ok: false, error: "This is not a catalog file." };
  for (const k of ["tables", "entities", "menuItems"]) {
    if (!Array.isArray(c[k])) return { ok: false, error: `Catalog has no "${k}" list.` };
    if (c[k].some((x) => !x || typeof x.name !== "string")) return { ok: false, error: `An item in "${k}" has no name.` };
  }
  return { ok: true };
}

/** Lookup structure over one Catalog. Entities of a table: root table first, then `mapped` descending, then name. */
export function indexCatalog(c) {
  const tables = arr(c?.tables), entities = arr(c?.entities), items = arr(c?.menuItems);
  const fields = new Map(tables.map((t) => [lc(t.name), t.fields ?? null]));
  const byTable = new Map();
  for (const e of entities) {
    for (const t of arr(e.tables)) {
      const key = lc(t.name);
      if (!byTable.has(key)) byTable.set(key, []);
      byTable.get(key).push({ ...e, mapped: t.mapped ?? 0, root: lc(e.rootTable) === key, tableFields: fields.get(key) ?? null });
    }
  }
  for (const list of byTable.values()) list.sort((a, b) => (b.root - a.root) || (b.mapped - a.mapped) || a.name.localeCompare(b.name));
  return {
    tablesFor: (prefix, limit) => (lc(prefix).trim() ? pick(tables, prefix, limit) : tables), // "" = all tables (viewer catalog mode)
    menuItems: (prefix, limit) => pick(items, prefix, limit),
    entities: (prefix, limit) => pick(entities, prefix, limit),
    entitiesOfTable: (table) => byTable.get(lc(table)) ?? [],
    entityInfo: () => new Map(entities.map((e) => [lc(e.name), { label: e.label ?? null, rootTable: e.rootTable ?? null }])),
    counts: { tables: tables.length, entities: entities.length, menuItems: items.length },
  };
}

const NOISE = new Set(["table", "trans", "entity", "v1", "v2", "v3", "v", "1", "2", "3"]);
const words = (s) => String(s ?? "").match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [];
const SIMILAR_MAX = 50;

/**
 * No-catalog state: entities of the environment that look like the table. First, names that contain the table name (min 4
 * characters). Else, the table's name parts as abbreviations in order (`PurchReqTable` -> Purch + Req -> PurchaseRequisition...),
 * which is how F&O names tables and entities differently.
 */
export function similarEntities(table, envEntities) {
  const t = lc(table);
  if (t.length < 4) return [];
  const list = arr(envEntities), short = (a, b) => (a.name.length - b.name.length) || a.name.localeCompare(b.name);
  const inside = list.filter((e) => [e.name, e.publicEntityName].some((n) => lc(n).includes(t))).sort(short);
  if (inside.length) return inside;
  const parts = words(table).map(lc).filter((w) => !NOISE.has(w));
  if (parts.join("").length < 5) return [];
  const hit = (e) => {
    const ws = words(e.name).map(lc);
    let from = 0;
    for (const p of parts) { const j = ws.findIndex((w, k) => k >= from && w.startsWith(p)); if (j < 0) return false; from = j + 1; }
    return true;
  };
  return list.filter(hit).sort(short).slice(0, SIMILAR_MAX);
}

// ---- cached records -------------------------------------------------------------------------------------------------
// record = { stamp, at, source: "bridge" | "file" | "bundled", data }
let catalogMemo, channel, indexMemo = { record: null, index: null };
const chan = () => {
  if (channel === undefined) {
    channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("companion-catalog") : null;
    if (channel) { channel.onmessage = () => { catalogMemo = undefined; }; channel.unref?.(); }
  }
  return channel;
};
const withCache = async (fn) => { const c = await openCache(); try { return await fn(c); } finally { c.close(); } };

const countsOf = (r) => (r ? { stamp: r.stamp, at: r.at, source: r.source, ...indexCatalog(r.data).counts } : null);

export async function saveCatalog(catalog, source) {
  const v = validateCatalog(catalog);
  if (!v.ok) throw new Error(v.error);
  const record = { stamp: String(catalog.stamp ?? ""), at: Date.now(), source, data: catalog };
  await withCache((c) => c.putCatalog(record));
  catalogMemo = undefined; chan()?.postMessage("changed");
  return countsOf(record);
}

async function loadRecord() {
  chan();
  if (catalogMemo === undefined) catalogMemo = (await withCache((c) => c.getCatalog())) ?? null;
  return catalogMemo;
}
async function index() {
  const r = await loadRecord();
  if (!r) return null;
  if (indexMemo.record !== r) indexMemo = { record: r, index: indexCatalog(r.data) };
  return indexMemo.index;
}

/** { stamp, at, source, tables, entities, menuItems } of the cached catalog, or null. */
export async function catalogInfo() {
  const r = await loadRecord(), ix = r ? await index() : null; // counts come from the memoised index, not a fresh one per call
  return r ? { stamp: r.stamp, at: r.at, source: r.source, ...ix.counts } : null;
}

/** Options > "Catalog file": parse, validate, cache. Throws an Error with a one-line message. */
export async function importCatalogText(text) {
  if (text.length > MAX_FILE_BYTES) throw new Error("This file is larger than 40 MB.");
  let c;
  try { c = JSON.parse(text); } catch { throw new Error("This is not a JSON file."); }
  const v = validateCatalog(c);
  if (!v.ok) throw new Error(v.error);
  return saveCatalog({ ...c, stamp: c.stamp ?? `file#${Date.now()}` }, "file");
}

export const tablesFor = async (prefix) => (await index())?.tablesFor(prefix) ?? [];
export const menuItems = async (prefix) => (await index())?.menuItems(prefix) ?? [];
export const entities = async (prefix) => (await index())?.entities(prefix) ?? [];
export const entitiesOfTable = async (table) => (await index())?.entitiesOfTable(table) ?? [];
/** Map of lower-cased entity name -> { label, rootTable } (viewer search by label or main table). */
export const entityInfo = async () => (await index())?.entityInfo() ?? new Map();

// ---- guides ---------------------------------------------------------------------------------------------------------
export const BUNDLED = new URL("../data/guides.json", import.meta.url).href;
let bundledMemo;

export async function saveGuides(guides, source = "bridge") {
  if (!guides || !Array.isArray(guides.processes)) throw new Error("Guides reply has no process list.");
  await withCache((c) => c.putGuides({ stamp: String(guides.stamp ?? ""), at: Date.now(), source, data: guides }));
}

/** { stamp, source, at, processes }: the cached bridge guides, else the bundled snapshot; null only if both fail. */
export async function getGuides(loadBundled = async () => (await fetch(BUNDLED)).json()) {
  try {
    const r = await withCache((c) => c.getGuides());
    if (r?.data?.processes) return { stamp: r.stamp, source: r.source, at: r.at, processes: r.data.processes };
  } catch { /* no cache: use the snapshot */ }
  try {
    bundledMemo ??= await loadBundled();
    return { stamp: bundledMemo.stamp, source: "bundled", at: null, processes: bundledMemo.processes };
  } catch { return null; }
}

/** The step of a process: `findStep(guides, "purchase-requisition", "create")`. */
export const findStep = (guides, processId, stepId) => guides?.processes?.find((p) => p.id === processId)?.steps?.find((s) => s.id === stepId) ?? null;

/** Steps whose form equals `form` (case-insensitive): [{ process, step }]. For "the process step that uses this form". */
export function stepsForForm(guides, form) {
  const f = lc(form), out = [];
  if (!f) return out;
  for (const p of arr(guides?.processes)) for (const s of arr(p.steps)) if (lc(s.form) === f) out.push({ process: p, step: s });
  return out;
}
