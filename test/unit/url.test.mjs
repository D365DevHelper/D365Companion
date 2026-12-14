import test from "node:test";
import assert from "node:assert/strict";
import { parseFnoUrl, buildFnoUrl, resolveRoute, sameInEnv, envOf, looksLikeFno, parseViewerHash, isSafeUrl, isClassRunnerUrl, refusedInProd, unavailableReason } from "../../src/shared/url.js";
import { DEV, UAT, PROD, ENVS } from "./fixtures.mjs";

test("parseFnoUrl: keys are case-insensitive, mi action: splits, unknown params kept in order", () => {
  const p = parseFnoUrl("https://x.operations.dynamics.com/?CMP=USMF&MI=action:PurchReqTableAction&F=PurchTable&lng=en-us&zeta=1&alpha=2&tablename=T&cls=C&q=%7B%22a%22%3A1%7D");
  assert.deepEqual(p, { origin: "https://x.operations.dynamics.com", mi: "PurchReqTableAction", miType: "action", form: "PurchTable",
    company: "USMF", lng: "en-us", q: '{"a":1}', tableName: "T", cls: "C", extra: [["zeta", "1"], ["alpha", "2"]] });
});
test("parseFnoUrl: plain mi has no miType; output type; bad urls give null", () => {
  assert.equal(parseFnoUrl("https://h/?mi=PurchReqTable").miType, null);
  assert.equal(parseFnoUrl("https://h/?mi=output:Rpt").miType, "output");
  assert.equal(parseFnoUrl("not a url"), null);
});
test("buildFnoUrl: order cmp, mi, f, lng, extra, q; encoded; company omitted when unknown", () => {
  assert.equal(buildFnoUrl(UAT, { company: "USMF", mi: "PurchReqTable" }), `${UAT.origin}/?cmp=USMF&mi=PurchReqTable`);
  assert.equal(buildFnoUrl(UAT, { mi: "A B", miType: "action", lng: "de", extra: [["x", "a&b"]], q: "k=v" }),
    `${UAT.origin}/?mi=action:A%20B&lng=de&x=a%26b&q=k%3Dv`);
  assert.equal(buildFnoUrl(UAT, {}), `${UAT.origin}/`);
});
test("parse then build round-trips", () => {
  const href = `${UAT.origin}/?cmp=USMF&mi=action:Foo&f=Bar&lng=en-us&z=1&q=%7B%22a%22%3A1%7D`;
  assert.equal(buildFnoUrl(UAT, parseFnoUrl(href)), href);
});
test("PurchReqTable example resolves in DEV, UAT and PROD from one template", () => {
  const route = { id: "r", type: "route", name: "PurchReqTable", target: { kind: "mi", name: "PurchReqTable" } };
  assert.equal(resolveRoute(route, DEV).url, `${DEV.origin}/?cmp=DEMF&mi=PurchReqTable`);
  assert.equal(resolveRoute(route, UAT).url, `${UAT.origin}/?cmp=USMF&mi=PurchReqTable`);
  assert.equal(resolveRoute(route, PROD).url, `${PROD.origin}/?cmp=USMF&mi=PurchReqTable`);
});
test("company: fixed > active tab (same env only) > env default > omitted", () => {
  const r = { id: "r", type: "route", name: "n", target: { kind: "mi", name: "M" } };
  assert.match(resolveRoute({ ...r, company: "DEMF" }, UAT, { activeEnvId: "e-uat", activeCompany: "USRT" }).url, /cmp=DEMF/);
  assert.match(resolveRoute(r, UAT, { activeEnvId: "e-uat", activeCompany: "USRT" }).url, /cmp=USRT/);
  assert.match(resolveRoute(r, UAT, { activeEnvId: "e-dev", activeCompany: "USRT" }).url, /cmp=USMF/);
  assert.doesNotMatch(resolveRoute(r, { ...UAT, defaultCompany: null }).url, /cmp=/);
});
test("resolveRoute kinds: mi type, form, table, entity, class, url", () => {
  const rt = (target, extra) => ({ id: "r", type: "route", name: "n", target, ...extra });
  assert.match(resolveRoute(rt({ kind: "mi", name: "Act", miType: "action" }), UAT).url, /mi=action:Act$/);
  assert.equal(resolveRoute(rt({ kind: "form", name: "PurchTable" }), UAT).url, `${UAT.origin}/?cmp=USMF&f=PurchTable`);
  const t = resolveRoute(rt({ kind: "table", name: "PurchReqTable" }), UAT);
  assert.equal(t.viewer, "src/viewer/viewer.html#env=e-uat&table=PurchReqTable");
  assert.equal(t.url, `${UAT.origin}/?cmp=USMF&mi=SysTableBrowser&tableName=PurchReqTable`);
  assert.equal(t.primary, "viewer");
  const tb = resolveRoute(rt({ kind: "table", name: "PurchReqTable", via: "browser" }), UAT);
  assert.equal(tb.primary, "url", "via browser: the F&O table browser address");
  assert.equal(tb.url, t.url);
  const e = resolveRoute(rt({ kind: "entity", name: "PurchaseRequisitionHeaders" }), PROD);
  assert.equal(e.viewer, "src/viewer/viewer.html#env=e-prod&entity=PurchaseRequisitionHeaders");
  assert.equal(e.url, null);
  assert.equal(resolveRoute(rt({ kind: "class", name: "MyJob" }), UAT).url, `${UAT.origin}/?cmp=USMF&mi=SysClassRunner&cls=MyJob`);
  assert.equal(resolveRoute(rt({ kind: "url", path: "/some/path" }), UAT).url, `${UAT.origin}/some/path`);
  assert.equal(resolveRoute(rt({ kind: "url", path: "https://dev.azure.com/x" }), PROD).url, "https://dev.azure.com/x");
  assert.equal(resolveRoute(rt({ kind: "url", path: "javascript:alert(1)" }), UAT), null);
});
test("params, q and lng are carried; q is never built, only passed through", () => {
  const r = { id: "r", type: "route", name: "n", target: { kind: "mi", name: "M" }, params: { a: "1" }, q: "FILTER" };
  assert.equal(resolveRoute(r, { ...UAT, lng: "de" }).url, `${UAT.origin}/?cmp=USMF&mi=M&lng=de&a=1&q=FILTER`);
});
test("class runner routes are not offered for prod-kind envs", () => {
  const r = { id: "r", type: "route", name: "n", target: { kind: "class", name: "X" } };
  assert.equal(resolveRoute(r, PROD), null);
});
test("overrides replace target per env; hidden and onlyEnvs give null", () => {
  const r = { id: "r", type: "route", name: "n", target: { kind: "mi", name: "List" }, onlyEnvs: ["e-uat", "e-prod"],
    overrides: { "e-prod": { target: { kind: "mi", name: "ListV2" }, company: "DEMF" }, "e-uat": { hidden: true } } };
  assert.equal(resolveRoute(r, PROD).url, `${PROD.origin}/?cmp=DEMF&mi=ListV2`);
  assert.equal(resolveRoute(r, UAT), null);
  assert.equal(resolveRoute(r, DEV), null);
});
test("sameInEnv swaps origin, keeps mi cmp q extra, drops lng unless target sets one", () => {
  const href = `${UAT.origin}/?cmp=USRT&mi=action:Foo&lng=en-us&z=1&q=Q1`;
  assert.equal(sameInEnv(href, PROD), `${PROD.origin}/?cmp=USRT&mi=action:Foo&z=1&q=Q1`);
  assert.match(sameInEnv(href, { ...PROD, lng: "de" }), /&lng=de&z=1/);
  assert.equal(sameInEnv("nope", PROD), null);
});
test("envOf: exact origin, case-insensitive, no prefix matching", () => {
  assert.equal(envOf("HTTPS://CONTOSO-UAT.sandbox.operations.dynamics.com/?mi=X", ENVS), UAT);
  assert.equal(envOf("https://contoso-uat.sandbox.operations.dynamics.com.evil.com/", ENVS), null);
  assert.equal(envOf("garbage", ENVS), null);
});
test("looksLikeFno: mi=, f=, or .dynamics.com", () => {
  assert.ok(looksLikeFno("https://x.example.com/?mi=A"));
  assert.ok(looksLikeFno("https://x.example.com/?F=A"));
  assert.ok(looksLikeFno("https://x.operations.dynamics.com/"));
  assert.ok(!looksLikeFno("https://example.com/?x=1"));
});
test("viewer hash round-trip and isSafeUrl", () => {
  assert.deepEqual(parseViewerHash("#env=e-uat&table=PurchReqTable"), { env: "e-uat", table: "PurchReqTable" });
  assert.ok(isSafeUrl("http://uat.fno.localhost:4300/") && isSafeUrl("https://a.b"));
  assert.ok(!isSafeUrl("http://evil.com") && !isSafeUrl("javascript:1") && !isSafeUrl("data:text/html,x"));
});

