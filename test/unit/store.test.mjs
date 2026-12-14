import test from "node:test";
import assert from "node:assert/strict";

import { fakeIdb } from "./fake-idb.mjs";
globalThis.indexedDB = fakeIdb();
const mem = {};
globalThis.chrome = { storage: { local: {
  get: async (k) => (typeof k === "string" ? { [k]: mem[k] } : { ...mem }),
  set: async (o) => Object.assign(mem, o),
  remove: async (k) => { delete mem[k]; },
}, onChanged: { addListener() {}, removeListener() {} } } };
const { loadDoc, saveDoc, updateDoc, exportDoc, addRecent, getRecent, setPairing, getPairing, clearPairing } = await import("../../src/shared/store.js");

test("loadDoc gives defaults, updateDoc persists, bad docs are refused", async () => {
  assert.equal((await loadDoc()).companion, 1);
  await updateDoc((d) => { d.environments.push({ id: "e1", name: "Dev", kind: "dev", origin: "https://a.b" }); });
  assert.equal((await loadDoc()).environments[0].short, "Dev");
  await assert.rejects(() => saveDoc({ companion: 1, environments: [{ id: "x" }], routes: { id: "root", type: "folder", children: [] } }), /Invalid settings/);
});
test("recent keeps 30 newest, unique by target; export has no pairing", async () => {
  for (let i = 0; i < 35; i++) await addRecent("e1", { name: "n" + i, target: { kind: "mi", name: "M" + i } });
  await addRecent("e1", { name: "again", target: { kind: "mi", name: "M5" } });
  const r = await getRecent("e1");
  assert.equal(r.length, 30);
  assert.equal(r[0].name, "again");
  await setPairing({ port: 43650, token: "SECRET" });
  assert.equal((await getPairing()).port, 43650);
  assert.ok(!(await exportDoc()).json.includes("SECRET"));
  assert.ok(!JSON.stringify(mem).includes("SECRET"), "the pairing code is not in storage.local (content scripts can read that)");
});
test("export leaves the icon choice out; the stored document keeps it", async () => {
  await updateDoc((d) => { d.settings = { ...d.settings, iconClick: "panel" }; });
  assert.equal(JSON.parse((await exportDoc()).json).settings.iconClick, undefined);
  assert.equal((await loadDoc()).settings.iconClick, "panel");
  await updateDoc((d) => { d.settings = { ...d.settings, iconClick: "popup" }; });
});
test("a pairing left in storage.local by an older build is moved out of it; unpair removes it", async () => {
  await clearPairing();
  mem.pairing = { port: 1, token: "OLD" };
  assert.equal((await getPairing()).token, "OLD");
  assert.equal("pairing" in mem, false);
  await clearPairing();
  assert.equal(await getPairing(), undefined);
});
