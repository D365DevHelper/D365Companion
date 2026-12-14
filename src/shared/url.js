// F&O URL parsing and building, route resolution (plan 4.2). Pure; unit-tested. Never injects or fetches.
import { applyOverride, isAvailable } from "./routes.js";

export const VIEWER_PATH = "src/viewer/viewer.html";
const MI_RE = /^(action|output|display):(.+)$/i;

const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const enc = encodeURIComponent;

/** Safe to open: https:, or http: on loopback hosts (tests). Relative paths are handled by the caller. */
export function isSafeUrl(href) {
  try {
    const u = new URL(href);
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname.endsWith(".localhost"));
  } catch { return false; }
}

/** -> { origin, mi, miType, form, company, lng, q, tableName, cls, extra: [[key, value], ...] } or null. */
export function parseFnoUrl(href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  const out = { origin: u.origin, mi: null, miType: null, form: null, company: null, lng: null, q: null, tableName: null, cls: null, extra: [] };
  const slot = { cmp: "company", f: "form", lng: "lng", q: "q", tablename: "tableName", cls: "cls" };
  for (const pair of u.search.replace(/^\?/, "").split("&")) {
    if (!pair) continue;
    const i = pair.indexOf("=");
    const key = dec(i < 0 ? pair : pair.slice(0, i));
    const val = i < 0 ? "" : dec(pair.slice(i + 1));
    const k = key.toLowerCase();
    if (k === "mi" && out.mi === null) {
      const m = MI_RE.exec(val);
      if (m) { out.mi = m[2]; out.miType = m[1].toLowerCase() === "display" ? null : m[1].toLowerCase(); } else out.mi = val;
    } else if (slot[k] && out[slot[k]] === null) out[slot[k]] = val;
    else out.extra.push([key, val]);
  }
  return out;
}

/** `<origin>/?cmp=..&mi=[type:]name` then f, tableName, cls, lng, extra, q. Values encoded; empty parts omitted. */
export function buildFnoUrl(env, parts = {}) {
  const p = [];
  const add = (k, v) => { if (v !== null && v !== undefined && v !== "") p.push(`${k}=${enc(v)}`); };
  add("cmp", parts.company);
  if (parts.mi) p.push(`mi=${parts.miType ? parts.miType + ":" : ""}${enc(parts.mi)}`);
  add("f", parts.form);
  add("tableName", parts.tableName);
  add("cls", parts.cls);
  add("lng", parts.lng);
  for (const [k, v] of Array.isArray(parts.extra) ? parts.extra : Object.entries(parts.extra || {})) p.push(`${enc(k)}=${enc(v)}`);
  add("q", parts.q);
  return env.origin.replace(/\/+$/, "") + "/" + (p.length ? "?" + p.join("&") : "");
}

/** find: a key value the viewer filters on once it knows the entity's key. */
export const viewerHref = (envId, kind, name, find) => `${VIEWER_PATH}#env=${enc(envId)}&${kind}=${enc(name)}${find ? "&find=" + enc(find) : ""}`;

