import { test } from "node:test";
import assert from "node:assert/strict";
import { commandRows, shortcutsAddress } from "../../src/options/shortcuts.js";

test("commandRows: friendly labels, icon command first, empty shortcut reads not set", () => {
  const rows = commandRows([
    { name: "open-panel", description: "Open the panel", shortcut: "" },
    { name: "_execute_action", description: "", shortcut: "Alt+Shift+D" },
  ]);
  assert.deepEqual(rows.map((r) => [r.label, r.shortcut]), [["Open (same as clicking the icon)", "Alt+Shift+D"], ["Open or close the side panel", "not set"]]);
});
test("commandRows: Firefox names, other commands keep their description, bad input is empty", () => {
  const rows = commandRows([{ name: "_execute_sidebar_action", shortcut: "Ctrl+Y" }, { name: "_execute_browser_action", shortcut: "" }, { name: "x", description: "Do x", shortcut: " " }, { name: "y" }]);
  assert.deepEqual(rows.map((r) => r.label), ["Open (same as clicking the icon)", "Open or close the side panel", "Do x", "y"]);
  assert.equal(rows[3].shortcut, "not set");
  assert.deepEqual(commandRows(undefined), []);
  assert.deepEqual(commandRows([null, {}]), []);
});
test("shortcutsAddress: Edge gets edge://, everything else chrome://", () => {
  assert.equal(shortcutsAddress("Mozilla/5.0 Chrome/120 Safari/537.36 Edg/120.0"), "edge://extensions/shortcuts");
  assert.equal(shortcutsAddress("Mozilla/5.0 Chrome/120 Safari/537.36"), "chrome://extensions/shortcuts");
  assert.equal(shortcutsAddress(), "chrome://extensions/shortcuts");
});
