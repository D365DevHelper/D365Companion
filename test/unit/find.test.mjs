import test from "node:test";
import assert from "node:assert/strict";
import { findPlan, runFind } from "../../src/viewer/find.js";

const F = (name, key = false, type = "Edm.String", enumType = "") => ({ name, key, type, enumType });
const fields = [F("dataAreaId", true), F("InventoryLotId", true), F("LineNumber", true, "Edm.Int64"), F("Status", false, "X", "X"), F("ItemName"), F("SalesOrderNumber"), F("Notes")];
const names = (l) => l.map((c) => c.field);

test("findPlan: keys (text first), then number-like before name-like fields; never company, enums or notes", () => {
  const p = findPlan(fields, "12");
  assert.deepEqual([names(p.keys), names(p.others), p.loose], [["InventoryLotId", "LineNumber"], ["SalesOrderNumber", "ItemName"], []]);
  const q = findPlan(fields, "SO-001");
  assert.deepEqual([names(q.keys), names(q.loose)], [["InventoryLotId"], ["InventoryLotId"]], "a number key does not take text");
  assert.deepEqual(findPlan(fields, "SO-*").loose, []);
});

test("runFind: first hit in order; a refused field is skipped; companies last; fatal errors and all-failed are thrown", async () => {
  const plan = findPlan(fields, "SO-001"), seen = [];
  const by = (fn) => async (c, all) => { seen.push(c.field + c.op + all); return fn(c, all); };
  const hit = await runFind(plan, by((c) => { if (c.field === "InventoryLotId") throw new Error("not filterable"); return c.field === "SalesOrderNumber"; }), true);
  assert.deepEqual([hit.clause.field, hit.all], ["SalesOrderNumber", false]);
  const far = await runFind(plan, by((c, all) => all), true);
  assert.deepEqual([far.clause.field, far.all], ["InventoryLotId", true]);
  assert.equal(await runFind(plan, by((c, all) => all), false), null);
  await assert.rejects(runFind(plan, async () => { throw Object.assign(new Error("x"), { kind: "signed_out" }); }, true), /x/);
  await assert.rejects(runFind(plan, async () => { throw new Error("broken entity"); }, true), /broken/);
});
