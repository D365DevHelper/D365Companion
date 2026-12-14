// Side panel shell (plan 3.1): environment selector, mode tabs, state, opening routes. Mode "Go" lives in go.js; "This page" is WP5's page.js.
import { ext, send } from "../shared/api.js";
import { MSG, guessEnv, normalizeOrigin, companyCheck } from "../shared/model.js";
import { loadDoc, onDocChange, getUi, setUi, addRecent, updateDoc } from "../shared/store.js";
import { resolveRoute, envOf, parseFnoUrl } from "../shared/url.js";
import { applyOverride, uid } from "../shared/routes.js";
import { h, clear, $ } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { createGo } from "./go.js";
import { entities as catalogEntities } from "../shared/catalog.js";
import { openCache } from "../shared/metacache.js";
import { knownEntity } from "../shared/usual.js";

// `?view=popup` = the toolbar icon's search box: the same page, Go only, nothing remembered about the mode, closes after opening.
const popup = new URLSearchParams(location.search).get("view") === "popup";
if (popup) document.documentElement.classList.add("popup");
const born = Date.now();
const S = { doc: null, envs: [], selected: null, tab: { id: null, url: "", env: null, company: null }, ui: {}, mode: "go", note: "", windowId: null, popup };
// `?tab=<id>` pins the "active tab" (tests open the panel in a tab of its own; the real side panel never needs it).
const pinned = Number(new URLSearchParams(location.search).get("tab")) || null;
const app = $("#app"), bar = $("#env-bar"), tabs = $("#mode-tabs"), goHost = $("#go-mode"), pageHost = $("#page-mode");
let go, pageMounted = false, pageView = null;

async function refreshTab() {
  let tab = null;
  try { tab = pinned ? await ext.tabs.get(pinned) : (await ext.tabs.query({ active: true, currentWindow: true }))[0]; } catch { /* tab gone */ }
  const url = tab?.url || "";
  const env = envOf(url, S.envs);
  if (tab?.windowId != null) S.windowId = tab.windowId; // read now: sidePanel.open must be called inside the click, with no await first
  S.tab = { id: tab?.id ?? null, url, env, company: env ? parseFnoUrl(url)?.company ?? null : null };
}

