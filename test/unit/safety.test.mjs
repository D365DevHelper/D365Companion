// Integration checks of the safety rules (README "Safety"): F&O is read with GET only, no tokens or cookies are kept, abort is not "not JSON",
// and the packed manifests only carry keys their browser knows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { request, fetchPage } from "../../src/shared/odata.js";
import { transformManifest } from "../../tools/pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const files = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
const src = files(join(root, "src")).filter((f) => f.endsWith(".js")).map((f) => ({ name: relative(root, f).replaceAll("\\", "/"), text: readFileSync(f, "utf8") }));
const withText = (re) => src.filter((f) => re.test(f.text)).map((f) => f.name);
const env = { origin: "https://dev.example.com" };

test("F&O: the only request function sends GET; no other verb appears outside the bridge client", () => {
  const verbs = src.flatMap((f) => [...f.text.matchAll(/method:\s*["'`](\w+)["'`]/g)].map((m) => [f.name, m[1]]));
  for (const [name, verb] of verbs) assert.ok(verb === "GET" || name === "src/shared/bridge.js", `${name} uses ${verb}`);
  assert.deepEqual(withText(/["'](POST|PUT|PATCH|DELETE)["']/), ["src/shared/bridge.js"]); // local D365 Suite app app only
  assert.deepEqual(withText(/\bfetch\(|fetchImpl\(/).sort(), ["src/bg/background.js", "src/shared/bridge.js", "src/shared/catalog.js", "src/shared/odata.js"]);
  assert.deepEqual(withText(/XMLHttpRequest|sendBeacon|WebSocket|EventSource/), ["src/content/diag-capture.js"]); // "Diagnose this page" only observes the page's own XHR (plan 3.6)
});

test("diag-capture: the only requests it makes are the three fixed GET probes; it never sends a body, a header other than Accept, or reads cookies", () => {
  const s = src.find((f) => f.name === "src/content/diag-capture.js").text;
  assert.deepEqual([...s.matchAll(/probe\(f, "([^"]+)"\)/g)].map((m) => m[1]), ["/data/Companies?$top=1&$select=DataArea", "/api/services", "/api/services/"]);
  assert.equal([...s.matchAll(/f\(path, \{/g)].length, 1);
  assert.match(s, /method: "GET", credentials: "same-origin"/);
  const code = s.replace(/\/\/.*$/gm, "");
  assert.ok(!/body\s*:|Authorization|cookie|localStorage|sendBeacon|innerHTML|eval\(/i.test(code));
  assert.deepEqual(withText(/diag-capture/).filter((n) => n.startsWith("src/content")), []); // not a registered content script: injected on demand only
});

test("F&O request: GET, cookie jar only, no Authorization header, other hosts refused", async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = init; return new Response(JSON.stringify({ value: [] }), { status: 200 }); };
  await request(env, "https://dev.example.com/data/X", { fetchImpl });
  assert.equal(seen.method, "GET");
  assert.equal(seen.credentials, "include");
  assert.ok(!seen.body && !Object.keys(seen.headers).some((k) => /authorization|cookie/i.test(k)));
  await assert.rejects(fetchPage(env, "https://evil.example.org/data/X"), /another host/);
});

test("an abort while the body is read stays an AbortError (not 'not JSON')", async () => {
  const ctl = new AbortController();
  const res = { ok: true, status: 200, type: "basic", json: async () => { ctl.abort(); throw Object.assign(new Error("aborted"), { name: "AbortError" }); } };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => res;
  try { await assert.rejects(fetchPage(env, "/data/X", { signal: ctl.signal }), (e) => e.name === "AbortError"); } finally { globalThis.fetch = origFetch; }
});

test("nothing stores tokens or cookies: no cookie/web storage APIs; only doc, recent, ui in storage.local; the pairing code is in extension-origin IndexedDB, out of content-script reach", () => {
  assert.deepEqual(withText(/document\.cookie|chrome\.cookies|browser\.cookies|ext\.cookies|localStorage|sessionStorage/), []);
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  const perms = [...manifest.permissions, ...(manifest.optional_permissions || [])];
  for (const p of ["cookies", "webRequest", "webRequestBlocking", "identity", "history", "tabs", "downloads"]) assert.ok(!perms.includes(p), p);
  assert.deepEqual(withText(/storage\.local\.set\(/), []);       // all writes go through shared/store.js
  const keys = new Set([...src.find((f) => f.name === "src/shared/store.js").text.matchAll(/\bset\("(\w+)"/g)].map((m) => m[1]));
  assert.deepEqual([...keys].sort(), ["doc", "recent", "ui"]);
  assert.deepEqual(withText(/storage\.(local|sync)[^;]*"pairing"/).filter((f) => f !== "src/shared/store.js"), []);
  assert.deepEqual(withText(/Authorization/), ["src/shared/bridge.js"]);
  assert.ok(/credentials:\s*"omit"/.test(src.find((f) => f.name === "src/shared/bridge.js").text));
});

const KEYS = {
  common: ["manifest_version", "name", "version", "icons", "permissions", "optional_permissions", "optional_host_permissions", "background", "action", "options_ui", "commands", "content_security_policy", "host_permissions"],
  chrome: ["minimum_chrome_version", "side_panel"],
  firefox: ["sidebar_action", "browser_specific_settings"],
};
test("packed manifests: each browser gets only its own keys and no panel API of the other", () => {
  const m = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  for (const target of ["chrome", "firefox", "test"]) {
    const out = JSON.parse(JSON.stringify(transformManifest(m, target)));
    const ff = target === "firefox", allowed = new Set([...KEYS.common, ...(ff ? KEYS.firefox : KEYS.chrome)]);
    assert.deepEqual(Object.keys(out).filter((k) => !allowed.has(k)), [], target);
    assert.equal(out.permissions.includes("sidePanel"), !ff, target);
    assert.equal(Object.hasOwn(out.background, "service_worker"), !ff, target);
    assert.equal(Object.hasOwn(out.background, "scripts"), ff, target);
    assert.ok(ff ? out.sidebar_action.default_panel && !out.side_panel : out.side_panel.default_path && !out.sidebar_action, target);
    assert.deepEqual(out.permissions.filter((x) => x !== "sidePanel"), ["storage", "scripting", "activeTab"], target);
    assert.ok(!ff || out.permissions.length === 3, target);
    assert.ok(!out.commands["open-panel"] === ff && !out.commands._execute_sidebar_action === !ff, target);
    assert.equal(out.action.default_popup, "src/panel/panel.html?view=popup", target);
  }
  assert.deepEqual(m.permissions, ["storage", "sidePanel", "scripting", "activeTab"]);
  assert.equal(m.commands["open-panel"].suggested_key.default, "Alt+Shift+S");
  assert.deepEqual(transformManifest(m, "firefox").commands._execute_sidebar_action, { suggested_key: { default: "Alt+Shift+S" } });
});
