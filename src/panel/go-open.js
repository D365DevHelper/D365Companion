// The "Open <Name>" block of Go results (one row per destination with its key) and the data behind a search.
import { h } from "../ui/dom.js";
import { DEST_WORD, tableRoute, buildResults, parseQuery, splitFind } from "../shared/search.js";
import { flatten } from "../shared/routes.js";
import { usualEntityFor } from "../shared/usual.js";
import * as catalog from "../shared/catalog.js";

const HINT = { data: "Shift+Enter", browser: "Alt+Enter" };

export const safe = async (fn, fallback = []) => { try { return (await fn()) || fallback; } catch { return fallback; } };

/** The table of `name` for a destination: "data" = the viewer, "browser" = the F&O table browser. */
export const destRoute = (name, dest) => tableRoute(name, dest === "browser" ? "browser" : undefined);

/**
 * A block row: destination word, what it will do (shrinks first; under the word on a narrow panel), its key. Whichever row Enter
 * would open says "Enter" while selected (the form row always; Table data in place of "Shift+Enter"). The browser row says
 * "in PROD" in the danger colour when the environment is production.
 */
export function openRow(item, more) {
  const own = item.dest === "form" ? null : h("span", { class: `keyhint own muted small${item.dest === "data" ? " swap" : ""}` }, HINT[item.dest]);
  const enter = item.dest === "browser" ? null : h("span", { class: "keyhint enter muted small" }, "Enter");
  return h("div", { class: "item route open", role: "option", "aria-selected": "false" },
    h("span", { class: "dest" }, DEST_WORD[item.dest]),
    h("span", { class: `desc ${item.prod ? "prod" : "muted"} ellipsis`, title: item.desc }, item.desc), own, enter, more);
}

/** What a search finds: { kind, text, res } (res = buildResults). Catalog and cache reads are best effort. */
export async function findResults(q, S, api, e) {
  const { kind, text } = parseQuery(q);
  const name = splitFind(text)?.name ?? text; // "PurchTable PO-00123": the first word is the name to look up
  const want = (k) => text && (!kind || kind === k);
  const block = text && (!kind || kind === "form" || kind === "table");
  const [tables, menuItems, entities, info, usual0] = await Promise.all([
    (want("table") || (kind === "form" && name !== text)) ? safe(() => catalog.tablesFor(name)) : [], want("form") ? safe(() => catalog.menuItems(text)) : [],
    want("entity") ? safe(() => api.entities(e.id, name)) : [],
    block ? safe(() => catalog.catalogInfo(), null) : null, block && kind !== "form" ? safe(() => usualEntityFor(name), null) : null,
  ]);
  let usual = usual0;
  if (usual0) { // a remembered entity this environment does not have is not promised
    try { if ((await api.hasEntity?.(e.id, usual0.name)) === false) usual = null; } catch { /* no cache: keep it */ }
  }
  const src = { flat: flatten(S.doc.routes), tables, entities, menuItems, usual,
    haveCatalog: !!info, haveMenuItems: (info?.menuItems ?? 0) > 0, haveTables: (info?.tables ?? 0) > 0 };
  return { kind, text, res: buildResults(q, src, { envName: e.short, allowClass: e.kind !== "prod", prod: e.kind === "prod" }) };
}
