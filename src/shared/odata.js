// OData v4 query building and paged GET for the F&O /data service (plan section 6). Pure builders + fetch functions.
// Safety: the only HTTP verb in this module is GET (see request()); literals are validated or quoted, never concatenated raw.
export const NS = "Microsoft.Dynamics.DataEntities";
export const PAGE_SIZE = 200;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NUM = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;
const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,7})?)?(Z|[+-]\d{2}:\d{2})$/;
const CTRL = /[\u0000-\u001f\u007f]/;

export const OPS = ["eq", "ne", "gt", "ge", "lt", "le", "contains"];
export const ENUM_OPS = ["eq", "ne"];

export class ODataError extends Error {
  /** kind: signed_out | forbidden | server | network | invalid (bad input, nothing was sent) */
  constructor(kind, message, { status = 0, url = "" } = {}) {
    super(message);
    this.name = "ODataError";
    this.kind = kind;
    this.status = status;
    this.url = url;
  }
}
const bad = (msg) => new ODataError("invalid", msg);

function validDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Name check for fields, collections, enum members. */
export function ident(name, what = "name") {
  if (typeof name !== "string" || !IDENT.test(name)) throw bad(`Invalid ${what}: ${JSON.stringify(String(name)).slice(0, 40)}`);
  return name;
}

/** OData string literal: single quotes doubled, control characters refused. Wildcards are the caller's business. */
export function quote(s) {
  s = String(s);
  if (CTRL.test(s)) throw bad("Control characters are not allowed in a filter value");
  return `'${s.replace(/'/g, "''")}'`;
}

/**
 * literal(value, edmType) -> text to put on the right of an operator.
 * Edm.String quoted; Edm.Int/Decimal/Double/Single checked by regex; Edm.Boolean; Edm.Date (YYYY-MM-DD, real calendar day);
 * Edm.DateTimeOffset (ISO with Z or offset); Edm.Guid; any other type name = an enum: `Microsoft.Dynamics.DataEntities.<Type>'<Member>'`.
 */
export function literal(value, edmType = "Edm.String") {
  const t = String(edmType || "Edm.String");
  const v = typeof value === "string" ? value.trim() : value;
  if (t === "Edm.String") return quote(value);
  if (/^Edm\.(Int16|Int32|Int64|Byte|SByte|Decimal|Double|Single)$/.test(t)) {
    const s = String(v);
    if (!NUM.test(s)) throw bad(`Not a number: ${s.slice(0, 40)}`);
    return s;
  }
  if (t === "Edm.Boolean") {
    const s = String(v).toLowerCase();
    if (s !== "true" && s !== "false") throw bad("Not a boolean");
    return s;
  }
  if (t === "Edm.Date") {
    const m = DATE.exec(String(v));
    if (!m || !validDate(+m[1], +m[2], +m[3])) throw bad(`Not an ISO date (YYYY-MM-DD): ${String(v).slice(0, 40)}`);
    return String(v);
  }
  if (t === "Edm.DateTimeOffset") {
    const m = DATETIME.exec(String(v));
    if (!m || !validDate(+m[1], +m[2], +m[3]) || +m[4] > 23 || +m[5] > 59 || (m[6] && +m[6] > 59)) throw bad(`Not an ISO date-time: ${String(v).slice(0, 40)}`);
    return String(v);
  }
  if (t === "Edm.Guid") {
    if (!GUID.test(String(v))) throw bad("Not a GUID");
    return String(v);
  }
  if (t.startsWith("Edm.")) throw bad(`Filtering on ${t} is not supported`);
  const type = ident(t.split(".").pop(), "enum type");
  return `${NS}.${type}'${ident(String(v), "enum member")}'`;
}

/** A picked day on a date-time field is the whole UTC day: `<= d` includes it, `> d` starts the next day, `=` is a range. */
function dayClause(field, op, day) {
  literal(day, "Edm.Date"); // a real calendar day
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const at = (o, d) => `${field} ${o} ${literal(`${d}T00:00:00Z`, "Edm.DateTimeOffset")}`;
  if (op === "ge" || op === "lt") return at(op, day);
  if (op === "le") return at("lt", next);
  if (op === "gt") return at("ge", next);
  if (op === "eq") return `${at("ge", day)} and ${at("lt", next)}`; // clauses are only ever joined with "and"
  throw bad("A whole day cannot be excluded; use < or >");
}

