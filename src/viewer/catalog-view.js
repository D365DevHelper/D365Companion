// Catalog mode (plan 3.3): search over the environment's entities plus the catalog's tables. Enter opens the first (or selected) hit.
// Pure part (unit-tested): buildIndex / searchIndex, 40,000 names under 30 ms per keystroke (lower-cased once, prefix first, then substring).
import { h, clear } from "../ui/dom.js";
import { bridgeAction } from "../ui/bridge-action.js";
import { KIND_TAG, looksAot } from "../shared/search.js";

export const MAX_SHOWN = 200;

/** items: [{ kind: "entity"|"table", name, pub?, coll?, label?, table? }] -> index with lower-cased keys. `table` = an entity's main table. */
export function buildIndex(items) {
  const rows = items.map((it) => {
    const names = [it.name, it.pub, it.coll].filter(Boolean).map((s) => s.toLowerCase());
    return { it, names, table: it.table?.toLowerCase(), all: [...names, (it.label || "").toLowerCase()].join("\n") };
  });
  rows.sort((a, b) => (a.names[0] < b.names[0] ? -1 : a.names[0] > b.names[0] ? 1 : 0));
  return rows;
}

/**
 * -> { hits: [item], total } (hits capped at MAX_SHOWN). Order: a name starts with the text, then entities whose main table it is,
 * then every typed word is somewhere in the names or label ("released product"; a plural "s" may be missing from the name).
 */
export function searchIndex(index, query, max = MAX_SHOWN) {
  const q = query.trim().toLowerCase();
  if (!q) return { hits: index.slice(0, max).map((r) => r.it), total: index.length };
  const words = q.split(/\s+/).map((w) => [w, w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w]);
  const joined = words.map(([w]) => w).join("");
  const pre = [], main = [], rest = [];
  for (const r of index) {
    if (r.names.some((n) => n.startsWith(joined))) pre.push(r.it);
    else if (r.table === joined) main.push(r.it);
    else if (words.every(([w, one]) => r.all.includes(w) || r.all.includes(one))) rest.push(r.it);
  }
  const all = pre.concat(main, rest);
  return { hits: all.slice(0, max), total: all.length };
}

export async function mountCatalog(ctx) {
  const { sub, content } = ctx.regions;
  sub.classList.remove("hidden");
  const input = h("input", { id: "catalog-search", type: "search", class: "grow", placeholder: "Search entities and tables", "aria-label": "Search entities and tables", autocomplete: "off" });
  clear(sub, input, h("kbd", { class: "muted small" }, "Ctrl+K"));
  input.value = ctx.memo.query;
  input.focus();
  input.select();
  const retry = () => ctx.nav({}, true);
  let entities;
  try { entities = await ctx.entities(); } catch (e) { return ctx.fail(e, { retry, what: "the entity list" }); }
  if (ctx.dead()) return;
  let tables = [], info = new Map(), broken = false;
  try { tables = (await ctx.catalog().tablesFor("")) || []; info = await ctx.catalog().entityInfo(); } catch { broken = true; }
  const index = buildIndex([
    ...entities.map((e) => {
      const known = info.get(e.name.toLowerCase());
      return { kind: "entity", name: e.name, pub: e.publicEntityName, coll: e.publicCollectionName, label: known?.label, table: known?.rootTable };
    }),
    ...tables.map((t) => ({ kind: "table", name: t.name, label: t.label })),
  ]);
  const list = h("div", { class: "cat-list", role: "listbox", "aria-label": "Results" });
  const note = h("div", { class: "muted small cat-note", role: "status" });
  const none = tables.length ? null : h("div", { class: "stack small muted cat-nocatalog", id: "no-table-catalog" },
    h("p", {}, broken ? "The table catalog could not be read, so only entities are searched." : "No table catalog yet, so only entities are searched."),
    await bridgeAction({ label: "Get catalog from D365 Suite app", id: "get-catalog", run: () => ctx.bridge.fetchCatalog(), onDone: () => ctx.nav({}, true) }));
  if (ctx.dead()) return;
  clear(content, h("div", { class: "cat-head s-head cat-row" }, h("span", {}, "Name"), h("span", {}, "Public name"), h("span", {}, "Kind")), list, note, none);
  let hits = [], sel = 0;
  const open = (it) => ctx.nav({ kind: it.kind, name: it.name });
  const mark = () => [...list.children].forEach((el, i) => { el.setAttribute("aria-selected", String(i === sel)); if (i === sel) el.scrollIntoView({ block: "nearest" }); });
  const second = (it) => {
    if (it.kind === "table") return it.offer ? "Open it as a table" : it.label || "";
    if (it.table && it.table.toLowerCase() === input.value.trim().toLowerCase()) return `Main table ${it.table}`;
    return it.pub && it.pub !== it.name ? it.pub : it.label || "";
  };
  const draw = () => {
    const typed = input.value.trim(), r = searchIndex(index, typed);
    const offer = !r.total && looksAot(typed); // an AOT name nothing knows: it can still be opened as a table
    hits = offer ? [{ kind: "table", name: typed, offer }] : r.hits; sel = 0;
    clear(list, hits.map((it, i) => h("div", { class: "item cat-row", role: "option", "aria-selected": String(i === 0), onclick: () => open(it) },
      h("span", { class: "ellipsis", title: it.name }, it.offer ? `Table ${it.name}` : it.name), h("span", { class: "ellipsis muted", title: second(it) }, second(it)), h("span", { class: "muted" }, KIND_TAG[it.kind]))));
    note.textContent = !r.total ? `Nothing matches "${typed}".` : r.total > hits.length ? `Showing ${hits.length} of ${r.total.toLocaleString()}. Keep typing to narrow.` : `${r.total.toLocaleString()} ${r.total === 1 ? "match" : "matches"}.`;
  };
  input.addEventListener("input", () => { ctx.memo.query = input.value; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && hits[sel]) open(hits[sel]);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, Math.min(hits.length - 1, sel + (e.key === "ArrowDown" ? 1 : -1))); mark(); }
  });
  draw();
}
