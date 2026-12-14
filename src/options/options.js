// Options tab (plan 3.4). Owner of the layout. Slots for WP6: #slot-pairing (D365 Suite app disclosure body), #slot-bookmarks, #slot-catalog.
import { ext } from "../shared/api.js";
import { loadDoc, updateDoc, onDocChange } from "../shared/store.js";
import { guessEnv, normalizeOrigin } from "../shared/model.js";
import { uid, pruneEnv } from "../shared/routes.js";
import { $, h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openCache } from "../shared/metacache.js";
import { renderEnvList, checkAddress, companyOf, makeEnv, moveEnv, originPattern, renumber, sorted } from "./env-list.js";
import { renderTransfer, mergeImport, importMode, droppedOrigins, pl } from "./transfer.js";
import { mountPairing, mountCatalogFile } from "./pairing.js";
import { mountBookmarks } from "./bookmarks.js";
import { mountShortcuts } from "./shortcuts.js";

const state = { envs: [], perms: {}, confirming: null, open: null, added: null }; // added: the row just added here
let doc = null;          // last known stored document
let saving = 0;          // own writes in flight: their storage events are ignored
let shortcuts = null;    // the icon-click choice shown in "Toolbar icon and shortcuts"
let ownJson = "";        // JSON of the doc as saved by this page; storage events equal to it are ignored

const contains = async (origins) => { try { return await ext.permissions.contains({ origins }); } catch { return false; } };
const drop = async (origins) => { try { if (origins.length) await ext.permissions.remove({ origins }); } catch { /* granted by the manifest (test build) */ } };

async function refresh(next, redraw = true) {
  doc = next || await loadDoc();
  ownJson = JSON.stringify(doc);
  state.envs = doc.environments;
  shortcuts?.setIconClick(doc.settings.iconClick);
  for (const e of doc.environments) state.perms[e.id] = await contains([originPattern(e)]);
  if (redraw) draw();
}

async function mutate(fn) {
  saving++;
  let saved;
  try { saved = await updateDoc((d) => { fn(d); }); } finally { saving--; }
  doc = saved; ownJson = JSON.stringify(saved); state.envs = saved.environments;
  return saved;
}

async function clearCache(envId) {
  try { const c = await openCache(); try { await c.clearEnv(envId); } finally { c.close(); } } catch { /* best effort */ }
}

const api = {
  async save(id, patch) {
    Object.assign(state.envs.find((e) => e.id === id) || {}, patch); // a redraw right after a blur shows the new value
    await mutate((d) => Object.assign(d.environments.find((e) => e.id === id) || {}, patch));
  },
  async move(id, to) { await mutate((d) => { d.environments = moveEnv(d.environments, id, to); }); draw(); },
  async remove(id) {
    const env = state.envs.find((e) => e.id === id);
    state.confirming = null;
    await mutate((d) => { d.environments = renumber(sorted(d.environments.filter((e) => e.id !== id))); pruneEnv(d.routes, id); });
    if (env) await drop([originPattern(env)]);
    try { await ext.scripting.unregisterContentScripts({ ids: [id] }); } catch { /* not registered */ }
    await clearCache(id);
    delete state.perms[id];
    draw();
  },
  async allow(id) {
    const env = state.envs.find((e) => e.id === id);
    if (!env) return;
    const ok = await ext.permissions.request({ origins: [originPattern(env)] }).catch(() => false);
    state.perms[id] = !!ok; draw();
  },
};

async function add(input, urlBox, err) {
  const guess = checkAddress(input, guessEnv);
  err.textContent = "";
  if (!guess) { err.textContent = "Enter an https address, for example https://contoso-uat.sandbox.operations.dynamics.com."; return; }
  const dup = state.envs.find((e) => e.origin.toLowerCase() === guess.origin.toLowerCase());
  if (dup) { err.textContent = `${guess.origin} is already ${dup.name}.`; return; }
  const id = uid("e");
  // Must be called synchronously from the click / Enter (user gesture), before any await.
  const asking = ext.permissions.request({ origins: [originPattern(guess)] }).catch(() => false);
  // The row is saved before the browser's question is answered: it reads "Not allowed yet" until then.
  await mutate((d) => { d.environments.push(makeEnv(guess, id, d.environments.length + 1, companyOf(input))); });
  state.perms[id] = await contains([originPattern(guess)]);
  urlBox.value = "";
  state.added = id;
  draw();
  $(`[data-env="${id}"] input`)?.focus();
  const granted = !!(await asking);
  if (granted !== state.perms[id]) { state.perms[id] = granted; redrawKeepingFocus(); }
}

