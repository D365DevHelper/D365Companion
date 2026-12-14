import test from "node:test";
import assert from "node:assert/strict";
import { validate, migrate, mergeImport, guessEnv, normalizeOrigin, emptyDoc, MSG, companyCheck, DEFAULT_SETTINGS, forExport } from "../../src/shared/model.js";
import { flatten, findNode } from "../../src/shared/routes.js";
import { sampleDoc } from "./fixtures.mjs";

test("validate accepts a good document and keeps unknown keys", () => {
  const d = sampleDoc();
  assert.deepEqual(validate(d), { ok: true, errors: [] });
  assert.deepEqual(migrate(d).futureKey, { keep: "me" });
  assert.ok(validate(emptyDoc()).ok);
});
test("validate reports bad nodes by path", () => {
  const d = sampleDoc();
  d.environments[1].kind = "banana";
  d.environments[2].origin = "http://contoso.operations.dynamics.com";
  d.routes.children[0].children[0].children[1].target = { kind: "nope" };
  d.routes.children[0].children[1].target.path = "javascript:alert(1)";
  const paths = validate(d).errors.map((e) => e.path);
  assert.ok(paths.includes("environments[1].kind"));
  assert.ok(paths.includes("environments[2].origin"));
  assert.ok(paths.includes("routes.children[0].children[0].children[1].target"));
  assert.ok(paths.includes("routes.children[0].children[1].target"));
});
test("validate rejects data: url targets, duplicate ids, bad onlyEnvs, non-objects", () => {
  const d = sampleDoc();
  d.routes.children[0].children[1].target.path = "data:text/html,x";
  d.routes.children[0].children[0].children[1].id = "r1";
  d.routes.children[0].children[0].children[0].onlyEnvs = "e-uat";
  const msgs = validate(d).errors.map((e) => e.message).join("|");
  assert.match(msgs, /https: or a relative path/);
  assert.match(msgs, /duplicate id r1/);
  assert.match(msgs, /list of env ids/);
  assert.equal(validate(null).ok, false);
  assert.equal(validate({ companion: 1, environments: {}, routes: [] }).ok, false);
});
test("migrate: unversioned document gets version, defaults and a copy; newer versions throw", () => {
  const old = { environments: [{ id: "e1", name: "Dev", origin: "https://a.b" }] };
  const m = migrate(old);
  assert.equal(m.companion, 1);
  assert.deepEqual(m.settings, { pageSize: 200, pinnedEnvs: 4, iconClick: "popup" });
  assert.equal(m.routes.id, "root");
  assert.deepEqual([m.environments[0].short, m.environments[0].kind, m.environments[0].order], ["Dev", "other", 1]);
  assert.equal(old.companion, undefined);
  assert.equal(migrate(undefined).companion, 1);
  assert.throws(() => migrate({ companion: 99 }), /newer/);
});
test("import: replace takes the incoming document", () => {
  const { doc, addedRoutes } = mergeImport(emptyDoc(), sampleDoc(), "replace");
  assert.equal(doc.environments.length, 3);
  assert.equal(addedRoutes, 3);
});
test("import: add as folder merges environments by origin and remaps references", () => {
  const current = sampleDoc();
  const incoming = sampleDoc();
  // incoming uses different ids for the same UAT origin, plus one new env
  incoming.environments[1].id = "x-uat";
  incoming.environments.push({ id: "e-new", name: "Test", short: "TEST", kind: "test", origin: "https://contoso-test.sandbox.operations.dynamics.com" });
  const r1 = findNode(incoming.routes, "r1");
  r1.onlyEnvs = ["x-uat", "e-new"];
  r1.overrides = { "x-uat": { company: "DEMF" } };
  const { doc, envMap, addedEnvs, addedRoutes } = mergeImport(current, incoming, "folder", "From colleague");
  assert.equal(addedEnvs, 1);
  assert.equal(envMap["x-uat"], "e-uat");
  assert.equal(doc.environments.length, 4);
  assert.equal(doc.environments[3].order, 4);
  assert.equal(addedRoutes, 1, "only the changed link is new");
  const folder = doc.routes.children.at(-1);
  assert.equal(folder.name, "From colleague");
  const ids = [];
  const collect = (n) => { ids.push(n.id); (n.children || []).forEach(collect); };
  collect(doc.routes);
  assert.equal(new Set(ids).size, ids.length, "ids stay unique after merge");
  const merged = flatten(folder).find((x) => x.route.name === "All purchase requisitions").route;
  assert.deepEqual(merged.onlyEnvs, ["e-uat", "e-new"]);
  assert.deepEqual(Object.keys(merged.overrides), ["e-uat"]);
  assert.ok(validate(doc).ok);
  assert.equal(current.routes.children.length, 1, "current document is not mutated");
});
test("import: the same file added twice does not duplicate links", () => {
  const first = mergeImport(emptyDoc(), sampleDoc(), "folder", "Imported");
  assert.equal(first.addedRoutes, 3);
  const second = mergeImport(first.doc, sampleDoc(), "folder", "Imported");
  assert.deepEqual([second.addedRoutes, second.addedEnvs], [0, 0]);
  assert.deepEqual(second.doc.routes, first.doc.routes, "no empty folder is added");
});
test("guessEnv and normalizeOrigin", () => {
  assert.equal(guessEnv("contoso-uat.sandbox.operations.dynamics.com").kind, "uat");
  assert.equal(guessEnv("https://contoso-dev.cloudax.dynamics.com/?mi=x").kind, "dev");
  assert.equal(guessEnv("contoso-tst.sandbox.operations.dynamics.com").kind, "uat"); // sandbox wins over tst
  assert.equal(guessEnv("contoso-test.operations.dynamics.com").kind, "test");
  assert.equal(guessEnv("contoso-preprod.operations.dynamics.com").kind, "preprod");
  assert.equal(guessEnv("contoso.operations.dynamics.com").kind, "prod");
  assert.equal(guessEnv("example.com").kind, "other");
  assert.equal(guessEnv("http://prod.fno.localhost:4300").kind, "prod");
  assert.equal(guessEnv("https://contoso-uat2.sandbox.operations.dynamics.com").kind, "uat");
  assert.equal(normalizeOrigin("http://evil.com"), null);
  assert.equal(normalizeOrigin("http://localhost:5000/x"), "http://localhost:5000");
  assert.equal(guessEnv("javascript:alert(1)"), null);
});
test("message names are fixed", () => {
  assert.deepEqual(Object.values(MSG), ["page:state", "inspect:set", "inspect:picked", "highlight", "nav:open", "diag:dom", "panel:close"]);
});

