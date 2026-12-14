// Table mode (plan 3.3, section 1.1): which public entities read table X here, with field coverage ("41 of 63"), one click to an entity's rows,
// plus links to SysTableBrowser in the same env and to the D365 Suite app. The catalog (WP6) is optional: without it, entities with a similar name.
import { h, clear } from "../ui/dom.js";
import { ext } from "../shared/api.js";
import { copyText } from "../ui/dom.js";
import { bridgeAction } from "../ui/bridge-action.js";
import { usualEntityFor, setUsualEntity, commonEntity } from "../shared/usual.js";
import { findEntity } from "./via.js";

const sameName = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();

export async function mountTable(ctx) {
  const { env, regions: R } = ctx, table = ctx.obj.name, retry = () => ctx.nav({}, true);
  let ents;
  try { ents = await ctx.entities(); } catch (e) { return ctx.fail(e, { retry, what: "the entity list" }); }
  if (ctx.dead()) return;
  const cat = ctx.catalog();
  let tables = [], hits = [];
  try { tables = (await cat.tablesFor("")) || []; hits = (await cat.entitiesOfTable(table)) || []; } catch { /* no catalog */ }
  const info = tables.find((t) => sameName(t.name, table));
  const haveCatalog = tables.length > 0 || hits.length > 0;
  let items;
  if (haveCatalog) {
    items = hits.map((x) => {
      const e = ents.find((y) => sameName(y.name, x.name) || sameName(y.publicEntityName, x.publicEntityName || x.name));
      return e && { name: e.name, mapped: x.mapped ?? x.tables?.find((t) => sameName(t.name, table))?.mapped ?? null, root: x.root ?? sameName(x.rootTable, table) };
    }).filter(Boolean).sort((a, b) => b.root - a.root || (b.mapped ?? 0) - (a.mapped ?? 0));
  } else {
    let sim = cat.similarEntities(table, ents);
    if (!Array.isArray(sim) || !sim.length) sim = ents.filter((e) => [e.name, e.publicEntityName].some((x) => x && x.toLowerCase().includes(table.toLowerCase())));
    const common = commonEntity(table, ents);
    items = [...(common ? [common] : []), ...sim.filter((e) => e !== common)].map((e) => ({ name: e.name, mapped: null, root: false }));
  }
  // Table data lands on rows: the usual entity (picked, or the only one with this main table) when this environment has it.
  const usual = await usualEntityFor(table).catch(() => null), usualEnt = usual && findEntity(ents, usual.name);
  // A record to find needs rows: without a usual entity, the well-known one, else the best one with this main table (not remembered).
  const target = usualEnt || (ctx.find && (commonEntity(table, ents) || (items[0]?.root && items[0])));
  if (ctx.dead()) return;
  if (target && !ctx.pick) return ctx.nav({ kind: "entity", name: target.name, from: table, find: ctx.find }, true);
  // Back from the entity must reach this list, not bounce to the entity again: give the list's own entry its pick=1 address first.
  const open = (name) => { if (!ctx.pick) history.replaceState(null, "", location.hash + "&pick=1"); setUsualEntity(table, name).catch(() => {}).finally(() => ctx.nav({ kind: "entity", name, from: table, find: ctx.find })); };
  const total = info?.fields;
  const head = haveCatalog && h("div", { class: "s-head tbl-row tbl-head" }, h("span", {}, "Entity"), h("span", { title: `How many fields of ${table} the entity shows, out of all of its fields` }, "Fields shown / in table"), h("span", { title: `Yes when ${table} is the entity's main (root) table` }, "Main table"));
  const rows = items.map((it) => h("div", { class: `item tbl-row${haveCatalog ? "" : " one"}`, role: "link", tabindex: 0, onclick: () => open(it.name), onkeydown: (e) => e.key === "Enter" && open(it.name) },
    h("span", { class: "ellipsis" }, it.name), haveCatalog && [h("span", {}, it.mapped == null ? "" : total ? `${it.mapped} of ${total}` : String(it.mapped)), h("span", { class: "muted" }, it.root ? "yes" : "no")]));
  const get = haveCatalog ? null : await bridgeAction({ label: "Get catalog from D365 Suite app", id: "get-catalog", run: () => ctx.bridge.fetchCatalog(), onDone: () => ctx.nav({}, true) });
  if (ctx.dead()) return;
  const browser = h("a", { class: "btn", id: "open-browser", href: ctx.fnoUrl({ mi: "SysTableBrowser", tableName: table }), target: "_blank", rel: "noopener",
    onclick: () => { if (ctx.find) copyText(ctx.find); } }, ctx.find ? `Copy ${ctx.find} and open in table browser (${env.short})` : `Open in table browser (${env.short})`);
  const lead = items.length && ctx.find ? `Pick an entity to find ${ctx.find} in.` : items.length ? "Live rows here come from data entities: pick one below, or open the F&O table browser." : "Live rows here come from data entities; for the table itself, open the F&O table browser.";
  clear(R.content,
    h("p", { class: "note", id: "table-lead" }, `${table} is a table. ${lead}`),
    usualEnt && h("p", { class: "note", id: "table-usual" }, `Table data for ${table} opens ${usualEnt.name}. Pick another below to change it.`),
    usual && !usualEnt && h("p", { class: "note", id: "table-missing" }, `${usual.name} is not in ${env.short}. Pick another below.`),
    !haveCatalog && h("div", { class: "section-label" }, "Entities with a similar name"),
    items.length ? [head, rows] : h("div", { class: "state", id: "table-empty" }, h("p", {}, haveCatalog ? `No public entity reads ${table}.` : `No entity has a name like ${table}.`), browser),
    !haveCatalog && h("p", { class: "muted small note", id: "no-catalog" }, "Pair with the D365 Suite app or import a catalog file in ", h("a", { href: ext.runtime.getURL("src/options/options.html"), target: "_blank" }, "Options"), " to see which entities read this table."),
    get);
  const st = await ctx.status();
  if (ctx.dead()) return;
  if (!items.length && !st) return; // nothing left for the foot bar
  R.foot.classList.remove("hidden");
  clear(R.foot, h("div", { class: "foot-msg" },
    items.length > 0 && browser,
    st && h("button", { class: "btn", id: "open-suite", onclick: () => ctx.openInApp({ kind: "table", name: table }) }, "Open in D365 Suite app")));
}