async function load() {
  S.doc = await loadDoc();
  S.envs = [...S.doc.environments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  S.ui = await getUi();
  restoreSelection();
  await refreshTab();
}

/** The selection is sticky: only the user changes it (never the active tab). Nothing usable stored: first non-production env. */
function restoreSelection() {
  const known = (id) => S.envs.some((e) => e.id === id);
  if (known(S.selected)) return;
  S.selected = known(S.ui.selectedEnv) ? S.ui.selectedEnv : (S.envs.find((e) => e.kind !== "prod") ?? S.envs[0])?.id ?? null;
  if (S.selected && S.selected !== S.ui.selectedEnv) { S.ui.selectedEnv = S.selected; setUi({ selectedEnv: S.selected }); }
}

const selectedEnv = () => S.envs.find((e) => e.id === S.selected);

function pick(env) {
  S.selected = env.id; S.note = ""; S.ui.selectedEnv = env.id; setUi({ selectedEnv: env.id });
  renderBar(); go.render(); go.focus();
}

/** Head: in Go the selector and the selected env's company; in This page the tab's env. Production marks the whole head. */
function renderBar() {
  if (popup) return renderPopupBar();
  const onPage = S.mode === "page";
  const e = onPage ? S.tab.env : selectedEnv();
  bar.classList.toggle("prod", e?.kind === "prod");
  if (!S.envs.length) return clear(bar, h("div", { class: "bar-head" }, gear()));
  const label = onPage ? h("span", { class: "bar-label ellipsis", title: e?.name }, e?.name) : h("span", { class: "bar-label", id: "env-label" }, "Open links in");
  clear(bar, h("div", { class: "bar-head" }, label, companyMark(e), gear()), onPage ? null : selector());
}

/** Popup head on one line (it wraps only when many environments need the room): label, selector, company, Side panel, gear. */
function renderPopupBar() {
  const e = selectedEnv();
  bar.classList.toggle("prod", e?.kind === "prod");
  const label = S.envs.length ? h("span", { class: "bar-label", id: "env-label" }, "Open links in") : null;
  clear(bar, h("div", { class: "bar-head" }, label, S.envs.length ? selector() : null, companyMark(e), sideButton(), gear()));
}

/** The user gesture must reach sidePanel.open / sidebarAction.open synchronously: no await before them. */
function openSidePanel() {
  const fail = () => go.note("The side panel could not be opened here. Use the browser's side panel button.");
  let p;
  try {
    if (ext.sidePanel?.open && S.windowId != null) p = ext.sidePanel.open({ windowId: S.windowId });
    else if (ext.sidebarAction?.open) p = ext.sidebarAction.open();
    else return fail();
  } catch { return fail(); }
  Promise.resolve(p).then(() => window.close(), fail);
}
const sideButton = () => h("button", { class: "btn", id: "side-panel", title: "Open the full side panel", onclick: openSidePanel }, "Side panel");

function companyMark(e) {
  // A tab in a wrong company warns whatever is selected; otherwise the company of the env the head is about.
  const tab = S.tab.env, chk = tab ? companyCheck(tab, S.tab.company || tab.defaultCompany) : { wrong: false };
  const of = chk.wrong ? tab : e;
  if (!of) return null;
  const cmp = tab?.id === of.id && S.tab.company ? S.tab.company : of.defaultCompany;
  const text = [of.kind === "prod" ? "PRODUCTION" : null, cmp].filter(Boolean).join(" · ");
  const full = `${chk.wrong && of.id !== e?.id ? `${of.short} tab: ` : ""}${text}${chk.wrong ? `, expected ${chk.expected.join(" or ")}` : ""}`;
  return h("span", { class: `company ${chk.wrong ? "warn" : `small ${of.kind === "prod" ? "prod" : "muted"}`}`, title: `Company: ${full}`, dataset: { wrong: chk.wrong ? "1" : "" } }, full);
}

const selector = () => h("div", { class: "envs", role: "group", "aria-labelledby": "env-label", title: "Alt+1 to Alt+9 switches" }, S.envs.map((e, i) =>
  h("button", { class: `envbtn ${e.kind}`, "aria-pressed": String(e.id === S.selected), title: i < 9 ? `Open links in ${e.name} (Alt+${i + 1})` : `Open links in ${e.name}`,
    dataset: { env: e.id }, onclick: () => pick(e) }, h("span", { class: "ellipsis" }, popup ? e.short || e.name : e.name))));

const gear = () => h("button", { class: "btn ghost icon", "aria-label": "Settings", title: "Settings", onclick: () => ext.runtime.openOptionsPage() }, icon("gear"));

function renderTabs() {
  clear(tabs);
  for (const [id, label] of [["go", "Go"], ["page", "This page"]]) {
    tabs.append(h("button", { class: "tab", role: "tab", "aria-selected": String(S.mode === id), dataset: { mode: id }, onclick: () => setMode(id) }, label));
  }
}

async function setMode(mode) {
  S.mode = mode; setUi({ mode });
  goHost.classList.toggle("hidden", mode !== "go"); pageHost.classList.toggle("hidden", mode !== "page");
  renderTabs(); renderBar();
  if (mode === "go") return go.focus();
  if (!pageMounted) {
    pageMounted = true;
    try { pageView = (await import("./page.js")).mount(pageHost, { S, send, refresh: refreshTab, addSite }); } catch { pageHost.append(h("p", { class: "note muted" }, "Page tools are not available in this build.")); }
  }
}

/** Open a route in `env`: the current tab only when it is that env and the address stays on its origin (an external link
 *  never replaces the F&O page), else a new tab; `newTab` forces one. */
async function open(route, env, newTab = false) {
  const r = resolveRoute(route, env, { activeEnvId: S.tab.env?.id, activeCompany: S.tab.company });
  if (!r) return;
  const href = r.primary === "viewer" ? ext.runtime.getURL(r.viewer) : r.url;
  const reuse = !newTab && r.primary === "url" && S.tab.env?.id === env.id && !!envOf(href, [env]);
  const entry = { name: applyOverride(route, env.id).name, target: applyOverride(route, env.id).target };
  const nav = () => send(MSG.NAV_OPEN, { url: href, newTab: !reuse, tabId: reuse ? S.tab.id : null });
  const saveRecent = () => addRecent(env.id, entry).catch(() => {}); // a storage failure must not stop the page from opening
  if (popup) await saveRecent(); // before the navigation: a new active tab destroys the popup at once
  const reply = await nav().catch(() => null);
  if (!reply || reply.error) return go.note(reply?.error || "The page could not be opened.");
  if (popup) return window.close();
  go.note(""); // a reason or error from before is stale now
  await saveRecent(); // the stored Recent redraws the list (see onChanged below)
}

/** "Add this site" (Go and This page). Resolves to the line that says what happened (also kept in S.note for Go). */
async function addSite() {
  const origin = normalizeOrigin(S.tab.url);
  if (!origin) return;
  if (popup) { // the browser's permission prompt would close the box before the environment is saved: Options does it, prefilled
    await ext.tabs.create({ url: ext.runtime.getURL("src/options/options.html") + "#add=" + encodeURIComponent(origin) });
    return window.close();
  }
  let ok = false;
  try { ok = await ext.permissions.request({ origins: [origin + "/*"] }); } catch { /* denied or invalid */ }
  if (!ok) { go.note("Permission was not granted for this site."); return S.note; }
  const g = guessEnv(S.tab.url);
  // The kind decides the PRODUCTION marking, so it is never silent: a known guess is named, an unknown one is asked for in Options.
  S.note = g.kind === "other" ? `Added ${g.name} as an unmarked environment. Is it production? Choose its kind in Options.` : `Added ${g.name}${g.kind === "prod" ? ", marked PRODUCTION" : ""}. Wrong kind? Change it in Options.`;
  await updateDoc((d) => { d.environments.push({ id: uid("e"), ...g, defaultCompany: parseFnoUrl(S.tab.url)?.company ?? null, expectedCompanies: [], lng: null, appConnection: null, order: d.environments.length + 1 }); });
  return S.note;
}

/** False when this environment's cached entity list exists and lacks `name` (a remembered pick that does not apply here). */
async function hasEntity(envId, name) {
  const c = await openCache();
  try { return knownEntity((await c.getEntities(envId))?.list, name); } finally { c.close(); }
}

/** Entity names for panel search: the catalog's entities plus this env's cached entity list (never fetched from F&O here). */
async function searchEntities(envId, text) {
  const t = text.toLowerCase(), out = new Map();
  for (const e of await catalogEntities(text)) out.set(e.name, e);
  try {
    const c = await openCache();
    try { for (const e of (await c.getEntities(envId))?.list ?? []) if (!out.has(e.name) && [e.name, e.publicEntityName].some((n) => n?.toLowerCase().includes(t))) out.set(e.name, e); } finally { c.close(); }
  } catch { /* no cache yet */ }
  return [...out.values()];
}

go = createGo(goHost, S, { open, pick, openOptions: () => ext.runtime.openOptionsPage(), addSite, entities: searchEntities, hasEntity });

async function redraw() { await load(); renderBar(); if (popup) syncFoot(); go.render(); pageView?.update(); }
async function tabChanged() { await refreshTab(); renderBar(); if (!S.envs.length) go.render(); }

await load();
if (popup) { tabs.classList.add("hidden"); pageHost.classList.add("hidden"); renderBar(); await go.render(); go.focus(); }
else { renderTabs(); await go.render(); setMode(S.ui.mode === "page" ? "page" : "go"); }
if (popup) {
  syncFoot();
  // Capture: runs before the search field clears itself. Only an empty field with no menu or rename box open closes the popup.
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !go.input.value && !$(".menu") && !$(".rename")) window.close(); }, true);
}
/** The popup's one line of key hints: only where there is a search box to use it in; on the bar tier. */
function syncFoot() {
  const foot = $("#popup-foot");
  if (!S.envs.length) return foot?.remove();
  if (!foot) app.append(h("footer", { id: "popup-foot", class: "s-bar small muted" }, "Enter opens · Ctrl+Enter in a new tab · Esc closes"));
}
onDocChange(redraw);
// The side panel key was pressed again: close, unless that same press is what opened this panel (it was born after it).
if (!popup) ext.runtime.onMessage.addListener((m) => { if (m?.type === MSG.PANEL_CLOSE && m.windowId === S.windowId && born < m.at) window.close(); });
// Another page (the box, this panel) opened something: the Go list shows the new Recent while the search is empty.
ext.storage.onChanged.addListener((c, area) => { if (area === "local" && c.recent && !go.input.value.trim()) go.render(); });
ext.tabs.onActivated.addListener(tabChanged);
ext.tabs.onUpdated.addListener((id, info) => { if ((info.url || info.status === "complete") && (!pinned || id === pinned)) tabChanged(); });
addEventListener("focus", () => S.mode === "go" && go.focus());
