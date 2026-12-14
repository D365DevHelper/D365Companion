// Background (service worker / event page). WP1: toolbar action -> side panel, `nav:open`, content-script registration per env,
// `page:state` relay (kept in storage.session per tab so the panel can read it when it opens). Listeners are registered synchronously.
import { ext, openUrl } from "../shared/api.js";
import { MSG } from "../shared/model.js";
import { isSafeUrl, refusedInProd } from "../shared/url.js";
import { loadDoc, onDocChange } from "../shared/store.js";

export const PAGE_KEY = "pageState:";
export const CONTENT_FILES = ["src/content/dom-fno.js", "src/content/strip.js", "src/content/inspect.js", "src/content/highlight.js"];

export const POPUP_PATH = "src/panel/panel.html?view=popup";

/** The toolbar icon opens the search box (default) or the side panel (settings.iconClick = "panel"). Not persisted across browser
 *  restarts, so it runs at every worker start and on every document change. Firefox with no popup set: onClicked toggles the sidebar. */
export function applyIconClick(doc) {
  const popup = doc?.settings?.iconClick !== "panel";
  try { Promise.resolve(ext.action?.setPopup?.({ popup: popup ? POPUP_PATH : "" })).catch(() => {}); } catch { /* no action API */ }
  try { Promise.resolve(ext.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: !popup })).catch(() => {}); } catch { /* Firefox */ }
}
loadDoc().then(applyIconClick).catch(() => {});
ext.action?.onClicked.addListener(() => { ext.sidebarAction?.toggle?.(); });
// Chrome's "open-panel" command (Firefox maps it to _execute_sidebar_action). The tab argument gives the window; open() needs the gesture, so no await first.
// It toggles: opening an open panel does nothing, and a panel that was already there when the key was pressed then closes itself (panel.js).
ext.commands?.onCommand.addListener((command, tab) => {
  if (command !== "open-panel" || !ext.sidePanel?.open) return;
  const windowId = tab?.windowId, at = Date.now();
  const closeOld = () => ext.runtime.sendMessage({ type: MSG.PANEL_CLOSE, windowId, at }).catch(() => {}); // rejects when no page listens
  try { Promise.resolve(ext.sidePanel.open({ windowId })).then(closeOld, closeOld); } catch { /* no window */ }
});

async function exists(path) {
  try { return (await fetch(ext.runtime.getURL(path), { method: "GET" })).ok; } catch { return false; }
}

/** Register content scripts for exactly the envs whose origin permission is granted (plan 4.4). Missing files (WP5) = skip. */
export async function syncContentScripts(doc) {
  if (!ext.scripting?.registerContentScripts) return;
  const files = [];
  for (const f of CONTENT_FILES) if (await exists(f)) files.push(f);
  const want = new Map();
  if (files.length === CONTENT_FILES.length) {
    for (const e of doc.environments) {
      const matches = [e.origin.replace(/\/+$/, "") + "/*"];
      if (await ext.permissions.contains({ origins: matches }).catch(() => false)) want.set(e.id, matches);
    }
  }
  const have = await ext.scripting.getRegisteredContentScripts();
  const stale = have.filter((s) => !want.has(s.id) || s.matches.join() !== want.get(s.id).join()).map((s) => s.id);
  if (stale.length) await ext.scripting.unregisterContentScripts({ ids: stale });
  const keep = new Set(have.map((s) => s.id).filter((id) => !stale.includes(id)));
  const add = [...want].filter(([id]) => !keep.has(id)).map(([id, matches]) => ({
    id, matches, js: files, runAt: "document_idle", persistAcrossSessions: true,
  }));
  if (add.length) await ext.scripting.registerContentScripts(add);
  for (const s of add) await injectOpenTabs(s.matches, files);
}

/** Registration only reaches pages loaded later: also run the scripts in tabs already open (skip where they already are). */
async function injectOpenTabs(matches, files) {
  const tabs = await ext.tabs.query({ url: matches }).catch(() => []);
  for (const { id: tabId } of tabs) {
    try {
      const [probe] = await ext.scripting.executeScript({ target: { tabId }, func: () => !!globalThis.__d365c?.overlay });
      if (!probe?.result) await ext.scripting.executeScript({ target: { tabId }, files });
    } catch { /* discarded tab, error page: it gets the scripts on its next load */ }
  }
}

// One run at a time, and runs requested while one is in flight collapse into a single follow-up (rapid doc changes
// would otherwise both see "not registered" and register the same id twice).
let running = null, again = false;
export function sync() {
  if (running) { again = true; return running; }
  running = (async () => {
    do { again = false; await loadDoc().then((d) => { applyIconClick(d); return syncContentScripts(d); }).catch(() => {}); } while (again);
  })().finally(() => { running = null; });
  return running;
}
ext.runtime.onInstalled.addListener(sync);
ext.runtime.onStartup?.addListener(sync);
onDocChange(sync);
ext.permissions?.onAdded?.addListener(sync);
ext.permissions?.onRemoved?.addListener(sync);

/** Open `url` (nav:open). Extension pages and F&O urls only; `tabId` = the tab the panel saw as active. */
export async function navOpen({ url, newTab, tabId }) {
  const ours = url.startsWith(ext.runtime.getURL(""));
  if (!ours && !isSafeUrl(url)) throw new Error("Refused: unsafe url");
  if (!ours && refusedInProd(url, (await loadDoc()).environments)) throw new Error("Refused: the class runner is not opened in production.");
  if (newTab || tabId == null) return openUrl(url, !!newTab || tabId == null);
  return ext.tabs.update(tabId, { url });
}

ext.runtime.onMessage.addListener((msg, sender, reply) => {
  const fromPage = sender.tab && !String(sender.url || "").startsWith(ext.runtime.getURL("")); // content scripts never navigate
  if (msg?.type === MSG.NAV_OPEN && typeof msg.url === "string" && !fromPage) {
    navOpen(msg).then(() => reply({ ok: true }), (e) => reply({ error: String(e.message || e) }));
    return true;
  }
  if (msg?.type === MSG.PAGE_STATE && sender.tab) {
    const { type, ...state } = msg;
    ext.storage.session?.set({ [PAGE_KEY + sender.tab.id]: { ...state, at: Date.now() } }); // one key per tab: no read-modify-write race
  }
  return false;
});

ext.tabs.onRemoved.addListener((tabId) => { ext.storage.session?.remove(PAGE_KEY + tabId); });
