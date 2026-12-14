import { test } from "node:test";
import assert from "node:assert/strict";
import { buildQuery, buildCountQuery, literal, clauseText, fetchPage, fetchPages, fetchCount, ODataError } from "../../src/shared/odata.js";

const env = { id: "e1", origin: "http://uat.fno.localhost:4300" };
const dec = (q) => decodeURIComponent(q);

test("literal: strings double the quote and cannot break out", () => {
  assert.equal(literal("O'Neil"), "'O''Neil'");
  assert.equal(literal("' or 1 eq 1 or '"), "''' or 1 eq 1 or '''");
  assert.equal(literal("a)b"), "'a)b'");
  assert.throws(() => literal("a\nb"), (e) => e.kind === "invalid");
});

test("literal: numbers, booleans, guids by regex", () => {
  assert.equal(literal("42", "Edm.Int32"), "42");
  assert.equal(literal("-1.5", "Edm.Decimal"), "-1.5");
  for (const v of ["1 or 1 eq 1", "1)", "'1'", "", "0x10", "1,5"]) assert.throws(() => literal(v, "Edm.Int64"), (e) => e.kind === "invalid");
  assert.equal(literal("TRUE", "Edm.Boolean"), "true");
  assert.throws(() => literal("yes", "Edm.Boolean"));
  assert.equal(literal("123e4567-e89b-12d3-a456-426614174000", "Edm.Guid"), "123e4567-e89b-12d3-a456-426614174000");
  assert.throws(() => literal("123e4567", "Edm.Guid"));
});

test("literal: dates must be ISO and real", () => {
  assert.equal(literal("2026-02-28", "Edm.Date"), "2026-02-28");
  for (const v of ["28/02/2026", "2026-2-8", "2026-02-30", "2026-13-01", "2026-02-28' or 1 eq 1", "today", "20260228"]) {
    assert.throws(() => literal(v, "Edm.Date"), (e) => e.kind === "invalid", v);
  }
  assert.equal(literal("2026-02-28T10:30:00Z", "Edm.DateTimeOffset"), "2026-02-28T10:30:00Z");
  assert.equal(literal("2026-02-28T10:30:00.123+01:00", "Edm.DateTimeOffset"), "2026-02-28T10:30:00.123+01:00");
  for (const v of ["2026-02-28 10:30", "2026-02-28T25:00:00Z", "2026-02-28T10:30:00", "Feb 2"]) assert.throws(() => literal(v, "Edm.DateTimeOffset"), v);
});

test("literal: enums are namespaced and members validated", () => {
  assert.equal(literal("Yes", "Microsoft.Dynamics.DataEntities.NoYes"), "Microsoft.Dynamics.DataEntities.NoYes'Yes'");
  assert.equal(literal("Draft", "ReqStatus"), "Microsoft.Dynamics.DataEntities.ReqStatus'Draft'");
  assert.throws(() => literal("Yes' or 1 eq 1", "Microsoft.Dynamics.DataEntities.NoYes"));
  assert.throws(() => literal("Yes", "Microsoft.Dynamics.DataEntities.No Yes"));
});

test("clauses: operators, contains, enum limits, hostile field names", () => {
  assert.equal(clauseText({ field: "Name", op: "contains", value: "chair" }), "Name eq '*chair*'");
  assert.equal(clauseText({ field: "Name", op: "contains", value: "a'*)" }), "Name eq '*a''*)*'");
  assert.equal(clauseText({ field: "Qty", op: "ge", value: "3", type: "Edm.Int32" }), "Qty ge 3");
  assert.equal(clauseText({ field: "S", op: "eq", value: "PO*" }), "S eq 'PO*'");
  assert.throws(() => clauseText({ field: "S", op: "gt", value: "PO*" }), (e) => e.kind === "invalid");
  assert.throws(() => clauseText({ field: "S", op: "gt", value: "x", type: "Microsoft.Dynamics.DataEntities.E" }));
  assert.throws(() => clauseText({ field: "S", op: "contains", value: "x", type: "Edm.Int32" }));
  assert.throws(() => clauseText({ field: "S eq 1 or X", op: "eq", value: "x" }));
  assert.throws(() => clauseText({ field: "S", op: "like", value: "x" }));
});