test("guessEnv matches whole host tokens, never substrings (guatemala, devon, contest)", () => {
  assert.equal(guessEnv("https://guatemala.operations.dynamics.com").kind, "prod");   // not "uat"
  assert.equal(guessEnv("https://devon.operations.dynamics.com").kind, "prod");       // not "dev"
  assert.equal(guessEnv("https://contest.operations.dynamics.com").kind, "prod");     // not "test"
  assert.equal(guessEnv("https://guatemala.example.com").kind, "other");              // unknown stays unmarked (the panel asks)
  assert.equal(guessEnv("https://devon-erp.example.com").kind, "other");
  assert.equal(guessEnv("https://erp-dev.example.com").kind, "dev");
});

test("companyCheck: own list wins; a PROD env without one expects its default company; other kinds stay quiet", () => {
  const prod = { kind: "prod", defaultCompany: "USMF", expectedCompanies: [] };
  assert.deepEqual(companyCheck(prod, "demf"), { wrong: true, expected: ["USMF"] });
  assert.equal(companyCheck(prod, "usmf").wrong, false);
  assert.equal(companyCheck({ ...prod, expectedCompanies: ["USMF", "USRT"] }, "USRT").wrong, false);
  assert.deepEqual(companyCheck({ ...prod, expectedCompanies: ["USMF"] }, "DEMF").expected, ["USMF"]);
  assert.equal(companyCheck({ kind: "uat", defaultCompany: "USMF", expectedCompanies: [] }, "DEMF").wrong, false);
  assert.equal(companyCheck(prod, "").wrong, false, "no company in the address: nothing to compare");
});
test("validate reports two environments with the same address", () => {
  const d = sampleDoc();
  d.environments.push({ ...d.environments[0], id: "e-dup" });
  assert.ok(validate(d).errors.some((e) => /same address/.test(e.message)));
});

