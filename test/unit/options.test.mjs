import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAddress, companyOf, moveEnv, parseCompanies, makeEnv, sorted, originPattern } from "../../src/options/env-list.js";
import { exportFileName, parseImport, droppedOrigins, isEmptyDoc, importMode } from "../../src/options/transfer.js";
import { emptyDoc, guessEnv } from "../../src/shared/model.js";

const envs = () => ["a", "b", "c"].map((id, i) => ({ id, name: id, origin: `https://${id}.x.com`, kind: "dev", order: i + 1 }));

test("moveEnv reorders and renumbers", () => {
  assert.deepEqual(moveEnv(envs(), "c", 0).map((e) => e.id + e.order), ["c1", "a2", "b3"]);
  assert.deepEqual(moveEnv(envs(), "a", 99).map((e) => e.id), ["b", "c", "a"]);
  assert.deepEqual(moveEnv(envs(), "zz", 0).map((e) => e.id), ["a", "b", "c"]);
  assert.deepEqual(sorted([{ id: "x", order: 2 }, { id: "y", order: 1 }]).map((e) => e.id), ["y", "x"]);
});

test("parseCompanies and makeEnv", () => {
  assert.deepEqual(parseCompanies("usmf, USRT;usmf  dat"), ["USMF", "USRT", "DAT"]);
  assert.deepEqual(parseCompanies(""), []);
  const e = makeEnv(guessEnv("https://contoso.operations.dynamics.com"), "e1", 3);
  assert.equal(e.kind, "prod"); assert.equal(e.order, 3); assert.deepEqual(e.expectedCompanies, []);
  assert.equal(originPattern(e), "https://contoso.operations.dynamics.com/*");
});

test("export file name carries prod env names", () => {
  assert.equal(exportFileName({ environments: [{ kind: "uat", short: "UAT" }] }), "companion-settings.json");
  assert.equal(exportFileName({ environments: [{ kind: "prod", short: "PROD" }, { kind: "prod", short: "EU 1" }] }), "companion-settings-PROD-EU1.json");
});

test("parseImport accepts, rejects, and lists new origins", () => {
  const d = emptyDoc();
  d.environments.push({ id: "e1", name: "UAT", kind: "uat", origin: "https://a.sandbox.operations.dynamics.com" });
  const cur = { environments: [{ origin: "https://a.sandbox.operations.dynamics.com" }] };
  const ok = parseImport(JSON.stringify(d), cur);
  assert.ok(ok.ok); assert.equal(ok.summary.envs, 1); assert.deepEqual(ok.summary.newOrigins, []);
  assert.equal(parseImport(JSON.stringify(d), { environments: [] }).summary.newOrigins.length, 1);
  assert.match(parseImport("nope", cur).error, /JSON/);
  assert.match(parseImport("{}", cur).error, /Companion settings/);
  assert.match(parseImport(JSON.stringify({ companion: 99 }), cur).error, /newer/);
  assert.match(parseImport(JSON.stringify({ companion: 1, environments: [{ id: "x", name: "n", kind: "bogus", origin: "https://a.com" }] }), cur).error, /kind/);
  assert.match(parseImport(JSON.stringify({ companion: 1, routes: { id: "root", type: "folder", children: [{ id: "r", type: "route", name: "x", target: { kind: "url", path: "javascript:1" } }] } }), cur).error, /https/);
});

test("droppedOrigins", () => {
  const a = { environments: [{ origin: "https://a.com" }, { origin: "https://b.com" }] };
  assert.deepEqual(droppedOrigins(a, { environments: [{ origin: "https://B.com" }] }), ["https://a.com"]);
});

test("checkAddress rejects non-hosts", () => {
  assert.equal(checkAddress("not a url", guessEnv), null);
  assert.equal(checkAddress("contoso", guessEnv), null);
  assert.equal(checkAddress("ftp://x.com", guessEnv), null);
  assert.equal(checkAddress("http://uat.fno.localhost:4300", guessEnv).origin, "http://uat.fno.localhost:4300");
  assert.equal(checkAddress("https://a.sandbox.operations.dynamics.com/?mi=x", guessEnv).kind, "uat");
});

test("a pasted F&O address keeps its company", () => {
  const url = "https://contoso.operations.dynamics.com/?cmp=usmf&mi=PurchReqTable";
  assert.equal(companyOf(url), "USMF");
  assert.equal(companyOf("contoso.operations.dynamics.com/?mi=x&CMP=DEMF"), "DEMF");
  assert.equal(companyOf("https://contoso.operations.dynamics.com"), null);
  assert.equal(makeEnv(guessEnv(url), "e1", 1, companyOf(url)).defaultCompany, "USMF");
});

test("a file with no environments and no links is refused", () => {
  assert.match(parseImport(JSON.stringify({ companion: 1 }), { environments: [] }).error, /no environments and no links/);
  assert.equal(isEmptyDoc(emptyDoc()), true);
  assert.equal(isEmptyDoc({ ...emptyDoc(), environments: [{}] }), false);
});

test("importMode: a folder only when links are stored; never a silent overwrite", () => {
  const envOnly = { ...emptyDoc(), environments: [{}] };
  const linked = { ...emptyDoc(), routes: { type: "folder", children: [{ type: "route" }] } };
  assert.deepEqual([emptyDoc(), envOnly, linked].map((d) => importMode("first", d)), ["replace", "root", "folder"]);
  assert.deepEqual([importMode("root", linked), importMode("folder", envOnly), importMode("replace", linked)], ["folder", "root", "replace"]);
});
