// Stored document (plan 4.1): defaults, guess, validate, migrate, import merge; plus the internal message names (4.5).
import { uid, walk, newFolder, flatten } from "./routes.js";

export const DOC_VERSION = 1;
export const KINDS = ["prod", "preprod", "uat", "test", "dev", "other"];
export const TARGET_KINDS = ["mi", "form", "table", "entity", "class", "url"];
export const DEFAULT_SETTINGS = { pageSize: 200, pinnedEnvs: 4, iconClick: "popup" };
export const ICON_CLICKS = ["popup", "panel"];

/** Internal message types; content scripts use the same strings. */
export const MSG = {
  PAGE_STATE: "page:state", INSPECT_SET: "inspect:set", INSPECT_PICKED: "inspect:picked", HIGHLIGHT: "highlight", NAV_OPEN: "nav:open", DIAG_DOM: "diag:dom", PANEL_CLOSE: "panel:close",
};

export const emptyRoot = () => ({ id: "root", type: "folder", name: "", children: [] });
export const emptyDoc = () => ({ companion: DOC_VERSION, environments: [], routes: emptyRoot(), settings: { ...DEFAULT_SETTINGS } });

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isLoopback = (h) => h === "localhost" || h === "127.0.0.1" || h.endsWith(".localhost");

/** "https://<host>" origin accepted; http only for loopback hosts. Returns the normalised origin or null. */
export function normalizeOrigin(input) {
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(input) ? input : "https://" + input);
    if (u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u.hostname))) return u.origin;
  } catch { /* fall through */ }
  return null;
}

/** Guess { name, short, kind, origin } from an address; always editable by the user. */
export function guessEnv(input) {
  const origin = normalizeOrigin(input);
  if (!origin) return null;
  const host = new URL(origin).hostname.toLowerCase();
  const label = host.split(".")[0];
  // Whole host labels / tokens only ("guatemala" is not "uat", "devon" is not "dev"). Unknown stays "other": the caller asks.
  const tokens = host.split(/[.\-_]/);
  const has = (re) => tokens.some((t) => re.test(t));
  let kind = "other";
  if (has(/^(preprod|pre|preproduction)$/) || tokens.some((t, i) => t === "pre" && tokens[i + 1] === "prod")) kind = "preprod";
  else if (has(/^(uat|sandbox|staging)\d*$/)) kind = "uat";
  else if (has(/^(dev|cloudax)\d*$/)) kind = "dev";
  else if (has(/^(test|tst)\d*$/)) kind = "test";
  else if (has(/^(prod|production)\d*$/) || /^[^.]+\.operations\.dynamics\.com$/.test(host)) kind = "prod";
  // A guessed kind names the environment by its short code, like shared settings files do; the long word is the kind label.
  const code = { prod: "PROD", preprod: "PRE", uat: "UAT", test: "TEST", dev: "DEV" }[kind];
  return { name: code || label, short: code || label.slice(0, 5).toUpperCase(), kind, origin };
}

/**
 * Wrong-company warning (T7). Expected companies = the env's own list; when it is empty a PROD env expects its default company
 * (so the warning is on by default where it matters). -> { wrong, expected: [UPPER] }. content/strip.js repeats this rule (no modules there).
 */
export function companyCheck(env, company) {
  const c = String(company || "").toUpperCase();
  let expected = (env?.expectedCompanies || []).map((x) => String(x).toUpperCase());
  if (!expected.length && env?.kind === "prod" && env.defaultCompany) expected = [String(env.defaultCompany).toUpperCase()];
  return { wrong: !!(c && expected.length && !expected.includes(c)), expected };
}

