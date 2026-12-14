// Search over routes and catalog names (plan 3.1, M3). Pure: no DOM, no storage. Lower-cases once per name.
// Prefixes: f: form (menu item; mi: is the same), t: table, e: entity, c: class runner.
export const PREFIXES = { t: "table", e: "entity", mi: "form", f: "form", c: "class" };
export const GROUP_LIMIT = 50;
/** The one kind word per target kind, shown on every row and result. */
export const KIND_TAG = { mi: "Form", form: "Form", table: "Table", entity: "Entity", url: "Link", class: "Class" };
/** The destination word of each row of the "Open <Name>" block. */
export const DEST_WORD = { form: "Form", data: "Table data", browser: "Table browser", entity: "Entity" };
/** The tag of a target: a table opened in the F&O table browser is told apart from the viewer's "Table". */
export const tagOf = (t) => (t?.kind === "table" && t.via === "browser" ? DEST_WORD.browser : KIND_TAG[t?.kind]);
/** Menu items and forms are the same thing to the user. */
const family = (k) => (k === "mi" ? "form" : k);
export const targetKey = (t) => `${family(t?.kind)}:${String(t?.name || t?.path || "").toLowerCase()}${t?.via ? ":" + t.via : ""}`;
const isWord = (s) => /^[A-Za-z_][A-Za-z0-9_]{2,}$/.test(s);
/** One word that reads as an AOT name: inner capital, digit or "_" ("PurchTable"), or a table-like ending ("purchtable"). */
export const looksAot = (s) => isWord(s) && (/[a-z0-9_][A-Z]|[A-Z]{2}[a-z]|[0-9_]/.test(s) || /^.+(table|trans|jour|line|listpage|parameters)$/i.test(s));

/** "t:purchreq" -> { kind: "table", text: "purchreq" }; no prefix -> { kind: null, text }. */
export function parseQuery(q) {
  const m = /^(mi|t|e|f|c):\s*(.*)$/i.exec(String(q ?? "").trimStart());
  return m ? { kind: PREFIXES[m[1].toLowerCase()], text: m[2].trim() } : { kind: null, text: String(q ?? "").trim() };
}