/** One clause: { field, op, value, type?: edm type name (enum = its type name) } -> text. */
export function clauseText({ field, op = "eq", value, type = "Edm.String" }) {
  ident(field, "field name");
  if (!OPS.includes(op)) throw bad(`Unknown operator ${op}`);
  const isString = !type || type === "Edm.String";
  const isEnum = !String(type).startsWith("Edm.");
  if (isEnum && !ENUM_OPS.includes(op)) throw bad("Enums only support eq and ne");
  if (op === "contains") {
    if (!isString) throw bad("contains needs a string field");
    return `${field} eq ${quote(`*${value}*`)}`;
  }
  if (isString && /\*/.test(String(value)) && !["eq", "ne"].includes(op)) throw bad("Wildcards only work with eq, ne and contains");
  if (type === "Edm.DateTimeOffset" && DATE.test(String(value).trim())) return dayClause(field, op, String(value).trim());
  return `${field} ${op} ${literal(value, type)}`;
}

function orderText(orderby) {
  if (!orderby) return "";
  const parts = (Array.isArray(orderby) ? orderby : String(orderby).split(",")).map((o) => {
    const [field, dir = "asc"] = typeof o === "string" ? o.trim().split(/\s+/) : [o.field, o.dir];
    ident(field, "orderby field");
    if (!/^(asc|desc)$/i.test(dir)) throw bad("Bad sort direction");
    return `${field} ${dir.toLowerCase()}`;
  });
  return parts.join(",");
}

/** Parentheses of a raw $filter must nest (outside quotes): `x) or (1 eq 1` would close our wrapper and drop the company clause. */
function balanced(text) {
  let depth = 0, q = false;
  for (const ch of text) {
    if (ch === "'") q = !q;
    else if (!q && ch === "(") depth++;
    else if (!q && ch === ")" && --depth < 0) return false;
  }
  return depth === 0 && !q;
}

function filterText({ filter = [], rawFilter, company, allCompanies, hasCompany }) {
  const parts = [];
  if (hasCompany && company && !allCompanies) parts.push(`dataAreaId eq ${quote(company)}`);
  for (const c of filter) parts.push(clauseText(c));
  if (rawFilter && String(rawFilter).trim()) {
    if (CTRL.test(rawFilter)) throw bad("Control characters are not allowed in a filter");
    if (!balanced(String(rawFilter))) throw bad("The brackets in this filter do not match.");
    parts.push(filter.length || parts.length ? `(${String(rawFilter).trim()})` : String(rawFilter).trim());
  }
  return parts.join(" and ");
}

const enc = (s) => encodeURIComponent(s);
function qs(pairs) { return pairs.filter(([, v]) => v !== "" && v !== undefined).map(([k, v]) => `${k}=${enc(v)}`).join("&"); }

/**
 * buildQuery({ collection, top, skip, select, filter: Clause[], rawFilter, orderby, company, allCompanies, hasCompany=true, count })
 * -> "/data/<Collection>?$top=..&$skip=..&cross-company=true&$filter=..". Company X: dataAreaId eq 'x' + cross-company=true;
 * allCompanies: cross-company=true alone; hasCompany=false (entity without dataAreaId): neither.
 */
export function buildQuery(o) {
  const collection = ident(o.collection, "collection");
  const hasCompany = o.hasCompany !== false;
  const cross = hasCompany && (o.allCompanies || o.company);
  const select = o.select?.length ? o.select.map((s) => ident(s, "select field")).join(",") : "";
  const q = qs([
    ["$top", o.top === undefined ? String(PAGE_SIZE) : String(intArg(o.top, "top"))],
    ["$skip", o.skip ? String(intArg(o.skip, "skip")) : ""],
    ["$select", select],
    ["$orderby", orderText(o.orderby)],
    ["$filter", filterText({ ...o, hasCompany })],
    ["$count", o.count ? "true" : ""],
  ]);
  return `/data/${collection}?${[q, cross ? "cross-company=true" : ""].filter(Boolean).join("&")}`;
}

