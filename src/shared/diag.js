// "Diagnose this page" report (plan 3.6). Pure: no DOM, no ext APIs. The capture itself is src/content/diag-capture.js (MAIN world).
export const SCHEMA = 1;
export const DEFAULT_SECONDS = 20;
export const CAPTURE_FILE = "src/content/diag-capture.js";

/** { family, major } only: no minor version, no platform, no full user-agent string. */
export function uaOf(ua = "") {
  const pick = [["Edge", /Edg(?:e|A|iOS)?\/(\d+)/], ["Firefox", /Firefox\/(\d+)/], ["Chrome", /Chrome\/(\d+)/], ["Safari", /Version\/(\d+).*Safari/]];
  for (const [family, re] of pick) { const m = re.exec(ua); if (m) return { family, major: Number(m[1]) }; }
  return { family: "other", major: 0 };
}

export const slug = (s) => String(s || "env").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "env";
export const reportName = (envName, date) => `d365-companion-diagnosis-${slug(envName)}-${date}.json`;

/** Relative URL pair to test by hand (no host): the same table browser page with and without `q`. */
export function manualTests(dom) {
  const t = dom?.params?.tableName || "<TableName>", cmp = dom?.params?.hasCmp ? "<same as this page>" : "USMF";
  const base = `/?cmp=${cmp}&mi=SysTableBrowser&TableName=${t}`;
  return { without_q: base, with_q: `${base}&q=<q copied from the address of a filtered F&O list page>`,
    question: "Does the table browser show the same rows and filter with q= as without it? Does it honour a q for this table at all?" };
}

/** Largest number of keys of any object found as an array element in a response structure (0 = none). */
export function maxRowKeys(shape, depth = 0) {
  if (!shape || typeof shape !== "object" || depth > 12) return 0;
  if ("[len]" in shape) {
    const of = shape["[of]"];
    const own = of && typeof of === "object" && !("[len]" in of) ? Object.keys(of).filter((k) => !k.startsWith("[")).length : 0;
    return Math.max(own, maxRowKeys(of, depth + 1));
  }
  return Math.max(0, ...Object.values(shape).map((v) => maxRowKeys(v, depth + 1)));
}

const okStatus = (s) => s >= 200 && s < 300;
const authLike = (s) => s === 401 || s === 403;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Exactly five plain-text lines, computed by simple rules (plan 3.6). `tableFields` = fields of the table in the cached catalog, or null. */
export function summarize({ dom, requests = [], probes = {}, tableFields = null }) {
  const lines = [];
  const g = [...(dom?.grids || [])].sort((a, b) => b.columns - a.columns)[0];
  const shown = g ? g.columns - g.hidden : 0;
  const t = dom?.params?.tableName;
  if (!dom) lines.push("The page could not be probed (page tools not running on this tab), so no columns or controls are known.");
  else if (!g) lines.push("No grid was found on this page: it may still be loading, or its grid uses controls this probe does not know.");
  else {
    lines.push(`Grid ${g.control}: ${plural(shown, "column")} shown, ${g.hidden} hidden, ${plural(g.rows, "row")} rendered.` +
      (tableFields != null ? ` Table ${t || ""} has ${plural(tableFields, "field")} in the catalog, the grid shows ${shown} of them.` : " Field count of the table is not known (import the catalog to compare)."));
  }
  const json = requests.filter((r) => r.json && typeof r.json === "object" && okStatus(r.status));
  const keys = Math.max(0, ...json.map((r) => maxRowKeys(r.json)));
  const methods = Object.entries(requests.reduce((m, r) => ((m[r.method] = (m[r.method] || 0) + 1), m), {})).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
  if (!json.length) lines.push(`${plural(requests.length, "request")} captured (${methods}), none with a JSON body of rows. Run again and scroll the grid or change a filter once while it records.`);
  else if (!keys) lines.push(`${plural(requests.length, "request")} captured (${methods}), ${json.length} with JSON, but no array of row objects among them.`);
  else lines.push(`${plural(requests.length, "request")} captured (${methods}). The widest row in a data response has ${plural(keys, "field")}` + (!shown ? "." :
    keys >= shown ? `, covering all ${shown} shown columns${keys > shown ? ` (${keys - shown} more than shown)` : ""}.` : `, fewer than the ${shown} shown columns: the columns do not arrive in one data call.`));
  const o = probes.odata;
  lines.push(!o ? "The OData probe did not run." : okStatus(o.status) ? `OData with the session cookie alone works from this page (HTTP ${o.status}).` :
    authLike(o.status) ? `OData refused the session cookie alone (HTTP ${o.status}): it needs a bearer token or a privilege.` :
    o.status === 0 ? `OData probe got no usable answer (${o.type}); it was probably redirected to sign-in.` : `OData probe answered HTTP ${o.status}.`);
  const s = [probes.services, probes.servicesSlash];
  lines.push(s.some((x) => x && okStatus(x.status)) ? `/api/services accepts the session cookie (HTTP ${s.map((x) => x?.status).join(" / ")}).` :
    s.every((x) => x && authLike(x.status)) ? `/api/services needs a bearer token: the session cookie alone is refused (HTTP ${s.map((x) => x.status).join(" / ")}).` :
    `/api/services is inconclusive (HTTP ${s.map((x) => x?.status ?? "none").join(" / ")}).`);
  const per = dom?.personalise || [], fl = dom?.filters || [];
  lines.push(`${per.length ? `Column or personalise controls: ${per.slice(0, 5).map((c) => c.control).join(", ")}` : "No column or personalise control is visible"}; ${plural(fl.length, "filter control")}. Whether ?q= is honoured must be tested by hand (two URLs in manualTests).`);
  return lines;
}

/** Remove anything that looks like a GUID or e-mail, and the host, from the final JSON text (a last safety net). */
export function scrub(text, hosts = []) {
  let out = String(text).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<guid>").replace(/[^\s"@\\]+@[^\s"@\\]+\.[^\s"@\\]+/g, "<email>");
  for (const h of hosts.filter((x) => x && x.length > 2)) out = out.split(h).join("<host>");
  return out;
}

export function buildReport({ ext = "", ua = "", env, date, dom, cap, tableFields = null, seconds = DEFAULT_SECONDS }) {
  const requests = cap?.requests ?? [], probes = cap?.probes ?? {};
  return { schema: SCHEMA, extensionVersion: ext, browser: uaOf(ua), env: { name: env?.name || "", kind: env?.kind || "" }, date, recordedSeconds: seconds,
    dom: dom ?? null, requests, probes, truncated: !!cap?.truncated, manualTests: manualTests(dom),
    whatThisTellsUs: summarize({ dom, requests, probes, tableFields }) };
}