/** "#env=e1&table=X" (leading # optional) -> { env, table?, entity? } */
export function parseViewerHash(hash) {
  const out = {};
  for (const pair of String(hash).replace(/^#/, "").split("&")) {
    const i = pair.indexOf("=");
    if (i > 0) out[dec(pair.slice(0, i))] = dec(pair.slice(i + 1));
  }
  return out;
}

/**
 * Resolve a route for one env -> { url, viewer, primary } or null (hidden, outside onlyEnvs, class runner in prod, unsafe url).
 * primary "url" opens `url` in an F&O tab; primary "viewer" opens `viewer` (extension path with hash) via runtime.getURL.
 * ctx = { activeEnvId, activeCompany }: the active tab's company is used only when that tab is this env (decision 5).
 */
export function resolveRoute(route, env, ctx = {}) {
  if (!isAvailable(route, env.id)) return null;
  const r = applyOverride(route, env.id);
  const t = r.target || {};
  const company = r.company || (ctx.activeEnvId === env.id && ctx.activeCompany) || env.defaultCompany || null;
  const base = { company, lng: env.lng || null, extra: Object.entries(r.params || {}), q: r.q };
  switch (t.kind) {
    case "mi": return { url: buildFnoUrl(env, { ...base, mi: t.name, miType: t.miType }), viewer: null, primary: "url" };
    case "form": return { url: buildFnoUrl(env, { ...base, form: t.name }), viewer: null, primary: "url" };
    case "table": return {
      url: buildFnoUrl(env, { ...base, mi: "SysTableBrowser", tableName: t.name, extra: [], q: null }),
      viewer: viewerHref(env.id, "table", t.name, r.find), primary: t.via === "browser" ? "url" : "viewer" }; // via: the F&O table browser
    case "entity": return { url: null, viewer: viewerHref(env.id, "entity", t.name, r.find), primary: "viewer" };
    case "class":
      if (env.kind === "prod") return null; // decision 18
      return { url: buildFnoUrl(env, { ...base, mi: "SysClassRunner", cls: t.name }), viewer: null, primary: "url" };
    case "url": {
      const path = t.path || "";
      const href = /^[a-z][a-z0-9+.-]*:/i.test(path) ? path : env.origin.replace(/\/+$/, "") + (path.startsWith("/") ? "" : "/") + path;
      return isSafeUrl(href) ? { url: href, viewer: null, primary: "url" } : null;
    }
    default: return null;
  }
}

/** "" when the route opens in `env`, else the short reason its row shows (outside onlyEnvs, hidden, class runner in prod). */
export function unavailableReason(route, env, environments) {
  if (resolveRoute(route, env)) return "";
  if (route.overrides?.[env.id]?.hidden) return `Hidden in ${env.short}`;
  if (!isAvailable(route, env.id)) {
    const only = environments.filter((e) => route.onlyEnvs.includes(e.id)).map((e) => e.short);
    return only.length ? `${only.join(", ")} only` : "Its environment was removed";
  }
  if (applyOverride(route, env.id).target?.kind === "class") return `No class runner in ${env.short}`;
  return `Not in ${env.short}`;
}

/** Same page in another env: swaps the origin, keeps mi, cmp, q, extra (and f, tableName, cls); lng only if the target sets one. */
export function sameInEnv(href, toEnv) {
  const p = parseFnoUrl(href);
  return p ? buildFnoUrl(toEnv, { ...p, lng: toEnv.lng || null }) : null;
}

/** True when the URL's `mi` or `f` (any `action:` / `output:` / `display:` prefix, any case, any repeat) names the class runner. */
export function isClassRunnerUrl(href) {
  let u;
  try { u = new URL(href); } catch { return false; }
  return u.search.replace(/^\?/, "").split("&").some((pair) => {
    const i = pair.indexOf("=");
    if (i < 0 || !["mi", "f"].includes(dec(pair.slice(0, i)).toLowerCase())) return false;
    return /^sysclassrunner/i.test(dec(pair.slice(i + 1)).replace(MI_RE, "$2").trim());
  });
}

/** Decision 18, one choke point: a class-runner address in a prod-kind environment is refused (any route, chip or menu). */
export const refusedInProd = (href, environments) => isClassRunnerUrl(href) && envOf(href, environments)?.kind === "prod";

/** Exact origin match, case-insensitive -> env or null. */
export function envOf(href, environments) {
  let origin;
  try { origin = new URL(href).origin.toLowerCase(); } catch { return null; }
  return environments.find((e) => e.origin.replace(/\/+$/, "").toLowerCase() === origin) || null;
}

/** Heuristic for "Add this site" and bookmark import only; never used to inject anything. */
export function looksLikeFno(href) {
  let u;
  try { u = new URL(href); } catch { return false; }
  const keys = u.search.replace(/^\?/, "").split("&").map((s) => dec(s.split("=")[0]).toLowerCase());
  return keys.includes("mi") || keys.includes("f") || u.hostname.toLowerCase().endsWith(".dynamics.com");
}