test("buildQuery: company adds dataAreaId and cross-company=true", () => {
  const q = buildQuery({ collection: "Vendors", company: "usmf" });
  assert.match(q, /^\/data\/Vendors\?/);
  assert.equal(dec(q), "/data/Vendors?$top=200&$filter=dataAreaId eq 'usmf'&cross-company=true");
});

test("buildQuery: all companies sends cross-company alone; no dataAreaId means neither", () => {
  assert.equal(dec(buildQuery({ collection: "V", allCompanies: true, company: "USMF" })), "/data/V?$top=200&cross-company=true");
  assert.equal(dec(buildQuery({ collection: "Setup", company: "USMF", hasCompany: false })), "/data/Setup?$top=200");
  assert.equal(dec(buildQuery({ collection: "Setup", allCompanies: true, hasCompany: false })), "/data/Setup?$top=200");
});

test("buildQuery: top, skip, select, orderby, filters joined with and, rawFilter parenthesised", () => {
  const q = dec(buildQuery({
    collection: "V", top: 50, skip: 100, select: ["A", "B"], orderby: [{ field: "A", dir: "DESC" }, { field: "B" }],
    filter: [{ field: "A", op: "eq", value: "x" }, { field: "N", op: "gt", value: "2", type: "Edm.Int32" }], rawFilter: "B eq 1 or B eq 2", company: "USMF", count: true,
  }));
  assert.equal(q, "/data/V?$top=50&$skip=100&$select=A,B&$orderby=A desc,B asc&$filter=dataAreaId eq 'USMF' and A eq 'x' and N gt 2 and (B eq 1 or B eq 2)&$count=true&cross-company=true");
});

test("buildQuery: hostile values stay inside one encoded parameter", () => {
  const q = buildQuery({ collection: "V", filter: [{ field: "Name", op: "eq", value: "x' and 1 eq 1 &$top=1 #" }] });
  const u = new URL(q, "http://h");
  assert.deepEqual([...u.searchParams.keys()], ["$top", "$filter"]);
  assert.equal(u.searchParams.get("$filter"), "Name eq 'x'' and 1 eq 1 &$top=1 #'");
});

test("buildQuery: bad names and numbers throw, nothing built", () => {
  assert.throws(() => buildQuery({ collection: "V/../x" }));
  assert.throws(() => buildQuery({ collection: "V", select: ["A,B"] }));
  assert.throws(() => buildQuery({ collection: "V", orderby: "A; drop" }));
  assert.throws(() => buildQuery({ collection: "V", orderby: "A sideways" }));
  assert.throws(() => buildQuery({ collection: "V", top: "5; x" }));
  assert.throws(() => buildQuery({ collection: "V", skip: -1 }));
});

test("buildCountQuery", () => {
  assert.equal(dec(buildCountQuery({ collection: "V", company: "USMF" })), "/data/V/$count?$filter=dataAreaId eq 'USMF'&cross-company=true");
  assert.equal(buildCountQuery({ collection: "Setup", hasCompany: false }), "/data/Setup/$count");
});

// ---- fetching ----
function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => { calls.push({ url: String(url), init }); return handler(String(url), init, calls.length); };
  fn.calls = calls;
  return fn;
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("fetchPage: GET only, cookie credentials, no redirect following, no body", async () => {
  const f = fakeFetch(() => json({ value: [{ a: 1 }] }));
  const p = await fetchPage(env, "/data/V?$top=200", { fetchImpl: f });
  assert.equal(p.rows.length, 1);
  const { init, url } = f.calls[0];
  assert.equal(url, "http://uat.fno.localhost:4300/data/V?$top=200");
  assert.equal(init.method, "GET");
  assert.equal(init.credentials, "include");
  assert.equal(init.redirect, "manual");
  assert.equal(init.body, undefined);
});

test("fetchPage: more when a full page came back or nextLink present", async () => {
  const full = Array.from({ length: 3 }, (_, i) => ({ i }));
  assert.equal((await fetchPage(env, "/data/V?$top=3", { fetchImpl: fakeFetch(() => json({ value: full })) })).more, true);
  assert.equal((await fetchPage(env, "/data/V?$top=4", { fetchImpl: fakeFetch(() => json({ value: full })) })).more, false);
  const p = await fetchPage(env, "/data/V?$top=4", { fetchImpl: fakeFetch(() => json({ value: [], "@odata.nextLink": env.origin + "/data/V?$skip=1" })) });
  assert.equal(p.more, true);
  assert.equal((await fetchPage(env, "/data/V", { fetchImpl: fakeFetch(() => json({ value: Array(200).fill({}) })) })).more, true);
});

