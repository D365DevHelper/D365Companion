// "Diagnose this page" (plan 3.6): the redactor of the MAIN-world capture script (hostile inputs) and the summary rules.
import test from "node:test";
import assert from "node:assert/strict";
import { summarize, maxRowKeys, uaOf, reportName, scrub, buildReport, manualTests } from "../../src/shared/diag.js";

await import("../../src/content/diag-capture.js"); // classic script: installs globalThis.__d365cDiag, patches nothing until start()
const R = globalThis.__d365cDiag.redact;
const text = (v) => JSON.stringify(v);

test("capture script patches nothing until started, and is not started on import", () => {
  assert.equal(globalThis.__d365cDiag.started, false);
  assert.equal(globalThis.__d365cDiag.count(), 0);
});

test("shape: types and length buckets only, never a value", () => {
  const v = { Name: "Zebra Quokka", Amount: 98765.4321, Ok: true, N: null, Lines: [{ Item: "SENT-1", Qty: 31337 }, { Other: 1 }], Empty: [], Note: "x".repeat(300) };
  const s = R.shape(v);
  assert.equal(s.Name, "string:9-32");
  assert.equal(s.Amount, "number");
  assert.equal(s.Ok, "boolean");
  assert.equal(s.N, "null");
  assert.deepEqual(JSON.parse(text(s.Lines)), { "[len]": 2, "[of]": { Item: "string:1-8", Qty: "number" } }); // first element only
  assert.deepEqual(JSON.parse(text(s.Empty)), { "[len]": 0, "[of]": null });
  assert.equal(s.Note, "string:129-1024");
  for (const bad of ["Zebra", "98765", "31337", "SENT-1"]) assert.ok(!text(s).includes(bad), bad);
});

test("shape: hostile keys are replaced (guid, e-mail, long, spaces, newline, digits, token, proto), duplicates merge", () => {
  const evil = {
    "b3f1c2d4-1111-4222-8333-944455556666": 1, "jane.doe@corp.example": "SECRET1", ["k".repeat(80)]: 1, "has space": 1, "line\nbreak": 1, "1234567890": 1,
    "eyJhbGciOiJIUzI1NiJ9": 1, "a@b": 1, "Token9f8e7d6c5b4a39281716abcdef": 1, "ok_Key": 1, "@odata.nextLink": "SECRET2", "$count": 3,
  };
  Object.defineProperty(evil, "__proto__", { value: "SECRET3", enumerable: true });
  const out = JSON.parse(text(R.shape(evil)));
  assert.deepEqual(Object.keys(out).sort(), ["$count", "<name>", "@odata.nextLink", "__proto__", "ok_Key"].sort());
  assert.ok(!text(out).match(/SECRET|corp|b3f1|eyJ|Token9f/));
  assert.equal(R.safeName("__proto__"), "__proto__"); // an identifier is fine as text; the shape object has no prototype to pollute
  assert.equal(Object.getPrototypeOf(R.shape({ a: 1 })), null);
});

test("shape: depth, key count and wide arrays are bounded", () => {
  let deep = "SECRET"; for (let i = 0; i < 60; i++) deep = { n: deep };
  assert.ok(!text(R.shape(deep)).includes("SECRET"));
  const wide = Object.fromEntries(Array.from({ length: 500 }, (_, i) => ["f" + i, "v"]));
  const s = R.shape(wide);
  assert.equal(Object.keys(s).length, 81);
  assert.equal(s["[more]"], 420);
  assert.equal(R.shape(Array.from({ length: 100000 }, () => ({ a: "SECRET" })))["[len]"], 100000);
});

test("safePath: names only, key predicates, ids, tokens and e-mails never survive", () => {
  const base = "https://uat.example.com/x";
  assert.equal(R.safePath("/data/Customers?$top=5&$filter=Name eq 'Bob'&cross-company=true", base), "/data/Customers?$top=<v>&$filter=<v>&cross-company=<v>");
  assert.equal(R.safePath("/data/Customers(dataAreaId='usmf',CustomerAccount='US-001')/Lines", base), "/data/Customers(<k>)/Lines");
  assert.equal(R.safePath("/api/users/jane.doe@corp.example/profile", base), "/api/users/<s>/profile");
  assert.equal(R.safePath("/a/b3f1c2d4-1111-4222-8333-944455556666/c", base), "/a/<s>/c");
  assert.equal(R.safePath("/a/" + "z".repeat(60), base), "/a/<s>");
  assert.equal(R.safePath("/a/eyJhbGciOiJIUzI1NiJ9.payload.sig", base), "/a/<s>");
  assert.equal(R.safePath("/a/%2e%2e%2fsecret%00", base), "/a/<s>");
  assert.equal(R.safePath("/a/12345678", base), "/a/<s>");
  assert.equal(R.safePath("/a?token=abc&jane@corp.example=1&" + "q".repeat(70) + "=2#frag", base), "/a?token=<v>&<name>=<v>&<name>=<v>");
  assert.equal(R.safePath("http://[::bad", base), "<unparsable>");
  const out = R.safePath("https://user:pw@evil.example.com:99/p?x=1", base);
  assert.ok(!/pw|evil|user|99/.test(out), out);
});