/** Redraw without losing the field in use; blur first so a half-typed value is saved. */
function redrawKeepingFocus() {
  const at = document.activeElement;
  const id = at?.closest?.("[data-env]")?.dataset.env, label = at?.getAttribute("aria-label");
  if (id) at.blur();
  draw();
  if (id && label) listHost.querySelector(`[data-env="${id}"] [aria-label="${CSS.escape(label)}"]`)?.focus();
}

async function applyImport(next, mode, folderName, asking) {
  await asking;
  let before, result;
  // Merge into the document as stored now, not into this page's copy (the panel may have changed it since).
  await mutate((d) => {
    before = structuredClone(d);
    mode = importMode(mode, d);
    result = mergeImport(d, next, mode, folderName);
    const { environments, routes, settings } = result.doc;
    Object.assign(d, { environments, routes, settings });
  });
  if (mode === "replace") await drop(droppedOrigins(before, doc).map((o) => o + "/*"));
  await refresh(doc);
  if (mode === "replace") return "Imported the file.";
  if (result.addedRoutes) return `Added ${pl(result.addedRoutes, "link")}${mode === "folder" ? ` in folder "${folderName}"` : ""}.`;
  return result.addedEnvs ? `Added ${pl(result.addedEnvs, "environment")}. The file's links are already here.` : "Nothing new: everything in the file is already here.";
}

let listHost, transferHost;
const draw = () => renderEnvList(listHost, state, api, draw);

async function init() {
  const urlBox = h("input", { type: "text", id: "env-url", placeholder: "Paste an F&O address", "aria-label": "F&O address", class: "grow", autocomplete: "off" });
  const err = h("p", { class: "small bad", id: "add-error", role: "alert" });
  const go = () => add(urlBox.value, urlBox, err);
  urlBox.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  listHost = h("div", { id: "env-list" });
  transferHost = h("div", { id: "transfer" });
  const shortcutsHost = h("section", { id: "shortcuts" });
  const slotPairing = h("div", { id: "slot-pairing", class: "slot" });
  const slotCatalog = h("div", { id: "slot-catalog" });
  const pairing = h("details", { id: "devsuite" }, h("summary", {}, "D365 Suite app: not paired"), slotPairing,
    h("div", { class: "catalog" }, h("p", { class: "small muted" }, "Catalog file: table, entity and menu item names for search, without pairing. It is not a settings file."), slotCatalog));
  clear($("#app"),
    h("h1", {}, "Environments"),
    h("div", { class: "row add" }, urlBox, h("button", { class: "btn primary", id: "env-add", onclick: go }, icon("plus"), "Add")),
    err, listHost,
    h("p", { class: "small muted", id: "links-note" }, "Links are edited in the side panel: use the ... button on a link."),
    transferHost, shortcutsHost, pairing);
  const slots = renderTransfer(transferHost, { getDoc: loadDoc, apply: applyImport, request: (origins) => ext.permissions.request({ origins: origins.map((o) => o.replace(/\/+$/, "") + "/*") }).catch(() => false) });
  shortcuts = mountShortcuts(shortcutsHost, { save: (iconClick) => mutate((d) => { d.settings = { ...d.settings, iconClick }; }) });
  const redraw = mountPairing(slotPairing);
  mountBookmarks(slots.bookmarks);
  mountCatalogFile(slotCatalog, redraw);
  let hash = "";
  try { hash = decodeURIComponent(location.hash.replace(/^#/, "")); } catch { /* malformed address: ignore it */ }
  const pre = hash.startsWith("add=") ? hash.slice(4) : "";
  if (pre && normalizeOrigin(pre)) urlBox.value = pre;
  await refresh();
  urlBox.focus();
  // Always take the new document; only the redraw waits while a field in the list has focus.
  onDocChange((d) => { if (!saving && JSON.stringify(d) !== ownJson) refresh(d, !listHost.contains(document.activeElement)); });
}

init();