const isRelPath = (p) => typeof p === "string" && p.startsWith("/") && !p.startsWith("//");
function checkTarget(t, path, err) {
  if (!isObj(t) || !TARGET_KINDS.includes(t.kind)) return err(path, "target.kind must be one of " + TARGET_KINDS.join(", "));
  if (t.kind === "url") {
    if (typeof t.path !== "string") return err(path, "url target needs a path");
    if (!isRelPath(t.path) && !/^https:\/\//i.test(t.path)) err(path, "url target must be https: or a relative path");
  } else if (typeof t.name !== "string" || !t.name) err(path, "target.name is required");
}

/** -> { ok, errors: [{ path, message }] }. Unknown keys are kept (never reported); bad nodes are reported by path. */
export function validate(doc) {
  const errors = [];
  const err = (path, message) => errors.push({ path, message });
  if (!isObj(doc)) return { ok: false, errors: [{ path: "", message: "not an object" }] };
  if (!Number.isInteger(doc.companion)) err("companion", "version number missing");
  const ids = new Set();
  const seen = (id, path) => { if (typeof id !== "string" || !id) err(path + ".id", "id required"); else if (ids.has(id)) err(path + ".id", "duplicate id " + id); else ids.add(id); };
  const envIds = new Set(), origins = new Set();
  if (!Array.isArray(doc.environments)) err("environments", "must be an array");
  else doc.environments.forEach((e, i) => {
    const p = `environments[${i}]`;
    if (!isObj(e)) return err(p, "not an object");
    seen(e.id, p); envIds.add(e.id);
    if (typeof e.name !== "string" || !e.name) err(p + ".name", "name required");
    if (!KINDS.includes(e.kind)) err(p + ".kind", "kind must be one of " + KINDS.join(", "));
    if (typeof e.origin !== "string" || normalizeOrigin(e.origin) !== e.origin.replace(/\/+$/, "").toLowerCase()) err(p + ".origin", "origin must be https://host (http only for localhost)");
    else if (origins.has(e.origin.replace(/\/+$/, "").toLowerCase())) err(p + ".origin", "two environments have the same address");
    else origins.add(e.origin.replace(/\/+$/, "").toLowerCase());
  });
  const checkNode = (n, p, isRoot) => {
    if (!isObj(n)) return err(p, "not an object");
    seen(n.id, p);
    if (n.type === "folder") {
      if (!isRoot && (typeof n.name !== "string" || !n.name)) err(p + ".name", "name required");
      if (!Array.isArray(n.children)) return err(p + ".children", "must be an array");
      n.children.forEach((c, i) => checkNode(c, `${p}.children[${i}]`, false));
    } else if (n.type === "route") {
      if (typeof n.name !== "string" || !n.name) err(p + ".name", "name required");
      checkTarget(n.target, p + ".target", err);
      if (n.onlyEnvs != null && !(Array.isArray(n.onlyEnvs) && n.onlyEnvs.every((x) => typeof x === "string"))) err(p + ".onlyEnvs", "must be null or a list of env ids");
      if (n.overrides != null) {
        if (!isObj(n.overrides)) err(p + ".overrides", "must be an object");
        else for (const [k, o] of Object.entries(n.overrides)) {
          if (!isObj(o)) err(`${p}.overrides.${k}`, "not an object");
          else if (o.target !== undefined) checkTarget(o.target, `${p}.overrides.${k}.target`, err);
        }
      }
    } else err(p + ".type", "type must be folder or route");
  };
  if (!isObj(doc.routes) || doc.routes.type !== "folder") err("routes", "root must be a folder"); else checkNode(doc.routes, "routes", true);
  if (doc.settings != null && !isObj(doc.settings)) err("settings", "must be an object");
  else if (doc.settings && doc.settings.iconClick != null && !ICON_CLICKS.includes(doc.settings.iconClick)) err("settings.iconClick", "must be popup or panel");
  return { ok: errors.length === 0, errors };
}

/** Bring any older document to DOC_VERSION and fill defaults. Returns a copy; throws for a newer version. */
export function migrate(input) {
  const doc = isObj(input) ? structuredClone(input) : emptyDoc();
  const v = Number.isInteger(doc.companion) ? doc.companion : 0;
  if (v > DOC_VERSION) throw new Error(`Settings file version ${v} is newer than this extension (${DOC_VERSION}).`);
  // 0 -> 1: documents without a version number; defaults below. Add `if (v < 2)` steps here when the format changes.
  doc.companion = DOC_VERSION;
  if (!Array.isArray(doc.environments)) doc.environments = [];
  doc.environments.forEach((e, i) => {
    if (!isObj(e)) return;
    e.short ??= e.name; e.kind ??= "other"; e.order ??= i + 1; e.defaultCompany ??= null; e.expectedCompanies ??= [];
  });
  if (!isObj(doc.routes)) doc.routes = emptyRoot();
  doc.routes.id ??= "root"; doc.routes.type ??= "folder"; doc.routes.name ??= ""; doc.routes.children ??= [];
  doc.settings = { ...DEFAULT_SETTINGS, ...(isObj(doc.settings) ? doc.settings : {}) };
  if (doc.settings.iconClick == null) doc.settings.iconClick = DEFAULT_SETTINGS.iconClick; // null in a file = absent
  return doc;
}

/** The document as written to a settings file: the icon choice belongs to this browser and is left out. */
export function forExport(doc) {
  const { iconClick, ...settings } = doc.settings || {};
  return { ...doc, settings };
}

/**
 * Import (4.1). mode "replace": the incoming document wins. mode "folder": routes go into a new folder `folderName`;
 * mode "root" (for a document with no links yet): they go to the root under their own headings. In both,
 * environments are merged by origin (an incoming env with a known origin maps onto the existing one), ids that clash
 * are regenerated and env references in onlyEnvs / overrides follow the map. Links identical to one already there are
 * skipped (no folder when none is new). The toolbar icon choice (settings.iconClick) is this browser's own: the result
 * always keeps the one in `current`, whatever the file says. Returns { doc, envMap, addedEnvs, addedRoutes }.
 */
export function mergeImport(current, incoming, mode = "replace", folderName = "Imported") {
  const inc = migrate(incoming);
  if (mode === "replace") {
    inc.settings.iconClick = migrate(current).settings.iconClick;
    return { doc: inc, envMap: {}, addedEnvs: inc.environments.length, addedRoutes: countRoutes(inc.routes) };
  }
  const doc = migrate(current);
  const takenIds = new Set();
  walk(doc.routes, (n) => takenIds.add(n.id));
  doc.environments.forEach((e) => takenIds.add(e.id));
  const fresh = (id, prefix) => { let x = id; while (takenIds.has(x)) x = uid(prefix); takenIds.add(x); return x; };
  const byOrigin = new Map(doc.environments.map((e) => [e.origin.replace(/\/+$/, "").toLowerCase(), e]));
  const envMap = {};
  let addedEnvs = 0;
  for (const e of inc.environments) {
    const known = byOrigin.get(e.origin.replace(/\/+$/, "").toLowerCase());
    if (known) { envMap[e.id] = known.id; continue; }
    const id = fresh(e.id, "e");
    envMap[e.id] = id;
    doc.environments.push({ ...e, id, order: doc.environments.length + 1 });
    addedEnvs++;
  }
  const remap = (id) => envMap[id] ?? id;
  const have = new Set(flatten(doc.routes).map((x) => linkKey(x.route)));
  const folder = newFolder(folderName, inc.routes.children);
  folder.id = fresh(folder.id, "f");
  walk(folder, (n) => {
    if (n !== folder) n.id = fresh(n.id, n.type === "folder" ? "f" : "r");
    if (n.type !== "route") return;
    if (Array.isArray(n.onlyEnvs)) n.onlyEnvs = n.onlyEnvs.map(remap);
    if (isObj(n.overrides)) n.overrides = Object.fromEntries(Object.entries(n.overrides).map(([k, v]) => [remap(k), v]));
  });
  // Drop links already here, and headings left empty by that.
  const fresher = (nodes) => nodes.filter((n) => {
    if (n.type === "route") return !have.has(linkKey(n));
    const had = n.children.length;
    n.children = fresher(n.children);
    return n.children.length > 0 || !had;
  });
  folder.children = fresher(folder.children);
  const addedRoutes = countRoutes(folder);
  if (addedRoutes) {
    if (mode === "root") joinHeadings(doc.routes, folder.children); else doc.routes.children.push(folder);
  }
  return { doc, envMap, addedEnvs, addedRoutes };
}

/** Put incoming nodes into `parent`; a heading with the name of one already there (even empty) is reused, not repeated. */
function joinHeadings(parent, nodes) {
  for (const n of nodes) {
    const same = n.type === "folder" ? parent.children.find((c) => c.type === "folder" && c.name === n.name) : null;
    if (same) joinHeadings(same, n.children); else parent.children.push(n);
  }
}

export const hasLinks = (doc) => countRoutes(doc.routes) > 0;

/** Everything about a link but its id, with a stable key order: equal keys = the same link. */
function linkKey({ name, target, company, params, q, tags, onlyEnvs, overrides }) {
  const stable = (v) => (Array.isArray(v) ? v.map(stable) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
  return JSON.stringify(stable([name, target, company ?? null, params ?? {}, q ?? null, tags ?? [], onlyEnvs?.length ? [...onlyEnvs].sort() : null, overrides ?? {}]));
}

function countRoutes(root) { let n = 0; walk(root, (x) => { if (x.type === "route") n++; }); return n; }