/** "PurchTable PO-00123" -> { name, value }: one name, then the value to find in it (spaces and * allowed; ":", "=" or "," may stand between, quotes around). Else null. */
export function splitFind(text) {
  const m = /^([A-Za-z_]\w*)(?:\s*[:=,]\s*|\s+)([^\s/].*)$/.exec(String(text ?? "").trim());
  const value = m?.[2].replace(/^(["'])(.+)\1$/, "$2").trim();
  return m && isWord(m[1]) && value && value.length <= 100 ? { name: m[1], value } : null;
}

/** 0 = no match. Exact 100, prefix 80, word prefix 60, substring 40; every word of `text` must match somewhere. */
export function score(name, text) {
  const n = String(name ?? "").toLowerCase();
  const t = String(text ?? "").toLowerCase().trim();
  if (!t) return 1;
  if (n === t) return 100;
  if (n.startsWith(t)) return 80;
  if (new RegExp("(^|[\\s_./-])" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(n)) return 60;
  if (n.includes(t)) return 40;
  const words = t.split(/\s+/);
  return words.length > 1 && words.every((w) => n.includes(w)) ? 20 : 0;
}

/** Routes: name, tags, target name and folder path all count; the best field wins (name outranks the rest). */
export function searchRoutes(flat, text, kind = null) {
  const out = [];
  for (const { route, path } of flat) {
    if (kind && family(route.target?.kind) !== kind) continue;
    const s = Math.max(
      score(route.name, text) * 1.2,
      score(route.target?.name || route.target?.path, text),
      ...(route.tags || []).map((t) => score(t, text) * 0.9),
      score(path.join(" "), text) * 0.5,
    );
    if (s > 0) out.push({ route, path, s });
  }
  return out.sort((a, b) => b.s - a.s || a.route.name.localeCompare(b.route.name));
}

/** Catalog names (strings or {name}) -> ranked names. */
export function searchNames(names, text) {
  return names.map((x) => (typeof x === "string" ? x : x.name)).map((name) => ({ name, s: score(name, text) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.name.localeCompare(b.name));
}

/** A route-like object for a name that is not in the tree (opened in the selected env only). */
export const adhoc = (kind, name) => ({ id: `${kind}:${name}`, type: "route", name, target: { kind, name }, params: {}, tags: [], overrides: {} });
/** The table by name: `via: "browser"` = the F&O table browser, else the viewer. */
export const tableRoute = (name, via) => (via ? { ...adhoc("table", name), id: `table:${name}:${via}`, target: { kind: "table", name, via } } : adhoc("table", name));

const nameOf = (x) => (typeof x === "string" ? x : x?.name);

/**
 * The "Open <Name>" block: Form, Table data, Table browser for one name. src = { menuItems, tables, flat, haveCatalog,
 * haveMenuItems?, haveTables?, usual: { name } | null }; where = { env, prod } (the browser row says "in UAT" / "in PROD").
 * -> { open, notIn }. A form row the catalog cannot back goes last and says so. A name the loaded catalog does not know at all
 * is not a block: its row(s) come back as `notIn` (shown after the real hits, "Not in the catalog").
 */
function openBlock(text, kind, src, where) {
  const lc = text.toLowerCase(), find = (list) => (list || []).find((x) => nameOf(x)?.toLowerCase() === lc);
  const savedName = (fam) => (src.flat || []).map((f) => f.route.target).filter((t) => family(t?.kind) === fam).map(nameOf).find((n) => n?.toLowerCase() === lc);
  const haveT = src.haveTables ?? src.haveCatalog, haveM = src.haveMenuItems ?? src.haveCatalog;
  const mi = find(src.menuItems), tbl = find(src.tables);
  const unknown = kind === "table" ? haveT && !tbl : kind === "form" ? haveM && !mi : haveT && haveM && !tbl && !mi;
  const items = [];
  if (!kind || kind === "form") {
    const name = nameOf(mi) || savedName("form") || text;
    const how = unknown ? { desc: `open ${name} by menu item name anyway`, certain: false } : mi ? { desc: mi.label || "", certain: true }
      : haveM ? { desc: "no menu item with this name", certain: false } : { desc: "by menu item name", certain: null };
    items.push({ route: adhoc("mi", name), path: [], kind: "mi", dest: "form", ...how });
  }
  if ((!kind || kind === "table") && (!haveT || tbl || (unknown && kind === "table"))) {
    const name = nameOf(tbl) || savedName("table") || text;
    items.push({ route: tableRoute(name), path: [], kind: "table", dest: "data", desc: src.usual?.name ? `through ${src.usual.name}` : "choose an entity" },
      { route: tableRoute(name, "browser"), path: [], kind: "table", dest: "browser", desc: `in ${where.prod ? "PROD" : where.env || "F&O"}`, prod: !!where.prod });
  }
  items.sort((a, b) => (a.certain === false) - (b.certain === false));
  return unknown ? { open: [], notIn: items } : { open: items, notIn: [] };
}

/** The one "Find <value> in <Name>" row, or null. Without a prefix: a known table or entity, else a guess (`unsure`) when it reads as an
 *  AOT name or the value as a number. Catalogs miss custom tables, so an unknown name is still offered; a guess gives way to real hits. */
function findRow(text, kind, src) {
  const f = splitFind(text);
  if (!f || kind === "class") return null;
  const lc = f.name.toLowerCase(), is = (x, keys) => keys.some((k) => x?.[k]?.toLowerCase() === lc);
  const tbl = (src.tables || []).find((x) => nameOf(x)?.toLowerCase() === lc);
  const ent = (src.entities || []).find((x) => nameOf(x)?.toLowerCase() === lc || is(x, ["publicEntityName", "publicCollectionName"]));
  const asEntity = kind === "entity" || (!kind && !tbl && ent);
  const guess = (!kind || kind === "form") && !tbl && !ent, aot = looksAot(f.name);
  if (guess && !aot && !/^(?=.*\d)\S+$/.test(f.value)) return null;
  const name = nameOf(asEntity ? ent : tbl) || f.name;
  const route = { ...adhoc(asEntity ? "entity" : "table", name), id: `find:${name}`, find: f.value };
  return { value: f.value, unsure: guess && (!aot || (src.haveTables ?? src.haveCatalog)), item: { route, path: [], kind: route.target.kind, dest: asEntity ? "entity" : "data",
    desc: asEntity ? "" : src.usual?.name ? `through ${src.usual.name}` : "through its data entity" } };
}

const GROUPS = [["saved", "Saved"], ["tables", "Tables"], ["entities", "Entities"], ["forms", "Forms"]];

/**
 * -> { groups: [{ id, label, items: [{ route, path, kind }], more }], total }
 * src = { flat, tables: [], entities: [], menuItems: [] }; envName labels the Entities group; limit per group.
 * The first group, "top" (no label), holds a saved link named exactly like the query (and the e: / c: query opened by name). Then
 * the group "open" ("Open <Name>"; items carry dest "form" | "data" | "browser", desc, and for a form certain) when the query
 * reads as an AOT name or nothing else matched. The last group, "notin", holds a name the loaded catalog lacks (it opens only on purpose).
 * "find" ("Find <value> in <Name>", one row) comes before the hits, and only when the value has a digit or nothing else matched.
 * `total` = real hits.
 */
export function buildResults(query, src, { envName = "", limit = GROUP_LIMIT, allowClass = true, prod = false } = {}) {
  const { kind, text } = parseQuery(query);
  if (kind === "class" && !allowClass) return { groups: [], total: 0 };
  const by = { saved: [], tables: [], entities: [], forms: [] };
  const item = (name, k) => ({ route: adhoc(k, name), path: [], kind: k });
  for (const h of searchRoutes(src.flat || [], text, kind)) by.saved.push({ route: h.route, path: h.path, kind: h.route.target?.kind });
  const names = { tables: src.tables, entities: src.entities, forms: src.menuItems };
  for (const [group, k] of [["tables", "table"], ["entities", "entity"], ["forms", "mi"]]) {
    if (!kind || kind === family(k)) by[group] = searchNames(names[group] || [], text).map((h) => item(h.name, k));
  }
  const labels = new Map((src.menuItems || []).filter((x) => x?.label).map((x) => [x.name, x.label]));
  for (const it of by.forms) it.label = labels.get(it.route.name) || null; // the Forms rows show the menu item's label
  const total = Object.values(by).reduce((n, l) => n + l.length, 0);
  const lc = text.toLowerCase();
  const exact = text ? by.saved.filter((i) => i.route.name.toLowerCase() === lc) : [];
  by.saved = by.saved.filter((i) => !exact.includes(i));

  const offers = [];
  let open = [], notIn = [];
  if (isWord(text) && (!total || (looksAot(text) && kind !== "entity" && kind !== "class"))) {
    if (kind === "entity" || kind === "class") offers.push(item(text, kind));
    else ({ open, notIn } = openBlock(text, kind, src, { env: envName, prod }));
  }
  // Nothing is said twice: a block row that a saved link on top already is, and catalog names the block or saved links cover.
  const plain = (r) => !r.onlyEnvs && !Object.keys(r.overrides || {}).length && !Object.keys(r.params || {}).length && !r.q && !r.company;
  const covered = new Set(exact.filter((i) => plain(i.route)).map((i) => targetKey(i.route.target)));
  const top = [...exact, ...offers.filter((o) => !covered.has(targetKey(o.route.target)))];
  open = open.filter((o) => !covered.has(targetKey(o.route.target)));
  notIn = notIn.filter((o) => !covered.has(targetKey(o.route.target)));
  // A saved link of any kind is the proof that a form the catalog does not know exists: the guess rows ("Not in the catalog",
  // "no menu item with this name") give way to it, and it is never hidden behind them.
  const savedKeys = new Set([...exact, ...by.saved].map((i) => targetKey(i.route.target)));
  notIn = notIn.filter((o) => !savedKeys.has(targetKey(o.route.target)));
  open = open.filter((o) => o.certain !== false || !savedKeys.has(targetKey(o.route.target)));
  // A plain saved link that opens what a (real) block row opens is not listed again under "Saved" (the block row stays).
  const blockKeys = new Set(open.filter((o) => o.certain !== false).map((i) => targetKey(i.route.target)));
  by.saved = by.saved.filter((i) => !(plain(i.route) && !i.route.target?.miType && blockKeys.has(targetKey(i.route.target))));
  const seen = new Set([...top, ...open, ...notIn, ...by.saved].map((i) => targetKey(i.route.target)));
  for (const g of ["tables", "entities", "forms"]) by[g] = by[g].filter((i) => !seen.has(targetKey(i.route.target)));

  const groups = GROUPS.map(([id, label]) => ({
    id, label: id === "entities" && envName ? `${label} (${envName})` : label,
    items: by[id].slice(0, limit), more: Math.max(0, by[id].length - limit),
  }));
  if (open.length) groups.unshift({ id: "open", label: `Open ${(open.find((o) => o.dest === "data") || open[0]).route.name}`, items: open, more: 0 });
  const find = findRow(text, kind, src);
  if (find && ((!find.unsure && /\d/.test(find.value)) || !total)) groups.unshift({ id: "find", label: `Find ${find.value} in ${find.item.route.name}`, items: [find.item], more: 0 });
  groups.unshift({ id: "top", label: "", items: top, more: 0 });
  if (notIn.length) groups.push({ id: "notin", label: "Not in the catalog", items: notIn, more: 0 });
  return { groups: groups.filter((g) => g.items.length), total };
}
