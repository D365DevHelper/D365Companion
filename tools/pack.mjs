// node tools/pack.mjs [chrome|firefox|test] [outName]  -> dist/<outName or target>/ (src + icons + transformed manifest). No dependencies.
// outName (e.g. "test-a") gives an agent or a second run a folder of its own, so dist/test (loaded in the user's browser) is not rewritten.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = ["chrome", "firefox", "test"];
const TEST_HOSTS = ["http://*.localhost/*", "http://127.0.0.1/*"];

/** Pure: manifest object + target -> manifest for that target (plan 1.2 decision 12, 4.4). */
export function transformManifest(src, target) {
  const m = structuredClone(src);
  if (target === "firefox") {
    delete m.side_panel;
    delete m.minimum_chrome_version;
    m.permissions = m.permissions.filter((p) => p !== "sidePanel");
    delete m.background.service_worker;
    // The built-in sidebar command needs no listener; Firefox takes no description on it.
    if (m.commands?.["open-panel"]) { m.commands._execute_sidebar_action = { suggested_key: m.commands["open-panel"].suggested_key }; delete m.commands["open-panel"]; }
  } else {
    delete m.sidebar_action;
    delete m.browser_specific_settings;
    delete m.background.scripts;
  }
  if (target === "test") {
    // Pre-grants the mock hosts so permissions.request resolves without a prompt under Playwright.
    m.host_permissions = [...new Set([...(m.host_permissions || []), ...TEST_HOSTS])];
    m.name += " (test)";
  }
  return m;
}

export function pack(target, outName = target) {
  if (!TARGETS.includes(target)) throw new Error(`Unknown target "${target}". Use ${TARGETS.join(" | ")}.`);
  if (!/^[a-z0-9-]+$/.test(outName)) throw new Error(`Bad output name "${outName}".`);
  const out = join(root, "dist", outName);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(root, "src"), join(out, "src"), { recursive: true });
  cpSync(join(root, "icons"), join(out, "icons"), { recursive: true });
  const manifest = transformManifest(JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")), target);
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) {
  const arg = process.argv[2] || "chrome";
  const target = arg === "chromium" ? "chrome" : arg;
  try {
    console.log("packed " + pack(target, process.argv[3] || target));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
