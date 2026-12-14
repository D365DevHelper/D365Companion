import test from "node:test";
import assert from "node:assert/strict";
import { pickUsual, knownEntity, commonEntity } from "../../src/shared/usual.js";

const hits = [{ name: "A", root: true }, { name: "B", root: false }];

test("usual entity: the stored pick (any case of the table), else the only entity with this main table, else none", () => {
  assert.deepEqual(pickUsual("PurchTable", { purchtable: "Mine" }, hits), { name: "Mine", why: "picked" });
  assert.deepEqual(pickUsual("PurchTable", {}, hits), { name: "A", why: "main" });
  assert.deepEqual(pickUsual("PurchTable", undefined, hits), { name: "A", why: "main" });
  assert.equal(pickUsual("PurchTable", {}, [{ name: "A", root: true }, { name: "C", root: true }]), null, "two main-table entities: not a guess");
  assert.equal(pickUsual("PurchTable", {}, [{ name: "B", root: false }]), null);
  assert.equal(pickUsual("PurchTable", { other: "X", purchtable: "" }, []), null);
  assert.equal(pickUsual("PurchTable", "nonsense", null), null);
});

test("knownEntity: in the cached list by name or public name; no list yet = no objection", () => {
  const list = [{ name: "A", publicEntityName: "AEntities" }, { name: "B" }];
  assert.equal(knownEntity(list, "a"), true);
  assert.equal(knownEntity(list, "aentities"), true);
  assert.equal(knownEntity(list, "GoneEntity"), false);
  for (const none of [undefined, null, []]) assert.equal(knownEntity(none, "GoneEntity"), true);
});

test("commonEntity: the newest well-known entity the environment has", () => {
  const list = ["Vendors", "VendorsV2"].map((c) => ({ name: "E" + c, publicCollectionName: c }));
  assert.equal(commonEntity("VENDTABLE", list).name, "EVendorsV2");
  for (const [t, l] of [["CustTable", list], ["constructor", list], ["VendTable", null], ["", list]]) assert.equal(commonEntity(t, l), null);
});