test("class runner: refused for a prod origin whatever the spelling (chip, switch company, url / mi route), allowed elsewhere", () => {
  const envs = [DEV, UAT, PROD];
  for (const q of ["mi=SysClassRunner&cls=X", "mi=action:SysClassRunner&cls=X", "MI=sysclassrunner", "cmp=USMF&mi=Other&mi=SysClassRunner", "f=SysClassRunner", "mi=%53ysClassRunner"]) {
    assert.equal(isClassRunnerUrl(`${PROD.origin}/?${q}`), true, q);
    assert.equal(refusedInProd(`${PROD.origin}/?${q}`, envs), true, "prod " + q);
    assert.equal(refusedInProd(`${DEV.origin}/?${q}`, envs), false, "dev " + q);
  }
  assert.equal(refusedInProd(`${PROD.origin}/?mi=PurchTable&cls=SysClassRunner`, envs), false);
  assert.equal(refusedInProd(`${PROD.origin}/?mi=PurchTable`, envs), false);
});

test('unavailableReason: short reason per cause, empty when it opens', () => {
  const envs = [{ id: 'd', short: 'DEV', kind: 'dev', origin: 'https://d.example.com' }, { id: 'p', short: 'PROD', kind: 'prod', origin: 'https://p.example.com' }];
  const r = (extra) => ({ target: { kind: 'mi', name: 'X' }, ...extra });
  assert.equal(unavailableReason(r(), envs[1], envs), '');
  assert.equal(unavailableReason(r({ onlyEnvs: ['d'] }), envs[1], envs), 'DEV only');
  assert.equal(unavailableReason(r({ onlyEnvs: ['gone'] }), envs[1], envs), 'Its environment was removed');
  assert.equal(unavailableReason(r({ onlyEnvs: ['gone', 'd'] }), envs[1], envs), 'DEV only');
  assert.equal(unavailableReason(r({ overrides: { p: { hidden: true } } }), envs[1], envs), 'Hidden in PROD');
  assert.equal(unavailableReason(r({ target: { kind: 'class', name: 'C' } }), envs[1], envs), 'No class runner in PROD');
  assert.equal(unavailableReason(r({ target: { kind: 'url', path: 'javascript:alert(1)' } }), envs[0], envs), 'Not in DEV');
});

test("a route with a value to find carries it to the viewer, encoded", () => {
  const env = { id: "e1", origin: "https://x.dynamics.com", kind: "uat" }, at = (target) => resolveRoute({ id: "x", target, find: "A&B 1" }, env).viewer;
  assert.equal(at({ kind: "table", name: "T" }), "src/viewer/viewer.html#env=e1&table=T&find=A%26B%201");
  assert.match(at({ kind: "entity", name: "E" }), /&entity=E&find=/);
});
