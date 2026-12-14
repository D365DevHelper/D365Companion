// Options: "Toolbar icon and shortcuts". Pure parts first (tested), then a small DOM part.
import { ext, isFirefox } from "../shared/api.js";
import { h, clear } from "../ui/dom.js";

const ICON_CMDS = ["_execute_action", "_execute_browser_action"];
const PANEL_CMDS = ["open-panel", "_execute_sidebar_action"];
const FIREFOX_TEXT = "In Firefox: open about:addons, click the gear, then Manage Extension Shortcuts.";

/** commands.getAll() -> [{ name, label, shortcut }]: the icon command first, the side panel second, any others after. */
export function commandRows(commands) {
  const rank = (n) => (ICON_CMDS.includes(n) ? 0 : PANEL_CMDS.includes(n) ? 1 : 2);
  const label = (c) => (ICON_CMDS.includes(c.name) ? "Open (same as clicking the icon)" : PANEL_CMDS.includes(c.name) ? "Open or close the side panel" : c.description || c.name);
  return (Array.isArray(commands) ? commands : []).filter((c) => c && c.name)
    .map((c) => ({ name: c.name, label: label(c), shortcut: String(c.shortcut || "").trim() || "not set" }))
    .sort((a, b) => rank(a.name) - rank(b.name));
}

/** The browser's own shortcut page. */
export const shortcutsAddress = (userAgent = "") => (/Edg\//.test(userAgent) ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts");

/**
 * mountShortcuts(host, { save }) -> { setIconClick(value) }: setIconClick shows the stored choice (call it after every document
 * refresh); save(value) is called when the user picks the other radio button.
 */
export function mountShortcuts(host, { save }) {
  const radios = {};
  let shown = "popup"; // the stored choice, as last shown
  const pick = async (value) => {
    clear(msg);
    try { await save(value); shown = value; } catch { (radios[shown] || radios.popup).checked = true; msg.textContent = "Could not save. Try again."; }
  };
  const radio = (value, text) => {
    const input = h("input", { type: "radio", name: "icon-click", value, id: "icon-" + value, onchange: () => input.checked && pick(value) });
    radios[value] = input;
    return h("label", { class: "choice" }, input, text);
  };
  const list = h("div", { id: "shortcut-list", class: "shortcut-list" });
  const msg = h("p", { class: "small muted shortcut-msg", id: "shortcut-msg", role: "status" });
  let alive = 0;

  async function refreshBindings() {
    const seq = ++alive;
    let cmds = [];
    try { cmds = await ext.commands.getAll(); } catch { /* shown as empty */ }
    if (seq !== alive) return;
    const rows = commandRows(cmds);
    clear(list, rows.length ? rows.map((r) => h("div", { class: "shortcut-row", dataset: { cmd: r.name } },
      h("span", { class: "shortcut-label" }, r.label),
      h("span", { class: r.shortcut === "not set" ? "shortcut-keys muted" : "shortcut-keys" }, r.shortcut))) : h("p", { class: "small muted" }, "The browser did not list any shortcuts."));
  }

  async function change() {
    clear(msg);
    if (isFirefox) {
      if (typeof ext.commands.openShortcutSettings === "function") { try { await ext.commands.openShortcutSettings(); } catch { msg.textContent = FIREFOX_TEXT; } } else msg.textContent = FIREFOX_TEXT;
    } else {
      const address = shortcutsAddress(navigator.userAgent);
      try { await ext.tabs.create({ url: address }); } catch {
        clear(msg, "Could not open it. Open this address yourself: ", h("code", { class: "selectable" }, address));
      }
    }
    refreshBindings();
  }

  clear(host, h("h2", {}, "Toolbar icon and shortcuts"),
    h("fieldset", { class: "icon-click" }, h("legend", {}, "Clicking the icon opens"), h("div", { class: "row choices" }, radio("popup", "Search box"), radio("panel", "Side panel")),
      h("p", { class: "small muted" }, "The search box is a small window under the icon for quick searches. The side panel stays open beside the page.")),
    list,
    h("div", { class: "row shortcut-actions" }, h("button", { class: "btn", id: "shortcut-change", onclick: change }, "Change shortcuts"),
      h("span", { class: "small muted" }, "Browsers only let you change shortcuts on their own page.")),
    msg);
  window.addEventListener("focus", refreshBindings);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshBindings(); });
  refreshBindings();
  return { setIconClick(value) { shown = radios[value] ? value : "popup"; radios[shown].checked = true; } };
}
