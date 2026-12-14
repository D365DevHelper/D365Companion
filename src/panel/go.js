// Panel mode "Go" (plan 3.1): search box, flat sectioned link list / results, opens in the selected env, keyboard. Pure UI over `S`.
// S = { doc, envs (sorted), selected (env id), tab: { id, url, env, company }, ui }; api = { open, pick, openOptions, addSite, entities }.
import { h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { flatten, applyOverride } from "../shared/routes.js";
import { unavailableReason } from "../shared/url.js";
import { adhoc, targetKey, tagOf } from "../shared/search.js";
import { getRecent } from "../shared/store.js";
import { sections, pathLabel, showMenu } from "./tree.js";
import { createEdit } from "./go-edit.js";
import { openRow, destRoute, findResults, safe } from "./go-open.js";
import { firstRun } from "./go-first.js";

const RECENT_MAX = 3;
const KIND_ICON = { mi: "form", form: "form", table: "table", entity: "table", url: "external" };
const noteEl = (text) => h("p", { class: "note muted", role: "status", id: "go-note" }, text);

const words = (text) => ` ${text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
const hasWord = (text, word) => !!word && words(text).includes(words(word));

export function createGo(host, S, api) {
  const input = h("input", { type: "search", class: "search", id: "go-search", placeholder: "Search or type a name", "aria-label": "Search",
    title: "Type a name: Enter opens the form, Shift+Enter table data, Alt+Enter the table browser. Add a number (PurchTable PO-00123) to find that record. Prefixes: f: form, t: table, e: entity, c: class",
    autocomplete: "off", spellcheck: false, role: "combobox", "aria-controls": "go-list", "aria-expanded": "true", oninput: () => { S.note = ""; render(); } });
  const addBtn = h("button", { class: "btn icon add", "aria-label": "Add this page", title: "Add this page", onclick: () => edit.addPage(addBtn) }, icon("plus"));
  const searchRow = h("div", { class: "s-bar search-row" }, input, addBtn);
  const list = h("div", { id: "go-list", class: "list", role: "listbox", "aria-label": "Results" });

  // rendered = the render whose rows are on screen; a key waits until it equals token (the newest render), see settle().
  let waiting = false, rows = [], sel = -1, token = 0, rendered = -1, current = Promise.resolve(), blockName = null, firstDone;
  const first = new Promise((r) => { firstDone = r; });
  const env = () => S.envs.find((e) => e.id === S.selected) || S.envs[0];
  const edit = createEdit({ host, S, api, env, input, render: () => render() });
  host.append(searchRow, edit.undoLine, list);

  /** dataName: the table name when Shift+Enter / Alt+Enter may open this row's table (block rows, Tables rows, saved table links);
   *  grp: the result group the row is in. */
  function reg(el, route, dataName = null, grp = null) {
    const entry = { el, route, dataName, grp };
    el.id = "row-" + rows.length;
    el.addEventListener("click", (e) => activate(rows.indexOf(entry), e.ctrlKey || e.metaKey));
    el.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); activate(rows.indexOf(entry), true); } });
    rows.push(entry);
    return el;
  }

  function routeRow(route, path = [], dataName = null, grp = null, label = null) {
    const tip = path.length ? `${path.join(" / ")} / ${route.name}` : route.name;
    const name = edit.isEditing(route.id) ? edit.nameBox(route) : h("span", { class: "name ellipsis", title: tip }, route.name);
    const target = applyOverride(route, env().id).target, kind = target?.kind;
    const why = unavailableReason(route, env(), S.envs);
    // A reason whose environments the name already spells out ("... (DEV only)") is not said again; it stays in the tooltip.
    const named = why ? S.envs.filter((e) => hasWord(why, e.short)) : [];
    const said = named.length > 0 && named.every((e) => hasWord(route.name, e.short));
    if (said && name.title) name.title = `${tip}: ${why}`;
    const el = h("div", { class: why ? "item route off" : "item route", role: "option", "aria-selected": "false", "aria-disabled": why ? "true" : null },
      h("span", { class: "kind-icon muted" }, KIND_ICON[kind] ? icon(KIND_ICON[kind]) : null),
      name, label ? h("span", { class: "label muted small ellipsis", title: label }, label) : h("span", { class: "grow" }), why && !said ? h("span", { class: "why muted small ellipsis", title: why }, why) : null,
      h("span", { class: "kind muted small" }, tagOf(applyOverride(route, env().id).target)),
      edit.rowItems(route).length ? moreButton(route.name) : null); // no button when its menu would be empty
    return reg(el, route, dataName ?? (kind === "table" ? target.name : null), grp);
  }

  // A heading is a Tab stop of its own (the arrows move over links only); Enter or Shift+F10 on it opens its menu.
  const heading = (folder, label, parts) => h("div", { class: "section-label s-group heading", role: "group", "aria-label": label, tabindex: "0", dataset: { folder: folder.id } },
    edit.isEditing(folder.id) ? edit.nameBox(folder) : h("div", { title: label }, pathLabel(parts)), moreButton(label));

  /** The visible way into the right-click menu: opens the same one, under the button. Not a Tab stop unless its row is selected
   *  (setSel), so Tab leaves a long list quickly; Shift+F10 / the Menu key open the same menu. */
  function moreButton(name) {
    return h("button", { class: "row-more", tabindex: "-1", "aria-label": `More for ${name}`, title: "More",
      onauxclick: (e) => e.stopPropagation(),
      onclick: (e) => { e.stopPropagation(); const b = e.currentTarget.getBoundingClientRect(); menuFor(e.currentTarget, b.right, b.bottom); } }, icon("more"));
  }

  const mark = (r, on) => { r.el.setAttribute("aria-selected", String(on)); r.el.querySelector(".row-more")?.setAttribute("tabindex", on ? "0" : "-1"); };

  function setSel(i) {
    if (rows[sel]) mark(rows[sel], false);
    sel = Math.max(-1, Math.min(i, rows.length - 1));
    const r = rows[sel];
    if (r) { mark(r, true); r.el.scrollIntoView({ block: "nearest", inline: "nearest" }); input.setAttribute("aria-activedescendant", r.el.id); }
    else input.removeAttribute("aria-activedescendant");
  }

  /** The one line above the results (errors, "Added ..."); the next input clears it. Drawn in place so the selection stays. */
  function note(text) {
    S.note = text;
    if (!S.envs.length) return render();
    list.querySelector("#go-note")?.remove();
    if (text) list.prepend(noteEl(text));
  }

  /** A row that is not available in this environment says why instead of doing nothing. */
  function activate(i, newTab = false) {
    const r = rows[i], why = r && unavailableReason(r.route, env(), S.envs);
    if (why) note(why);
    else if (r) api.open(r.route, env(), newTab);
  }

  /** Shift+Enter (table data) / Alt+Enter (table browser) on a row that names a table, or on the saved link above an "Open" block
   *  (the block's name); any other row: plain Enter. */
  function activateAs(dest, newTab) {
    const r = rows[sel], name = r?.dataName ?? (r?.grp === "top" ? blockName : null);
    if (dest && name && !unavailableReason(r.route, env(), S.envs)) api.open({ ...destRoute(name, dest), company: r.route.company ?? null }, env(), newTab); // the link's own company stays
    else activate(sel, newTab);
  }

  /** True once the rows on screen belong to the text now in the box (waits for the render in flight); false if it changed meanwhile. */
  async function settle() {
    const text = input.value;
    await first;
    while (rendered !== token) await current;
    return input.value === text;
  }

  async function renderList(keepId, my) {
    const recents = await safe(() => getRecent(env().id));
    if (my !== token) return;
    // Keyboard focus inside the list survives the redraw (same heading, or the same link's "...").
    const held = list.contains(document.activeElement) ? document.activeElement : null;
    const heldFolder = held?.closest(".heading")?.dataset.folder, heldRow = rows.find((r) => r.el.contains(held))?.route.id;
    clear(list); rows = []; sel = -1;
    if (S.note) list.append(noteEl(S.note));
    const secs = sections(S.doc.routes);
    if (!secs.length) list.append(h("p", { class: "note muted" }, "No pages yet. Add this page (+), or import bookmarks in Options."));
    for (const s of secs) {
      if (s.folder) list.append(heading(s.folder, s.label, s.parts));
      for (const r of s.routes) list.append(routeRow(r));
    }
    // Recent = what was opened by name and is not saved (a saved link is already on screen).
    const saved = new Set(flatten(S.doc.routes).map(({ route }) => targetKey(applyOverride(route, env().id).target)));
    const fresh = recents.filter((r) => !saved.has(targetKey(r.target))).slice(0, RECENT_MAX);
    if (fresh.length) {
      list.append(h("div", { class: "section-label s-group recent", role: "presentation" }, `Recent (${env().short})`));
      fresh.forEach((r, i) => list.append(routeRow({ ...adhoc(r.target?.kind, r.name), id: "rec-" + i, target: r.target })));
    }
    const k = keepId ? rows.findIndex((r) => r.route.id === keepId) : -1;
    if (k >= 0) setSel(k);
    if (held?.matches(".rename")) input.focus(); // a rename that ended (Enter, Escape): typing continues in the search box
    else if (held) {
      const el = heldFolder ? [...list.querySelectorAll(".heading")].find((x) => x.dataset.folder === heldFolder) : rows.find((r) => r.route.id === heldRow)?.el;
      ((held.matches(".row-more") || !heldFolder ? el?.querySelector(".row-more") : el) || input).focus();
    }
    const rn = list.querySelector(".rename");
    if (rn) { rn.focus(); rn.select(); }
  }

  async function renderSearch(q, my) {
    const e = env();
    const { kind, text, res } = await findResults(q, S, api, e);
    if (my !== token) return;
    const block = res.groups.find((g) => g.id === "open")?.items ?? [], hasTable = block.some((i) => i.dest !== "form");
    blockName = hasTable ? block[0].route.target.name : null; // no table rows: Shift/Alt+Enter are plain Enter
    clear(list); rows = []; sel = -1;
    if (S.note) list.append(noteEl(S.note));
    for (const g of res.groups) {
      if (g.id === "notin" && !res.total) list.append(h("p", { class: "note muted" }, `Nothing named '${text}' in the catalog.`));
      if (g.label) list.append(h("div", { class: "section-label s-group ellipsis", role: "presentation", title: g.label }, g.label));
      for (const it of g.items) {
        if (g.id === "find") list.append(reg(openRow(it, null), it.route, null, g.id)); // Enter, Shift+Enter and Alt+Enter all open it
        else if (g.id === "open" || g.id === "notin") list.append(reg(openRow(it, moreButton(it.route.name)), it.route, it.dest === "form" && (g.id === "notin" || !hasTable) ? null : it.route.target.name, g.id));
        else list.append(routeRow(it.route, it.path, g.id === "tables" ? it.route.name : null, g.id, it.label));
      }
      if (g.more) list.append(h("p", { class: "note muted small" }, `${g.more} more, keep typing`));
    }
    if (kind === "class" && e.kind === "prod") list.append(h("p", { class: "note muted" }, `Class runner is not available in ${e.short}.`));
    else if (!res.groups.length && text) list.append(h("p", { class: "note muted" }, `Nothing named '${text}'.`));
    // First available real hit; a name the catalog lacks only when it is all there is; nothing when every row is unavailable.
    const off = (r) => unavailableReason(r.route, e, S.envs);
    let at = rows.findIndex((r) => r.grp !== "notin" && !off(r));
    if (at < 0 && !res.total) at = rows.findIndex((r) => !off(r));
    setSel(at);
  }

  function render() {
    if (!S.doc) return current; // not loaded yet: the first render comes with the data
    const my = ++token;
    const keep = rows[sel]?.route.id;
    const has = S.envs.length > 0;
    searchRow.classList.toggle("hidden", !has);
    if (!has) rows = [];
    const run = !has ? Promise.resolve(firstRun(list, S, api)) : input.value.trim() ? renderSearch(input.value, my) : renderList(keep, my);
    return (current = run.finally(() => { if (my === token) { rendered = my; firstDone(); } }));
  }

  /** The one menu of a heading or a row, at viewport point (x, y). False when there is nothing to offer. */
  function menuFor(target, x, y) {
    const box = host.getBoundingClientRect(), px = x - box.left, py = y - box.top;
    const head = target.closest(".heading");
    const row = target.closest(".item"), r = rows.find((one) => one.el === row);
    const items = head ? edit.headingItems(head.dataset.folder, px, py) : r ? edit.rowItems(r.route, px, py) : [];
    if (items.length) showMenu(host, px, py, items);
    return items.length > 0;
  }

  list.addEventListener("contextmenu", (e) => { if (menuFor(e.target, e.clientX, e.clientY)) e.preventDefault(); });

  const menuUnder = (el) => { const b = el.getBoundingClientRect(); return menuFor(el, b.right, b.bottom); };

  /** Enter, with its modifiers as pressed now: acts on the results of the text as typed (waits if they are still being drawn). */
  function enter(e) {
    e.preventDefault();
    const dest = e.shiftKey && !e.altKey ? "data" : e.altKey && !e.shiftKey ? "browser" : null, newTab = e.ctrlKey || e.metaKey;
    if (S.doc && rendered === token) activateAs(dest, newTab);
    else if (!waiting) { waiting = true; settle().then((ok) => ok && activateAs(dest, newTab)).finally(() => { waiting = false; }); } // one Enter at a time
  }

  function onKey(e) {
    if (host.classList.contains("hidden") || e.target.closest?.(".menu") || e.target.classList?.contains("rename")) return;
    if (!S.doc) return e.key === "Enter" && e.target === input && enter(e); // typed before the data was there
    if (!S.envs.length) return;
    if (e.key === "Enter" && e.target.closest?.("button")) return; // a focused button (env segment, +) keeps its own Enter
    const head = e.target.closest?.(".heading");
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      const on = e.target.closest?.(".heading, .item") || rows[sel]?.el;
      if (on && menuUnder(on)) e.preventDefault();
    } else if (e.key === "Enter" && head) { e.preventDefault(); menuUnder(head); }
    else if (e.altKey && !e.ctrlKey && /^Digit[1-9]$/.test(e.code)) {
      const to = S.envs[+e.code.slice(5) - 1];
      if (to) { e.preventDefault(); api.pick(to); }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const down = e.key === "ArrowDown";
      if (!head) return setSel(sel + (down ? 1 : -1));
      // From a heading: the link below or above it, and back to the search box.
      const next = rows.findIndex((r) => head.compareDocumentPosition(r.el) & Node.DOCUMENT_POSITION_FOLLOWING);
      setSel(down ? next : Math.max(0, next - 1));
      input.focus();
    }
    else if (e.key === "Enter") enter(e);
    else if (e.key === "Escape" && input.value) { e.preventDefault(); input.value = ""; S.note = ""; render(); } // preventDefault: the popup stays open
  }
  document.addEventListener("keydown", onKey);

  return { render, note, input, focus: () => (S.envs.length ? input : list.querySelector(".btn.primary"))?.focus() };
}