test("ctype keeps type/subtype only", () => {
  assert.equal(R.ctype("application/json;odata.metadata=minimal; charset=utf-8"), "application/json");
  assert.equal(R.ctype("Text/HTML"), "text/html");
  assert.equal(R.ctype("weird secret value"), "other");
  assert.equal(R.ctype(null), "");
});

const dom = (over = {}) => ({ grids: [{ control: "Grid", columns: 5, hidden: 1, rows: 3, headers: [] }], personalise: [{ control: "PersonalizeButton" }], filters: [{ control: "QuickFilter" }], params: { tableName: "CustTable", hasCmp: true }, ...over });
const wide = { "[len]": 3, "[of]": { A: "string:1-8", B: "number", C: "boolean", D: "null", E: "number", F: "number" } };
const ok = (status = 200, shape = wide) => ({ method: "GET", path: "/data/X", status, json: { value: shape } });
const probes = { odata: { status: 200 }, services: { status: 401 }, servicesSlash: { status: 401 } };

test("summarize: always exactly five plain lines", () => {
  for (const args of [{ dom: dom(), requests: [ok()], probes, tableFields: 84 }, { dom: null, requests: [], probes: {} }, { dom: dom({ grids: [] }), requests: [{ method: "POST", status: 200, json: "not json" }], probes }]) {
    const lines = summarize(args);
    assert.equal(lines.length, 5);
    for (const l of lines) assert.ok(typeof l === "string" && l.length > 10 && !/[^\x20-\x7e]/.test(l), l);
  }
});

test("summarize: columns shown vs table fields, and rows carry all shown columns or not", () => {
  const l = summarize({ dom: dom(), requests: [ok()], probes, tableFields: 84 });
  assert.match(l[0], /4 columns shown, 1 hidden, 3 rows/);
  assert.match(l[0], /84 fields in the catalog, the grid shows 4/);
  assert.match(l[1], /6 fields, covering all 4 shown columns \(2 more than shown\)/);
  assert.match(summarize({ dom: dom(), requests: [ok(200, { "[len]": 1, "[of]": { A: "number", B: "number" } })], probes })[1], /fewer than the 4 shown/);
  assert.match(summarize({ dom: dom(), requests: [ok(500)], probes })[1], /none with a JSON body/);
  assert.match(summarize({ dom: dom(), requests: [ok()], probes, tableFields: null })[0], /not known/);
});

test("summarize: cookie versus bearer outcomes are distinguished, 200 and 401 and a redirect", () => {
  const s = (p) => summarize({ dom: dom(), requests: [], probes: p });
  assert.match(s(probes)[2], /works from this page \(HTTP 200\)/);
  assert.match(s(probes)[3], /needs a bearer token.*401 \/ 401/);
  assert.match(s({ ...probes, odata: { status: 403 } })[2], /refused the session cookie alone \(HTTP 403\)/);
  assert.match(s({ ...probes, odata: { status: 0, type: "opaqueredirect" } })[2], /redirected to sign-in/);
  assert.match(s({ ...probes, services: { status: 200 } })[3], /accepts the session cookie/);
  assert.match(s({ ...probes, services: { status: 404 }, servicesSlash: { status: 401 } })[3], /inconclusive \(HTTP 404 \/ 401\)/);
});

test("maxRowKeys finds the widest row object anywhere", () => {
  assert.equal(maxRowKeys({ value: wide, other: { "[len]": 1, "[of]": { A: "number" } } }), 6);
  assert.equal(maxRowKeys({ a: "number" }), 0);
  assert.equal(maxRowKeys("string:1-8"), 0);
});

test("report: browser is family and major only; file name; scrub removes guid, e-mail and host", () => {
  assert.deepEqual(uaOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.60 Safari/537.36 Edg/124.0.2478.51"), { family: "Edge", major: 124 });
  assert.deepEqual(uaOf("Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/128.0"), { family: "Firefox", major: 128 });
  assert.equal(reportName("UAT (Europe)!", "2026-12-06"), "d365-companion-diagnosis-uat-europe-2026-12-06.json");
  const s = scrub('{"a":"jane@corp.example","b":"b3f1c2d4-1111-4222-8333-944455556666","c":"uat.contoso.operations.dynamics.com"}', ["uat.contoso.operations.dynamics.com"]);
  assert.ok(!/jane|b3f1|contoso/.test(s), s);
  const r = buildReport({ ext: "0.1.0", ua: "Chrome/124.0.1", env: { name: "UAT", kind: "uat" }, date: "2026-12-06", dom: dom(), cap: { requests: [ok()], probes }, tableFields: 10 });
  assert.equal(r.whatThisTellsUs.length, 5);
  assert.deepEqual(Object.keys(r).sort(), ["browser", "date", "dom", "env", "extensionVersion", "manualTests", "probes", "recordedSeconds", "requests", "schema", "truncated", "whatThisTellsUs"]);
  assert.match(manualTests(dom()).with_q, /mi=SysTableBrowser&TableName=CustTable&q=/);
  assert.ok(!/https?:/.test(text(manualTests(dom()))));
});
