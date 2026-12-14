// Entity mode (plan 3.3): Rows | Fields tabs. Rows are fetched with OData GET only; limits of section 8 live here (ROW_CAP, CELL_CAP).
import { fetchPage, fetchCount, buildQuery, buildCountQuery, PAGE_SIZE } from "../shared/odata.js";
import { entityFields } from "../shared/meta.js";
import { cachedFields } from "../shared/metacache.js";
import { createGrid } from "../ui/grid.js";
import { openMenu } from "../ui/grid-menu.js";
import { h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { renderChips, openFilter } from "./filters.js";
import { locate } from "./find.js";
import { renderDetail, renderFields } from "./row-detail.js";
import { startExport, EXPORT_LIMITS } from "./export.js";
import { gridColumns, seenValues } from "./columns.js";
import { hashPart, withPart, encodeState, decodeState } from "./hashstate.js";

export const ROW_CAP = 10000, CELL_CAP = 2000000, BATCH_ALL = 1000;
const n = (x) => x.toLocaleString();

export async function mountEntity(ctx) {
  const { env, view, regions: R, signal } = ctx, retry = () => ctx.nav({}, true);
  let list;
  try { list = await ctx.entities(); } catch (e) { return ctx.fail(e, { retry, what: "the entity list" }); }
  if (ctx.dead()) return;
  const q0 = ctx.obj.name.toLowerCase();
  const item = list.find((e) => [e.name, e.publicEntityName, e.publicCollectionName].some((x) => x && x.toLowerCase() === q0));
  if (!item) return clear(R.content, h("div", { class: "state" }, h("p", {}, `${env.short} has no public entity named ${ctx.obj.name}.`), h("button", { class: "btn", onclick: () => ctx.nav({ kind: null, name: "" }) }, "Back to the catalog")));
  ctx.setObject({ pub: item.publicEntityName });
  ctx.wait("fields", `Reading the fields of ${item.name}.`);
  let meta;
  try { meta = await cachedFields(await ctx.cache(), env, item, (e, it) => entityFields(e, it, { signal })); } catch (e) { return ctx.fail(e, { retry, what: "this entity" }); }
  if (ctx.dead()) return;
  const fields = meta.fields, ord = [...fields.filter((f) => f.key), ...fields.filter((f) => !f.key)];
  const keys = fields.filter((f) => f.key).map((f) => f.name), hasCompany = fields.some((f) => /^dataareaid$/i.test(f.name));
  const opts = view.opts, pageSize = () => Number(opts.page) || PAGE_SIZE;
  let grid = null, cleanup = null;
  // Filters and sort live in the hash too. A hash this tab did not write (reload, a pasted address) wins over the kept view.
  const writeHash = () => { view.hashState = encodeState(view); history.replaceState(null, "", withPart(location.hash, view.hashState)); };
  let findNote = "";
  if (ctx.find) { // "find this key value": the only filter, shown as a normal chip
    ctx.wait("find", `Looking for ${ctx.find} in ${item.name}.`);
    let at;
    try { at = await locate({ env, item, fields, value: ctx.find, company: ctx.company(), hasCompany, signal }); } catch (e) { return ctx.fail(e, { retry, what: "this entity" }); }
    if (ctx.dead()) return;
    history.replaceState(null, "", withPart(location.hash, "", ["find", "f", "s"]));
    Object.assign(view, { filters: at.clause ? [at.clause] : [], sort: null, tab: "rows", hashState: "" });
    Object.assign(opts, { raw: "", all: at.all });
    findNote = at.note;
  }
  const given = hashPart(location.hash);
  if (given && given !== view.hashState) Object.assign(view, decodeState(given, fields));
  writeHash();

  R.tabs.classList.remove("hidden");
  const tabBtn = (id, label) => h("button", { class: "tab", role: "tab", "aria-selected": String(view.tab === id), onclick: () => { view.tab = id; show(); } }, label);
  const q = (top, skip, select = selectList()) => buildQuery({ collection: item.publicCollectionName, top, skip, select, filter: view.filters, rawFilter: opts.raw, company: ctx.company(), allCompanies: !!opts.all, hasCompany, orderby: view.sort ? [view.sort] : null });
  const selectList = () => (opts.selectOnly && grid?.hiddenCount() ? [...new Set([...keys, ...ord.map((f) => f.name).filter((x) => !grid.isHidden(x))])] : null);
  ctx.setObject({ odataUrl: () => new URL(q(pageSize(), 0), env.origin).href });

  function show() {
    cleanup?.(); cleanup = null; grid?.destroy(); grid = null; ctx.onDestroy(null); ctx.onEscape(null);
    clear(R.tabs, tabBtn("rows", "Rows"), tabBtn("fields", "Fields"));
    for (const r of [R.tool, R.foot]) r.classList.toggle("hidden", view.tab !== "rows");
    if (view.tab === "fields") renderFields(R.content, fields); else rows();
  }

  function rows() {
    const L = { rows: [], more: false, ms: null, total: null, busy: false, stop: false }; let gen = 0, restoring = true, timer = 0, detailRow = -1, exporting = false;
    const chipsHost = h("span", { class: "chips-host" }), loaded = h("span", { id: "loaded", class: "muted", role: "status" }), cols = h("button", { class: "btn", id: "columns-btn" });
    const optsRow = h("div", { class: `opts ${opts.open ? "" : "hidden"}` }), stateEl = h("div", { class: "gstate", role: "status" }), gridHost = h("div", { class: "gridhost" });
    const detail = h("aside", { class: "detail hidden", "aria-label": "Row detail" }), footMain = h("div", { class: "foot-main" }), footExtra = h("div", { class: "foot-extra" });
    const filterBtn = h("button", { class: "btn", id: "add-filter", onclick: (e) => addFilter(e.currentTarget, null) }, icon("plus", 12), "Filter");
    const optBtn = h("button", { class: "btn", id: "options-btn", "aria-expanded": String(!!opts.open), onclick: () => { opts.open = !opts.open; optBtn.setAttribute("aria-expanded", String(opts.open)); optsRow.classList.toggle("hidden", !opts.open); } }, "Options", icon("chevron-down", 12));
    const exportBtn = h("button", { class: "btn primary", id: "export-btn", onclick: doExport }, icon("download", 12), "Export");
    clear(R.tool, h("div", { class: "row tool-row" }, chipsHost, filterBtn, cols, optBtn, h("span", { class: "grow" }), loaded, exportBtn), findNote && h("p", { class: "note", id: "find-note", role: "status" }, findNote), optsRow);
    clear(R.foot, footMain, footExtra);
    clear(R.content, h("div", { class: "rows-wrap" }, h("div", { class: "gwrap" }, gridHost, stateEl), detail));

    grid = createGrid(gridHost, {
      keep: keys, columns: gridColumns(ord), pinned: view.pinned ?? keys.slice(0, 3), rowCount: 0,
      cell: (r, c) => L.rows[r]?.[c],
      onRowClick: (r) => openDetail(r),
      onKeySelect: (r) => { if (!detail.classList.contains("hidden") && r !== detailRow) openDetail(r); },
      onHeaderMenu: (name, anchor) => headerMenu(name, anchor),
      onSort: (name, dir) => { view.sort = dir ? { field: name, dir } : null; reload(); },
      onChange: ({ what, hidden }) => { view.hidden = hidden; labelCols(); if (what === "hidden" && !restoring) history.replaceState(null, "", withPart(location.hash, "", ["cols"])); if (what === "hidden" && opts.selectOnly && !restoring) { clearTimeout(timer); timer = setTimeout(reload, 300); } },
    });
    const g = grid;
    const wanted = view.cols && new Set([...view.cols, ...keys]);
    for (const name of wanted ? ord.map((f) => f.name).filter((x) => !wanted.has(x)) : view.hidden) g.setHidden(name, true);
    for (const [name, w] of Object.entries(view.widths || {})) g.setWidth(name, w);
    if (view.sort) g.setSort(view.sort.field, view.sort.dir);
    view.cols = null; restoring = false; labelCols();
    if (view.scrollLeft) g.scroller.scrollLeft = view.scrollLeft;
    cleanup = () => { clearTimeout(timer); gen++; Object.assign(view, { hidden: g.getState().hidden, pinned: g.getState().pinned, widths: g.getState().widths, scrollLeft: g.scroller.scrollLeft }); };
    ctx.onDestroy(() => { cleanup?.(); cleanup = null; });
    ctx.onEscape(() => closeDetail());
    drawOpts(); drawChips(); reload();

    function labelCols() { clear(cols, icon("columns", 12), `Columns ${g.hiddenCount() ? `${fields.length - g.hiddenCount()} of ${fields.length}` : fields.length}`); cols.onclick = () => g.openChooser(cols); syncExport(); }
    function syncExport() { const none = g.hiddenCount() >= fields.length; exportBtn.disabled = none || exporting; exportBtn.title = none ? "Show at least one column to export" : ""; }
    function openDetail(r) {
      if (!L.rows[r]) return;
      detailRow = r; detail.classList.remove("hidden");
      renderDetail(detail, { row: L.rows[r], fields, onClose: closeDetail, query: view.fieldFilter, onQuery: (v) => { view.fieldFilter = v; } });
    }
    function closeDetail() { detailRow = -1; detail.classList.add("hidden"); clear(detail); g.clearSelection(); }
    function addFilter(anchor, preset) { openFilter(anchor, fields, preset, (c) => { view.filters.push(c); drawChips(); reload(); }, (name) => seenValues(L.rows, name)); }
    function drawChips() {
      const drop = (key) => () => { opts[key] = key === "raw" ? "" : false; drawOpts(); drawChips(); reload(); };
      renderChips(chipsHost, view.filters, (i) => { view.filters.splice(i, 1); drawChips(); reload(); },
        [opts.all && { text: "All companies", onRemove: drop("all") }, opts.raw && { text: `Raw: ${opts.raw}`, onRemove: drop("raw") }].filter(Boolean));
      ctx.syncCompany();
    }
    function sortBy(name, dir) { g.setSort(dir ? name : null, dir); view.sort = dir ? { field: name, dir } : null; reload(); }
    function headerMenu(name, anchor) {
      const pinned = g.getState().pinned.includes(name);
      openMenu(anchor, [{ label: "Filter by this column", onClick: () => addFilter(filterBtn, name) }, null,
        { label: "Sort ascending", onClick: () => sortBy(name, "asc") }, { label: "Sort descending", onClick: () => sortBy(name, "desc") }, { label: "Clear sort", disabled: view.sort?.field !== name, onClick: () => sortBy(name, null) }, null,
        { label: pinned ? "Unpin" : "Pin", onClick: () => g.setPinned(pinned ? g.getState().pinned.filter((x) => x !== name) : [...g.getState().pinned, name]) }, { label: "Hide column", onClick: () => g.setHidden(name, true) }]);
    }
    function drawOpts() {
      const box = (label, key, extra = {}) => h("label", { class: "chk" }, h("input", { type: "checkbox", checked: !!opts[key], ...extra, onchange: (e) => { opts[key] = e.target.checked; drawChips(); reload(); } }), label);
      const raw = h("input", { type: "text", id: "raw-filter", class: "raw", placeholder: "Raw $filter, e.g. Amount gt 100", "aria-label": "Raw $filter", value: opts.raw || "", onchange: (e) => { opts.raw = e.target.value.trim(); drawChips(); reload(); } });
      const page = h("select", { id: "page-size", "aria-label": "Page size", onchange: (e) => { opts.page = Number(e.target.value); reload(); } }, [50, 200, 500, 1000].map((v) => h("option", { value: v, selected: v === pageSize() }, `${v} per page`)));
      const total = h("span", { id: "count-result", class: "muted" }, L.total != null ? `${n(L.total)} rows` : "");
      const count = h("button", { class: "btn", id: "count-btn", onclick: async () => {
        total.textContent = "Counting...";
        try { L.total = await fetchCount(env, buildCountQuery({ collection: item.publicCollectionName, filter: view.filters, rawFilter: opts.raw, company: ctx.company(), allCompanies: !!opts.all, hasCompany }), { signal }); total.textContent = `${n(L.total)} rows`; drawLoaded(); } catch (e) { total.textContent = e.message || "Count failed"; }
      } }, "Count");
      clear(optsRow, box("All companies", "all", { disabled: !hasCompany }), box("Fetch only shown columns", "selectOnly"), page, raw, count, total);
    }
    function drawLoaded() { loaded.title = L.ms != null ? `The first rows arrived in ${L.ms} ms` : ""; loaded.textContent = !L.rows.length ? "" : L.more ? `${n(L.rows.length)} loaded${L.total != null ? ` of ${n(L.total)}` : ""}, more available` : `${n(L.rows.length)} rows (all)`; }
    function nCols() { return selectList()?.length ?? fields.length; }
    function room() { return Math.min(ROW_CAP - L.rows.length, Math.floor((CELL_CAP - L.rows.length * nCols()) / nCols())); }
    function drawFoot() {
      const cap = L.more && room() <= 0 ? (L.rows.length >= ROW_CAP ? `${n(ROW_CAP)} loaded. Filter, or export.` : "Too wide to load more. Turn on Fetch only shown columns.") : "";
      const can = L.more && !cap && !L.busy;
      clear(footMain, h("div", { class: "foot-msg" },
        L.busy ? [h("span", { role: "status" }, `Loading ${n(L.rows.length)} rows...`), h("button", { class: "btn", id: "load-stop", onclick: () => { L.stop = true; } }, "Stop")]
          : [can && h("button", { class: "btn", id: "load-next", onclick: () => more(false) }, `Load next ${pageSize()}`), can && h("button", { class: "btn", id: "load-all", onclick: () => more(true) }, `Load all (up to ${n(ROW_CAP)})`)],
        cap && h("span", { id: "cap-note", role: "status" }, cap)));
    }
    function setState(text, ...extra) { stateEl.classList.toggle("hidden", !text); clear(stateEl, text && h("p", {}, text), extra); }
    function problem(e, inline) { if (!inline) stateEl.classList.remove("hidden"); ctx.fail(e, { retry: () => (inline ? more(false) : reload()), inline, host: inline ? footExtra : stateEl }); }
    async function reload() {
      writeHash();
      const my = ++gen;
      if (my > 1) { findNote = ""; R.tool.querySelector("#find-note")?.remove(); } // the note is about the first search only
      L.rows = []; L.more = false; L.busy = false; L.total = null; g.setRows(0); closeDetail(); drawLoaded(); clear(footMain); clear(footExtra);
      setState("Loading rows...");
      const t0 = performance.now();
      let page;
      try { page = await fetchPage(env, q(pageSize(), 0), { signal }); } catch (e) { if (my === gen) { setState(""); problem(e, false); } return; }
      if (my !== gen) return;
      Object.assign(L, { rows: page.rows, more: page.more, ms: Math.round(performance.now() - t0) });
      g.setRows(L.rows.length); if (view.scrollLeft) g.scroller.scrollLeft = view.scrollLeft;
      drawLoaded(); drawFoot(); drawOpts();
      if (L.rows.length) return setState("");
      const co = ctx.company();
      setState(hasCompany && !opts.all ? `No rows match in ${co || "your default company"}.` : "No rows match.",
        hasCompany && !opts.all && h("button", { class: "btn ghost", id: "all-companies", onclick: () => { opts.all = true; drawOpts(); drawChips(); reload(); } }, "All companies"),
        view.filters.length > 0 && h("button", { class: "btn ghost", onclick: () => { view.filters = []; drawChips(); reload(); } }, "Clear filters"));
    }
    async function more(all) {
      if (L.busy || !L.more) return;
      const my = gen; L.busy = true; L.stop = false; drawFoot();
      if (footExtra.querySelector(".problem")) clear(footExtra);
      try {
        do {
          const r = room(); if (r <= 0) break;
          const page = await fetchPage(env, q(Math.min(all ? BATCH_ALL : pageSize(), r), L.rows.length), { signal });
          if (my !== gen) return;
          for (const row of page.rows) L.rows.push(row);
          L.more = page.more; g.setRows(L.rows.length); drawLoaded(); drawFoot();
        } while (all && L.more && !L.stop && room() > 0);
      } catch (e) { if (my === gen && e?.name !== "AbortError") { L.busy = false; drawFoot(); return problem(e, true); } }
      if (my === gen) { L.busy = false; drawFoot(); }
    }
    /** Export reads every matching row, not only the loaded ones: when there are more, say so and offer a cap before starting. */
    function doExport() {
      if (!L.more) return runExport(EXPORT_LIMITS.rows);
      const cap = h("input", { type: "number", id: "export-cap", min: 1, max: EXPORT_LIMITS.rows, value: Math.min(L.total ?? EXPORT_LIMITS.rows, EXPORT_LIMITS.rows), "aria-label": "Rows to export" });
      const go = () => runExport(Math.max(1, Math.min(EXPORT_LIMITS.rows, Math.floor(Number(cap.value)) || EXPORT_LIMITS.rows)));
      clear(footExtra, h("div", { class: "foot-msg", id: "export-confirm", role: "status" },
        h("span", {}, `Only ${n(L.rows.length)} rows are loaded${L.total != null ? ` of ${n(L.total)}` : ""}, but Export reads every matching row. Stop after`), cap, h("span", {}, "rows."),
        h("button", { class: "btn", id: "export-go", onclick: go }, "Export"), h("button", { class: "btn ghost", id: "export-no", onclick: () => clear(footExtra) }, "Cancel")));
      cap.focus();
    }
    async function runExport(limitRows) {
      const st = g.getState(), shown = ord.filter((f) => !g.isHidden(f.name)).map((f) => f.name);
      if (!shown.length) return clear(footExtra);
      exporting = true; syncExport();
      try {
        await startExport({ env, collection: item.publicCollectionName, columns: shown.map((x) => ({ name: x })), totalColumns: ord.length, host: footExtra, parentSignal: signal, limitRows,
          query: (top, skip) => q(top, skip, st.hidden.length ? shown : null), onFail: (e) => problem(e, true) });
      } finally { exporting = false; syncExport(); }
    }
  }
  show();
}
