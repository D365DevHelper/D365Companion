import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { indexCatalog, similarEntities, validateCatalog, stepsForForm, findStep, saveCatalog, catalogInfo } from "../../src/shared/catalog.js";
import { parseCode, request, BridgeError } from "../../src/shared/bridge.js";

const seed = JSON.parse(readFileSync(new URL("../mock/data/catalog.json", import.meta.url), "utf8"));
const cat = {
  stamp: "s#1",
  tables: [{ name: "PurchReqTable", label: null, fields: 63 }, { name: "PurchReqLine", label: null, fields: 48 }, { name: "VendTable", label: "Vendors", fields: 71 }],
  entities: [
    { name: "ApprovalSummary", rootTable: "Other", tables: [{ name: "PurchReqTable", mapped: 3 }] },
    { name: "HeaderV2", rootTable: "PurchReqTable", tables: [{ name: "PurchReqTable", mapped: 41 }, { name: "HcmWorker", mapped: 2 }] },
    { name: "AaaWide", rootTable: "PurchReqLine", tables: [{ name: "PurchReqTable", mapped: 50 }] },
    { name: "HeaderV1", rootTable: "PurchReqTable", tables: [{ name: "PurchReqTable", mapped: 41 }] },
  ],
  menuItems: [{ name: "PurchReqTableListPage", type: "display", label: "All", object: "PurchReqTableListPage" }, { name: "AllPurchReq", type: "display", label: null, object: null }],
};

test("entitiesOfTable: root table first, then mapped descending, then name", () => {
  const ix = indexCatalog(cat);
  assert.deepEqual(ix.entitiesOfTable("purchreqtable").map((e) => [e.name, e.mapped, e.root]),
    [["HeaderV1", 41, true], ["HeaderV2", 41, true], ["AaaWide", 50, false], ["ApprovalSummary", 3, false]]);
  assert.equal(ix.entitiesOfTable("PurchReqTable")[0].tableFields, 63);
  assert.deepEqual(ix.entitiesOfTable("Nope"), []);
});

test("tablesFor and menuItems: prefix matches first, then contains; empty prefix: no menu items, all tables", () => {
  const ix = indexCatalog(cat);
  assert.deepEqual(ix.tablesFor("purchreq").map((t) => t.name), ["PurchReqLine", "PurchReqTable"]);
  assert.deepEqual(ix.tablesFor("table").map((t) => t.name), ["PurchReqTable", "VendTable"]);
  assert.deepEqual(ix.menuItems("purchreq").map((t) => t.name), ["PurchReqTableListPage", "AllPurchReq"]);
  assert.deepEqual(ix.menuItems(""), []);
  assert.equal(ix.tablesFor("").length, 3); // viewer catalog mode lists every table (T3)
  assert.deepEqual(ix.entities("header").map((e) => e.name), ["HeaderV1", "HeaderV2"]); // panel search
  assert.equal(ix.tablesFor("t", 1).length, 1);
  assert.deepEqual(ix.counts, { tables: 3, entities: 4, menuItems: 2 });
});

test("the seed catalog file indexes (names only need to be strings)", () => {
  const ix = indexCatalog({ ...seed, entities: seed.entities });
  assert.ok(ix.tablesFor("PurchReqTable").length >= 1);
  assert.ok(ix.entitiesOfTable("PurchReqTable").length >= 2);
});

test("similarEntities: name contains the table name, shortest first, short names ignored", () => {
  const envs = [{ name: "PurchReqTableEntity" }, { publicEntityName: "PurchReqTableX", name: "Z" }, { name: "VendTable" }];
  assert.deepEqual(similarEntities("PurchReqTable", envs).map((e) => e.name), ["Z", "PurchReqTableEntity"]);
  assert.deepEqual(similarEntities("Ab", envs), []);
  assert.deepEqual(similarEntities("PurchReqTable", null), []);
});

test("validateCatalog rejects what is not a catalog", () => {
  assert.ok(validateCatalog(cat).ok);
  assert.match(validateCatalog([]).error, /not a catalog/);
  assert.match(validateCatalog({ tables: [], entities: [] }).error, /menuItems/);
  assert.match(validateCatalog({ tables: [{}], entities: [], menuItems: [] }).error, /no name/);
});

test("stepsForForm and findStep", () => {
  const g = { processes: [{ id: "p", steps: [{ id: "a", form: "PurchTable" }, { id: "b", form: "purchtable" }, { id: "c", form: null }] }] };
  assert.deepEqual(stepsForForm(g, "PURCHTABLE").map((x) => x.step.id), ["a", "b"]);
  assert.deepEqual(stepsForForm(g, ""), []);
  assert.equal(findStep(g, "p", "c").id, "c");
  assert.equal(findStep(g, "p", "zz"), null);
});

