import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fromChromeFile, folderChoices, planImport, applyPlan } from "../../src/options/bookmarks.js";
import { emptyDoc, validate } from "../../src/shared/model.js";
import { flatten } from "../../src/shared/routes.js";
import { resolveRoute } from "../../src/shared/url.js";

const file = JSON.parse(readFileSync(new URL("../mock/data/bookmarks.json", import.meta.url), "utf8"));
const tree = fromChromeFile(file);
const leaf = (title, url) => ({ title, url });

test("T9: three environments, the 10 repeated pages fold into 10 routes", () => {
  const choices = folderChoices(tree);
  assert.deepEqual(choices.map((c) => [c.label, c.count]).slice(0, 4), [["Bookmarks bar", 30], ["Bookmarks bar > DEV", 10], ["Bookmarks bar > UAT", 10], ["Bookmarks bar > PROD", 10]]);
  const plan = planImport(choices[0].node, []);
  assert.equal(plan.envs.length, 3);
  assert.deepEqual(plan.envs.map((e) => [e.guess.short, e.guess.kind, e.defaultCompany]), [["DEV", "dev", "USMF"], ["UAT", "uat", "USMF"], ["PROD", "prod", "USMF"]]);
  assert.equal(plan.rows.length, 10);
  assert.ok(plan.rows.every((r) => r.foundIn.length === 3 && r.path.length === 0), "env folder levels are dropped");
  assert.equal(plan.skipped, 0);
  assert.deepEqual(plan.rows.find((r) => r.name.startsWith("Table browser")).target, { kind: "table", name: "PurchReqTable" });
});

test("import: valid document, every page opens in all three environments with the right company", () => {
  const doc = emptyDoc();
  const plan = planImport(folderChoices(tree)[0].node, doc.environments);
  const added = applyPlan(doc, plan);
  assert.deepEqual(added, { addedEnvs: 3, addedRoutes: 10 });
  assert.equal(validate(doc).ok, true, JSON.stringify(validate(doc).errors));
  assert.equal(doc.routes.children[0].name, "Bookmarks bar");
  const routes = flatten(doc.routes).map((x) => x.route);
  assert.equal(routes.length, 10);
  for (const env of doc.environments) {
    const hits = routes.map((r) => resolveRoute(r, env)).filter(Boolean);
    assert.equal(hits.length, 10, env.short);
    assert.ok(hits.every((h) => h.url.startsWith(env.origin) || h.viewer), env.short);
  }
  const req = routes.find((r) => r.target.name === "PurchReqTable" && r.target.kind === "mi");
  assert.equal(resolveRoute(req, doc.environments[1]).url, "http://uat.fno.localhost:4300/?cmp=USMF&mi=PurchReqTable");
  // a second import into the same document finds the environments and adds none
  const again = planImport(folderChoices(tree)[0].node, doc.environments);
  assert.deepEqual(again.envs.map((e) => !!e.id), [true, true, true]);
  assert.equal(applyPlan(doc, again).addedEnvs, 0);
});

test("other bookmarks: folders by path, env-named level dropped, non-F&O are url routes, unsafe ones skipped", () => {
  const folder = { title: "Work", children: [
    { title: "UAT", children: [{ title: "Procurement", children: [
      leaf("PR", "https://x-uat.sandbox.operations.dynamics.com/?cmp=USMF&mi=PurchReqTable&q=abc"),
      leaf("Home", "https://x-uat.sandbox.operations.dynamics.com/?cmp=DEMF&mi=action:SomeAction&foo=1")] }] },
    { title: "PROD", children: [{ title: "Procurement", children: [leaf("PR prod", "https://x.operations.dynamics.com/?cmp=USMF&mi=PurchReqTable&q=abc")] }] },
    leaf("Docs", "https://learn.microsoft.com/en-us/dynamics365/"),
    leaf("Evil", "javascript:alert(1)"),
    leaf("Plain http", "http://intranet.example.com/x"),
    leaf("F&O http", "http://x.operations.dynamics.com/?mi=A"),
  ] };
  const plan = planImport(folder, []);
  assert.equal(plan.skipped, 3);
  assert.equal(plan.envs.length, 2);
  const pr = plan.rows.find((r) => r.target.name === "PurchReqTable");
  assert.deepEqual(pr.path, ["Procurement"]); assert.equal(pr.name, "PR"); assert.equal(pr.q, "abc"); assert.equal(pr.foundIn.length, 2);
  const act = plan.rows.find((r) => r.target.name === "SomeAction");
  assert.deepEqual(act.target, { kind: "mi", name: "SomeAction", miType: "action" }); assert.deepEqual(act.params, { foo: "1" }); assert.equal(act.company, "DEMF");
  const link = plan.rows.find((r) => r.target.kind === "url");
  assert.deepEqual(link.target, { kind: "url", path: "https://learn.microsoft.com/en-us/dynamics365/" }); assert.deepEqual(link.foundIn, []);
  const doc = emptyDoc();
  applyPlan(doc, plan);
  assert.equal(validate(doc).ok, true, JSON.stringify(validate(doc).errors));
  assert.deepEqual(doc.routes.children[0].children.map((c) => c.name), ["Procurement", "Docs"]);
});

test("same page twice in one folder stays one route; different folders stay two", () => {
  const u = "https://a.sandbox.operations.dynamics.com/?cmp=USMF&mi=VendTable";
  const plan = planImport({ title: "R", children: [leaf("V", u), leaf("V again", u), { title: "Fav", children: [leaf("V", u)] }] }, []);
  assert.equal(plan.rows.length, 2);
});