/** Same filters, for GET /data/<Collection>/$count. */
export function buildCountQuery(o) {
  const hasCompany = o.hasCompany !== false;
  const cross = hasCompany && (o.allCompanies || o.company);
  const q = qs([["$filter", filterText({ ...o, hasCompany })]]);
  return `/data/${ident(o.collection, "collection")}/$count?${[q, cross ? "cross-company=true" : ""].filter(Boolean).join("&")}`.replace(/\?$/, "");
}

function intArg(n, what) {
  if (!Number.isInteger(Number(n)) || Number(n) < 0) throw bad(`Bad ${what}`);
  return Number(n);
}

/** Resolve a path or a nextLink against the env origin; a link to another origin is refused (cookies go only to the env). */
export function resolveUrl(env, query) {
  const base = String(env.origin).replace(/\/+$/, "");
  const u = new URL(query, base + "/");
  if (u.origin !== new URL(base).origin) throw new ODataError("server", `Refused a link to another host (${u.origin})`, { url: u.href });
  return u.href;
}

/** The single request function. GET only; the session cookie rides along; redirects are not followed (a redirect = signed out). */
export async function request(env, url, { signal, fetchImpl = globalThis.fetch, accept = "application/json" } = {}) {
  let res;
  try {
    res = await fetchImpl(url, { method: "GET", credentials: "include", redirect: "manual", headers: { Accept: accept }, signal });
  } catch (e) {
    if (e?.name === "AbortError") throw e;
    throw new ODataError("network", `Cannot reach ${new URL(url).host}`, { url });
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) throw new ODataError("signed_out", "Not signed in (redirected to login)", { status: res.status, url });
  if (res.status === 401) throw new ODataError("signed_out", "Not signed in", { status: 401, url });
  if (res.status === 403) throw new ODataError("forbidden", "Access denied", { status: 403, url });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { msg = (await res.json())?.error?.message || msg; } catch { /* keep status text */ }
    throw new ODataError("server", String(msg).slice(0, 300), { status: res.status, url });
  }
  return res;
}

const queryTop = (url) => { const t = new URL(url).searchParams.get("$top"); return t === null ? PAGE_SIZE : Number(t); };

/** fetchPage(env, query) -> { rows, more, nextLink, count, url }. `more` = nextLink present or a full page came back. */
export async function fetchPage(env, query, opts = {}) {
  const url = resolveUrl(env, query);
  const res = await request(env, url, opts);
  let body;
  try { body = await res.json(); } catch (e) { if (e?.name === "AbortError" || opts.signal?.aborted) throw e; throw new ODataError("server", "The server returned something that is not JSON", { url }); }
  const rows = Array.isArray(body?.value) ? body.value : [];
  const nextLink = body?.["@odata.nextLink"] || null;
  return { rows, nextLink, more: !!nextLink || rows.length >= queryTop(url), count: body?.["@odata.count"] ?? null, url };
}

/** Async generator over pages, following @odata.nextLink; when the server gave none but the page was full it advances $skip. */
export async function* fetchPages(env, query, opts = {}) {
  let next = query;
  while (next) {
    const page = await fetchPage(env, next, opts);
    yield page;
    if (page.nextLink) next = page.nextLink;
    else if (page.more && page.rows.length) {
      const u = resolveUrl(env, next), skip = Number(/[?&]\$skip=(\d+)/.exec(u)?.[1] || 0) + page.rows.length;
      next = /[?&]\$skip=\d+/.test(u) ? u.replace(/([?&]\$skip=)\d+/, `$1${skip}`) : `${u}${u.includes("?") ? "&" : "?"}$skip=${skip}`;
    } else next = null;
  }
}

/** fetchCount(env, countQuery) -> number (GET /data/<C>/$count). */
export async function fetchCount(env, query, opts = {}) {
  const url = resolveUrl(env, query);
  const res = await request(env, url, { ...opts, accept: "text/plain" });
  const n = Number((await res.text()).replace(/^﻿/, "").trim());
  if (!Number.isFinite(n)) throw new ODataError("server", "The count is not a number", { url });
  return n;
}