test("fetchPages follows nextLink and stops; refuses another host", async () => {
  const f = fakeFetch((url, _i, n) => n === 1 ? json({ value: [{ n: 1 }], "@odata.nextLink": `${env.origin}/data/V?$skip=1` }) : json({ value: [{ n: 2 }] }));
  const got = [];
  for await (const p of fetchPages(env, "/data/V?$top=1", { fetchImpl: f })) got.push(...p.rows);
  assert.deepEqual(got, [{ n: 1 }, { n: 2 }]);
  assert.equal(f.calls[1].url, `${env.origin}/data/V?$skip=1`);
  const evil = fakeFetch(() => json({ value: [{}], "@odata.nextLink": "http://evil.example/steal" }));
  await assert.rejects(async () => { for await (const _ of fetchPages(env, "/data/V", { fetchImpl: evil })); }, (e) => e instanceof ODataError && /another host/.test(e.message));
  assert.equal(evil.calls.length, 1);
});

test("fetchPages advances $skip when a full page has no nextLink", async () => {
  const f = fakeFetch((url) => json({ value: new URL(url).searchParams.get("$skip") ? [{ x: 1 }] : [{ x: 0 }, { x: 0 }] }));
  const rows = [];
  for await (const p of fetchPages(env, "/data/V?$top=2", { fetchImpl: f })) rows.push(...p.rows);
  assert.equal(rows.length, 3);
  assert.match(f.calls[1].url, /\$skip=2/);
});

test("typed errors: 401, redirect, 403, 5xx with message, network", async () => {
  const kind = async (handler) => { try { await fetchPage(env, "/data/V", { fetchImpl: fakeFetch(handler) }); } catch (e) { return e; } };
  const e401 = await kind(() => new Response("", { status: 401 }));
  assert.ok(e401 instanceof ODataError); assert.equal(e401.kind, "signed_out"); assert.equal(e401.status, 401);
  assert.equal((await kind(() => ({ ok: false, status: 0, type: "opaqueredirect" }))).kind, "signed_out");
  assert.equal((await kind(() => ({ ok: false, status: 302, type: "basic" }))).kind, "signed_out");
  assert.equal((await kind(() => new Response("", { status: 403 }))).kind, "forbidden");
  const s = await kind(() => json({ error: { message: "Could not find a property named 'Q'" } }, 400));
  assert.equal(s.kind, "server"); assert.match(s.message, /property named 'Q'/);
  assert.equal((await kind(() => new Response("<html>", { status: 502 }))).kind, "server");
  assert.equal((await kind(() => { throw new TypeError("Failed to fetch"); })).kind, "network");
  assert.equal((await kind(() => new Response("not json", { status: 200 }))).kind, "server");
});

test("fetchCount reads /$count as a number and is a GET", async () => {
  const f = fakeFetch(() => new Response("\uFEFF1234", { status: 200 }));
  assert.equal(await fetchCount(env, "/data/V/$count", { fetchImpl: f }), 1234);
  assert.equal(f.calls[0].init.method, "GET");
  await assert.rejects(() => fetchCount(env, "/data/V/$count", { fetchImpl: fakeFetch(() => new Response("abc")) }));
});

test("the module contains no write verb", async () => {
  const { readFileSync } = await import("node:fs");
  for (const f of ["odata", "meta", "metacache"]) {
    const src = readFileSync(new URL(`../../src/shared/${f}.js`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /method:\s*["'](POST|PUT|PATCH|DELETE)/i, f);
  }
});

test("raw $filter must keep its brackets balanced: one that closes our wrapper would drop the company clause", () => {
  assert.throws(() => buildQuery({ collection: "Vendors", company: "USMF", rawFilter: "x) or (1 eq 1" }), /brackets/);
  assert.throws(() => buildQuery({ collection: "Vendors", rawFilter: "((" }), /brackets/);
  assert.throws(() => buildQuery({ collection: "Vendors", rawFilter: "Name eq 'a" }), /brackets/);
  const ok = buildQuery({ collection: "Vendors", company: "USMF", rawFilter: "(A eq 1) or Name eq 'x)('" });
  assert.match(decodeURIComponent(ok), /dataAreaId eq 'USMF' and \(\(A eq 1\) or Name eq 'x\)\('\)/);
});