test("import at the root (no links yet): own headings, environments merged by origin, a second import adds nothing", () => {
  const mine = { ...emptyDoc(), environments: [{ ...sampleDoc().environments[0], id: "mine", name: "My DEV" }] };
  const file = sampleDoc();
  const first = mergeImport(mine, file, "root");
  assert.deepEqual(first.doc.routes.children.map((c) => c.name), file.routes.children.map((c) => c.name), "no extra folder");
  assert.deepEqual([first.addedRoutes, first.addedEnvs], [3, 2]);
  assert.equal(first.doc.environments.length, 3);
  assert.equal(first.doc.environments[0].name, "My DEV", "the user's environment is kept");
  assert.equal(first.envMap[file.environments[0].id], "mine");
  assert.ok(validate(first.doc).ok);
  const second = mergeImport(first.doc, file, "folder", "Imported");
  assert.deepEqual([second.addedRoutes, second.addedEnvs], [0, 0]);
  assert.deepEqual(second.doc.routes, first.doc.routes);
});

test("a guessed kind names the environment by its short code; an unknown host keeps its own name", () => {
  const named = ["dev", "uat", "test", "preprod", "prod"].map((k) => guessEnv(`https://erp-${k}.example.com`));
  assert.deepEqual(named.map((g) => g.name), ["DEV", "UAT", "TEST", "PRE", "PROD"]);
  assert.deepEqual(named.map((g) => g.short), named.map((g) => g.name));
  assert.deepEqual([guessEnv("erp.example.com").name, guessEnv("erp.example.com").short], ["erp", "ERP"]);
});

test("settings.iconClick: default popup, only popup or panel accepted, old documents get the default", () => {
  assert.equal(DEFAULT_SETTINGS.iconClick, "popup");
  assert.equal(migrate({ companion: 1, settings: { pageSize: 50 } }).settings.iconClick, "popup");
  assert.equal(migrate({ companion: 1, settings: { iconClick: "panel" } }).settings.iconClick, "panel");
  const d = sampleDoc();
  assert.ok(validate({ ...d, settings: { iconClick: "panel" } }).ok);
  assert.ok(validate({ ...d, settings: { iconClick: "popup" } }).ok);
  assert.ok(validate(d).ok, "absent is fine");
  const bad = validate({ ...d, settings: { iconClick: "tab" } });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors[0].path, "settings.iconClick");
  assert.ok(validate({ ...d, settings: { iconClick: null } }).ok, "null counts as absent");
  assert.equal(migrate({ companion: 1, settings: { iconClick: null } }).settings.iconClick, "popup");
});

test("the icon choice is local: kept by every import mode, left out of the export", () => {
  const d = sampleDoc();
  const mine = { ...emptyDoc(), settings: { ...DEFAULT_SETTINGS, iconClick: "panel", pageSize: 50 } };
  for (const settings of [undefined, { pageSize: 99 }, { iconClick: "popup" }, { iconClick: null }]) {
    for (const mode of ["replace", "folder", "root"]) assert.equal(mergeImport(mine, { ...d, settings }, mode).doc.settings.iconClick, "panel", mode);
  }
  assert.equal(mergeImport(mine, { ...d, settings: { pageSize: 99 } }, "replace").doc.settings.pageSize, 99, "other settings follow the file");
  const out = forExport({ ...d, settings: { pageSize: 10, iconClick: "panel" } });
  assert.deepEqual(out.settings, { pageSize: 10 });
});

test("import: an empty heading of the same name is reused, not repeated", () => {
  const current = emptyDoc();
  current.routes.children.push({ id: "f-old", type: "folder", name: "Procurement", children: [] });
  const r = mergeImport(current, sampleDoc(), "root");
  const heads = r.doc.routes.children.filter((n) => n.name === "Procurement");
  assert.equal(heads.length, 1);
  assert.equal(heads[0].id, "f-old");
  assert.equal(r.addedRoutes, 3);
  assert.equal(heads[0].children.filter((n) => n.name === "Purchase requisitions").length, 1);
  assert.ok(validate(r.doc).ok);
  assert.equal(current.routes.children[0].children.length, 0, "current document is not mutated");
});