test("parseCode accepts <port>-<26 base32>, forgives case and spaces", () => {
  assert.deepEqual(parseCode(" 4365-mocktoken234567abcdefghijk "), { port: 4365, token: "MOCKTOKEN234567ABCDEFGHIJK" });
  assert.equal(parseCode("43650-SHORT"), null);
  assert.equal(parseCode("80-MOCKTOKEN234567ABCDEFGHIJK"), null);
  assert.equal(parseCode("4365-MOCKTOKEN134567ABCDEFGHIJK"), null, "1 is not base32");
  assert.equal(parseCode(null), null);
});

test("request: loopback host, bearer token, no credentials; errors are typed", async () => {
  let seen;
  const ok = async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ app: "d365-suite" }) }; };
  await request({ port: 4365, token: "T" }, "/status", { fetchImpl: ok });
  assert.equal(seen.url, "http://127.0.0.1:4365/v1/status");
  assert.equal(seen.init.headers.Authorization, "Bearer T");
  assert.equal(seen.init.credentials, "omit");
  const refused = async () => { throw new TypeError("fetch failed"); };
  await assert.rejects(request({ port: 4365, token: "T" }, "/status", { fetchImpl: refused }), (e) => e instanceof BridgeError && e.code === "closed" && /not running/.test(e.message));
  const denied = async () => ({ ok: false, status: 401, json: async () => ({ error: { code: "unauthorized", message: "x" } }) });
  await assert.rejects(request({ port: 4365, token: "T" }, "/catalog", { fetchImpl: denied }), (e) => e.code === "unauthorized" && e.status === 401);
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
  await assert.rejects(request({ port: 4365, token: "T" }, "/status", { fetchImpl: hang, timeout: 20 }), (e) => e.code === "timeout");
});

test("similarEntities without a catalog: abbreviated table names match the spelled-out entity names", () => {
  const envs = [{ name: "PurchaseRequisitionHeaderV2Entity" }, { name: "PurchaseRequisitionLineV2Entity" }, { name: "VendorsV2Entity" }, { name: "PurchaseOrderHeaderV2Entity" }];
  assert.deepEqual(similarEntities("PurchReqTable", envs).map((e) => e.name), ["PurchaseRequisitionLineV2Entity", "PurchaseRequisitionHeaderV2Entity"]);
  assert.deepEqual(similarEntities("PurchReqLine", envs).map((e) => e.name), ["PurchaseRequisitionLineV2Entity"]);
  assert.deepEqual(similarEntities("ZzNoSuchTable", envs), []);
  assert.deepEqual(similarEntities("CustTable", envs), [], "too short to guess");
});

test('entityInfo: label and main table by lower-cased entity name', () => {
  const info = indexCatalog({ tables: [], menuItems: [], entities: [{ name: 'AEntity', rootTable: 'VendTable' }] }).entityInfo();
  assert.deepEqual(info.get('aentity'), { label: null, rootTable: 'VendTable' });
});

function memIdb() { // minimal in-memory IndexedDB with transaction completion
  const stores = {};
  const req = (fn) => { const r = {}; queueMicrotask(() => { r.result = fn(); r.onsuccess?.(); }); return r; };
  const db = { objectStoreNames: { contains: (n) => n in stores }, createObjectStore: (n) => { stores[n] = new Map(); }, close() {},
    transaction() {
      const tx = { objectStore: (n) => ({ get: (k) => req(() => stores[n].get(k)), put: (v, k) => req(() => stores[n].set(k, structuredClone(v))) }) };
      setTimeout(() => tx.oncomplete?.(), 2);
      return tx;
    } };
  return { open() { const r = {}; queueMicrotask(() => { r.result = db; r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; } };
}

test("catalogInfo: the counts of the cached catalog (from the memoised index), new after a save, null without one", async () => {
  globalThis.indexedDB = memIdb();
  assert.equal(await catalogInfo(), null);
  await saveCatalog(cat, "file");
  const a = await catalogInfo();
  assert.deepEqual([a.stamp, a.source, a.tables, a.entities, a.menuItems], ["s#1", "file", 3, 4, 2]);
  assert.deepEqual(await catalogInfo(), a, "same answer again");
  await saveCatalog({ stamp: "s#2", tables: [{ name: "X" }], entities: [], menuItems: [] }, "file");
  assert.deepEqual(await catalogInfo().then((i) => [i.stamp, i.tables, i.entities, i.menuItems]), ["s#2", 1, 0, 0]);
  delete globalThis.indexedDB;
});
