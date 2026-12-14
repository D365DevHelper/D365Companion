import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuery, score, searchRoutes, searchNames, buildResults, looksAot, splitFind, KIND_TAG, tagOf, targetKey } from "../../src/shared/search.js";
import { sections, headings, headingId, routeFromUrl } from "../../src/panel/tree.js";
import { pageKey } from "../../src/panel/go-edit.js";
import { flatten } from "../../src/shared/routes.js";
import { sampleDoc } from "./fixtures.mjs";

const flat = flatten(sampleDoc().routes);

test("parseQuery prefixes", () => {
  assert.deepEqual(parseQuery("t:PurchReq"), { kind: "table", text: "PurchReq" });
  assert.deepEqual(parseQuery("mi: x"), { kind: "form", text: "x" });
  assert.deepEqual(parseQuery("f:x"), { kind: "form", text: "x" });
  assert.deepEqual(parseQuery("c:Foo"), { kind: "class", text: "Foo" });
  assert.deepEqual(parseQuery("e:a b"), { kind: "entity", text: "a b" });
  assert.deepEqual(parseQuery("purch req"), { kind: null, text: "purch req" });
  assert.deepEqual(parseQuery("tx:foo"), { kind: null, text: "tx:foo" });
});

test("score ranks exact > prefix > word > substring", () => {
  const s = (n) => score(n, "req");
  assert.equal(score("req", "req"), 100);
  assert.ok(s("requisition") > s("Purch req") && s("Purch req") > s("Prereq") && s("Prereq") > 0);
  assert.equal(score("abc", "zz"), 0);
  assert.ok(score("All purchase requisitions", "purchase req") > 0);
  assert.ok(score("a purchase b requisitions", "req purch") > 0);
});

test("searchRoutes matches name, tags, target and path; kind filter", () => {
  assert.equal(searchRoutes(flat, "purchreq")[0].route.id, "r2");
  assert.deepEqual(searchRoutes(flat, "pr").map((h) => h.route.id).slice(0, 1), ["r1"]); // tag
  assert.deepEqual(searchRoutes(flat, "", "table").map((h) => h.route.id), ["r2"]);
  assert.deepEqual(searchRoutes(flat, "zzzz"), []);
  assert.equal(searchRoutes(flat, "azure")[0].route.id, "r3");
});

test("searchNames accepts strings and objects", () => {
  assert.deepEqual(searchNames(["CustTable", { name: "PurchReqTable" }, "VendTable"], "purchreq").map((x) => x.name), ["PurchReqTable"]);
});

const shape = (r) => r.groups.map((g) => [g.id, g.items.map((i) => `${i.route.name}|${KIND_TAG[i.route.target.kind]}`)]);
const top = (r) => shape(r).find(([id]) => id === "top")?.[1] ?? [];

test("looksAot: AOT names yes, ordinary words no", () => {
  for (const s of ["PurchTable", "purchtable", "VendTrans", "HcmWorker", "CustInvoiceJour", "Purch_Req", "DMFEntity"]) assert.ok(looksAot(s), s);
  for (const s of ["vendor", "Vendor", "table", "purchase order", "pr"]) assert.ok(!looksAot(s), s);
});

const blk = (r) => (r.groups.find((g) => g.id === "open")?.items ?? []).map((i) => `${i.dest}|${i.route.name}|${i.desc}${i.certain === undefined ? "" : "|" + i.certain}`);
const catalogSrc = { flat: [], haveCatalog: true, tables: [{ name: "PurchTable" }, { name: "PurchTableHistory" }], menuItems: [{ name: "PurchTable", label: "Purchase order" }, { name: "PurchTableListPage", label: "All purchase orders" }] };

test("an AOT name opens as one block after the saved link: Form, Table data, Table browser", () => {
  const r = buildResults("PurchTable", { flat: [] });
  assert.deepEqual(r.groups.map((g) => [g.id, g.label]), [["open", "Open PurchTable"]]);
  assert.deepEqual(blk(r), ["form|PurchTable|by menu item name|null", "data|PurchTable|choose an entity", "browser|PurchTable|in F&O"]);
  assert.deepEqual(r.groups[0].items.map((i) => i.route.target), [{ kind: "mi", name: "PurchTable" }, { kind: "table", name: "PurchTable" }, { kind: "table", name: "PurchTable", via: "browser" }]);
  assert.deepEqual(r.groups[0].items.map((i) => tagOf(i.route.target)), ["Form", "Table", "Table browser"]);
});

test("catalog: the form row shows the label; Forms and Tables keep only what the block does not say", () => {
  const r = buildResults("purchtable", catalogSrc);
  assert.deepEqual(blk(r), ["form|PurchTable|Purchase order|true", "data|PurchTable|choose an entity", "browser|PurchTable|in F&O"]);
  assert.deepEqual(shape(r).filter(([id]) => id !== "open"), [["tables", ["PurchTableHistory|Table"]], ["forms", ["PurchTableListPage|Form"]]]);
  assert.equal(blk(buildResults("PurchTable", { ...catalogSrc, menuItems: [{ name: "PurchTable" }] }))[0], "form|PurchTable||true", "no label: empty text");
});

test("catalog without a menu item of that name: the form row goes last and says so; without the table: no table rows", () => {
  const noMi = { ...catalogSrc, menuItems: [{ name: "PurchTableListPage" }] };
  assert.deepEqual(blk(buildResults("PurchTable", noMi)), ["data|PurchTable|choose an entity", "browser|PurchTable|in F&O", "form|PurchTable|no menu item with this name|false"]);
  assert.deepEqual(blk(buildResults("PurchTable", { ...catalogSrc, tables: [{ name: "CustTable" }] })), ["form|PurchTable|Purchase order|true"]);
  assert.deepEqual(blk(buildResults("PurchTable", { ...catalogSrc, haveCatalog: false, tables: [], menuItems: [] })).map((x) => x.split("|")[0]), ["form", "data", "browser"]);
});

const grp = (r, id) => (r.groups.find((g) => g.id === id)?.items ?? []).map((i) => `${i.dest}|${i.route.name}|${i.desc}`);

test("a name the loaded catalog lacks: no block; one row after the real hits, \"Not in the catalog\"", () => {
  const r = buildResults("ConNewForm", { ...catalogSrc, menuItems: [{ name: "ConNewFormDetails" }], tables: [] });
  assert.deepEqual(r.groups.map((g) => g.id), ["forms", "notin"], "the real hit first, the guess last; no Open block");
  assert.equal(r.groups.at(-1).label, "Not in the catalog");
  assert.deepEqual(grp(r, "notin"), ["form|ConNewForm|open ConNewForm by menu item name anyway"]);
  assert.equal(buildResults("f:ConNewForm", { ...catalogSrc, menuItems: [{ name: "ConNewFormDetails" }] }).groups.at(-1).id, "notin", "f: keeps the row too");
  const none = buildResults("hello", catalogSrc);
  assert.equal(none.total, 0);
  assert.deepEqual(none.groups.map((g) => g.id), ["notin"], "alone: the only row");
  assert.deepEqual(grp(buildResults("t:CustTable", catalogSrc), "notin"), ["data|CustTable|choose an entity", "browser|CustTable|in F&O"], "t: offers the two table rows");
  assert.deepEqual(grp(buildResults("CustTable", catalogSrc), "open"), [], "no block");
  assert.deepEqual(blk(buildResults("PurchTab", { ...catalogSrc, menuItems: [] })), [], "no Open block for a name that is only a prefix");
});

test("a catalog with the table but no such menu item: Form last, never dropped", () => {
  const r = buildResults("PurchTable", { ...catalogSrc, menuItems: [] });
  assert.deepEqual(blk(r), ["data|PurchTable|choose an entity", "browser|PurchTable|in F&O", "form|PurchTable|no menu item with this name|false"]);
  assert.equal(r.groups.some((g) => g.id === "notin"), false);
  const t = buildResults("PurchTable", { flat: [], haveCatalog: true, haveMenuItems: false, tables: [{ name: "PurchTable" }], menuItems: [] });
  assert.equal(blk(t)[0].split("|")[0], "form", "a catalog without menu items cannot say the form is missing");
});

test("the browser row names the environment, PROD included; Forms rows carry the label", () => {
  assert.equal(grp(buildResults("PurchTable", catalogSrc, { envName: "UAT" }), "open")[2], "browser|PurchTable|in UAT");
  const p = buildResults("PurchTable", catalogSrc, { envName: "PROD", prod: true }).groups.find((g) => g.id === "open").items[2];
  assert.deepEqual([p.desc, p.prod], ["in PROD", true]);
  assert.deepEqual(buildResults("purchtable", catalogSrc).groups.find((g) => g.id === "forms").items.map((i) => i.label), ["All purchase orders"]);
});

test("a plain saved link that opens what a block row opens is not listed again; one with a filter stays", () => {
  const link = (id, name, target, extra = {}) => ({ route: { id, name, target, tags: [], onlyEnvs: null, overrides: {}, params: {}, ...extra }, path: [] });
  const plain = buildResults("PurchTable", { ...catalogSrc, flat: [link("a", "Purchase order", { kind: "mi", name: "PurchTable" }), link("b", "PO browser", { kind: "table", name: "PurchTable", via: "browser" })] });
  assert.deepEqual(plain.groups.map((g) => g.id), ["open", "tables", "forms"], "no Saved group");
  const kept = buildResults("PurchTable", { ...catalogSrc, flat: [link("c", "PO open", { kind: "mi", name: "PurchTable" }, { q: "PurchId=1" }), link("d", "PO table", { kind: "table", name: "PurchTable" }, { onlyEnvs: ["e-dev"] })] });
  assert.deepEqual(kept.groups.find((g) => g.id === "saved").items.map((i) => i.route.id), ["c", "d"]);
});

test("routeFromUrl: the F&O table browser is saved as a table browser link, told apart from the plain table link", () => {
  const r = routeFromUrl("https://uat.example.com/?cmp=USMF&mi=SysTableBrowser&tableName=PurchTable");
  assert.deepEqual(r.target, { kind: "table", name: "PurchTable", via: "browser" });
  assert.equal(tagOf(r.target), "Table browser");
  assert.notEqual(pageKey(r), pageKey({ ...r, target: { kind: "table", name: "PurchTable" } }));
  assert.equal(pageKey(r), pageKey(routeFromUrl("https://uat.example.com/?cmp=USMF&mi=SysTableBrowser&tableName=PurchTable")), "saving it twice is caught");
});

test("the usual entity names itself on the data row", () => {
  const r = buildResults("PurchTable", { ...catalogSrc, usual: { name: "PurchaseOrderHeaderV2Entity", why: "picked" } });
  assert.equal(blk(r)[1], "data|PurchTable|through PurchaseOrderHeaderV2Entity");
});

test("saved links come after nothing but the exact-name one; it leads the block", () => {
  assert.deepEqual(shape(buildResults("PurchReq", { flat })).slice(0, 2).map(([id]) => id), ["open", "saved"]);
  const r = buildResults("PurchReqTable", { flat });
  assert.deepEqual(r.groups.map((g) => g.id), ["top", "open", "saved"].filter((id) => id !== "saved" || r.groups.some((g) => g.id === "saved")));
  assert.deepEqual(top(r), ["PurchReqTable|Table"], "the saved link of that name leads");
  assert.deepEqual(blk(r).map((x) => x.split("|")[0]), ["form", "browser"], "its data row is the saved link, not said twice");
  const own = [{ route: { id: "x", name: "PurchTable", target: { kind: "mi", name: "PurchTable" }, tags: [], onlyEnvs: null, overrides: {}, params: {} }, path: [] }];
  const o = buildResults("purchtable", { flat: own });
  assert.equal(o.groups[0].items[0].route.id, "x");
  assert.deepEqual(blk(o).map((x) => x.split("|")[0]), ["data", "browser"]);
  assert.equal(o.groups.length, 2);
});

test("prefixes narrow the block; e: and c: stay plain offers", () => {
  assert.deepEqual(blk(buildResults("t:PurchTable", { flat: [] })).map((x) => x.split("|")[0]), ["data", "browser"]);
  assert.deepEqual(blk(buildResults("f:PurchTable", { flat: [] })).map((x) => x.split("|")[0]), ["form"]);
  assert.deepEqual(top(buildResults("e:Foo", { flat })), ["Foo|Entity"]);
  assert.deepEqual(top(buildResults("e:VendVendor", { flat: [], entities: ["VendVendorV2Entity"] })), [], "a partial entity name with hits is not offered as an entity");
  const r = buildResults("t:purch", { flat, tables: ["PurchTable"], menuItems: ["PurchTable"] });
  assert.deepEqual(r.groups.map((g) => g.id), ["saved", "tables"]);
});

test("targetKey tells the table browser from the viewer", () => {
  assert.notEqual(targetKey({ kind: "table", name: "T" }), targetKey({ kind: "table", name: "T", via: "browser" }));
  assert.equal(targetKey({ kind: "mi", name: "T" }), targetKey({ kind: "form", name: "t" }));
  assert.equal(tagOf({ kind: "table", name: "T", via: "browser" }), "Table browser");
  assert.equal(tagOf({ kind: "table", name: "T" }), "Table");
});

test("groups, de-duplicates, caps at 50 with a more count", () => {
  const tables = Array.from({ length: 120 }, (_, i) => "PurchReqTbl" + i);
  const r = buildResults("purchreq", { flat, tables, entities: ["PurchReqEntity"], menuItems: ["PurchReqListPage"] }, { envName: "UAT" });
  assert.deepEqual(r.groups.map((g) => g.id), ["saved", "tables", "entities", "forms"]);
  assert.equal(r.groups[1].items.length, 50);
  assert.equal(r.groups[1].more, 70);
  assert.equal(r.groups[2].label, "Entities (UAT)");
});

test("no hits and no catalog: any single word opens as Form and Table; several words offer nothing", () => {
  const none = buildResults("nothingnamed", { flat });
  assert.equal(none.total, 0);
  assert.deepEqual(blk(none).map((x) => x.split("|")[0]), ["form", "data", "browser"]);
  assert.deepEqual(buildResults("two words", { flat }).groups, []);
  assert.deepEqual(buildResults("", { flat: [] }).groups, []);
});

test("class runner is not offered when disallowed", () => {
  assert.deepEqual(buildResults("c:Foo", { flat }, { allowClass: false }).groups, []);
  assert.deepEqual(top(buildResults("c:Foo", { flat })), ["Foo|Class"]);
});

test("sections: loose links first, then one heading per folder path; folders without links of their own get none", () => {
  const root = sampleDoc().routes;
  const got = sections(root).map((s) => [s.label, s.routes.map((r) => r.id)]);
  assert.deepEqual(got.flatMap(([, ids]) => ids).sort(), flatten(root).map((f) => f.route.id).sort(), "every link, once");
  for (const [label] of got) assert.ok(label === "" || !/^\/|\/$/.test(label));
  const deep = { id: "root", type: "folder", name: "", children: [
    { id: "a", type: "folder", name: "A", children: [{ id: "b", type: "folder", name: "B", children: [{ id: "r1", type: "route" }] }] },
    { id: "r0", type: "route" }, { id: "e", type: "folder", name: "Empty", children: [] },
  ] };
  assert.deepEqual(sections(deep).map((s) => s.label), ["", "A / B"]);
  assert.deepEqual(headings(deep).map((x) => x.label), ["No heading", "A", "A / B", "Empty"]);
  assert.equal(headingId(deep, { name: "a / b" }), "b", "a known heading is reused");
  assert.equal(headingId(deep, { id: null }), null);
  const made = headingId(deep, { name: "New one" });
  assert.equal(deep.children.at(-1).id, made);
});

test("a saved link to a form the catalog lacks is never hidden or outranked by a guess row", () => {
  const link = (id, name, target) => ({ route: { id, name, target, tags: [], onlyEnvs: null, overrides: {}, params: {} }, path: [] });
  const mine = [link("m", "My form", { kind: "mi", name: "ConNewForm" })], cat = { ...catalogSrc, menuItems: [{ name: "ConNewFormDetails" }], tables: [] };
  for (const q of ["ConNewForm", "f:ConNewForm"]) {
    const r = buildResults(q, { ...cat, flat: mine });
    assert.deepEqual(r.groups.map((g) => g.id), ["saved", "forms"], q);
    assert.equal(r.groups[0].items[0].route.id, "m");
  }
  const vend = buildResults("VendTable", { ...catalogSrc, flat: [link("v", "Vendor", { kind: "mi", name: "VendTable" })] });
  assert.deepEqual(vend.groups.map((g) => g.id), ["saved"], "no guess rows beside the saved link");
  const noMi = buildResults("PurchTable", { ...catalogSrc, menuItems: [], flat: [link("p", "PO", { kind: "mi", name: "PurchTable" })] });
  assert.deepEqual(noMi.groups.map((g) => g.id), ["open", "saved", "tables"]);
  assert.deepEqual(blk(noMi).map((x) => x.split("|")[0]), ["data", "browser"], "the saved link is the form; no \"no menu item\" row");
});

test("a name and a key value: one Find row for a table or an entity", () => {
  assert.deepEqual(splitFind("PurchTable PO-00123"), { name: "PurchTable", value: "PO-00123" });
  assert.deepEqual(splitFind(" CustTable  Contoso Ltd "), { name: "CustTable", value: "Contoso Ltd" });
  for (const q of ["PurchTable", "PurchTable ", "", "a b", "PO-1 PurchTable"]) assert.equal(splitFind(q), null, q);

  const none = { flat: [], tables: [], entities: [], menuItems: [], haveCatalog: false };
  const r = buildResults("purchtable PO-00123", { ...none, usual: { name: "HeadEntity" } });
  assert.deepEqual(r.groups.map((g) => [g.id, g.label]), [["find", "Find PO-00123 in purchtable"]]);
  const it = r.groups[0].items[0];
  assert.deepEqual([it.route.target, it.route.find, it.dest, it.desc], [{ kind: "table", name: "purchtable" }, "PO-00123", "data", "through HeadEntity"]);

  const cat = { ...none, tables: [{ name: "PurchTable" }], entities: [{ name: "VendV2", publicCollectionName: "VendorsV2" }], haveCatalog: true };
  assert.equal(buildResults("purchtable x", cat).groups[0].items[0].route.target.name, "PurchTable", "the catalog's spelling");
  assert.deepEqual(buildResults("vendorsv2 V1", cat).groups[0].items[0].route.target, { kind: "entity", name: "VendV2" });
  assert.equal(buildResults("e:Foo 1", none).groups[0].items[0].dest, "entity");
  assert.equal(buildResults("t:foo 1", none).groups[0].items[0].dest, "data");
  for (const [q, src] of [["something one", cat], ["purch orders", none], ["purchase order 5", none], ["https://x.y/1", none], ["c:PurchTable 1", none]]) assert.ok(!buildResults(q, src).groups.some((g) => g.id === "find"), q);

  for (const [q, src] of [["MyCustomTable 1", cat], ["inventdim ABC_1", none], ["f:PurchTable 1", none]]) assert.equal(buildResults(q, src).groups[0]?.id, "find", q);
  for (const q of ["PurchTable: PO-1", "PurchTable=PO-1", "PurchTable, PO-1", 'PurchTable "PO-1"']) assert.deepEqual(splitFind(q), { name: "PurchTable", value: "PO-1" }, q);

  const link = { route: { id: "s", name: "PurchTable list", target: { kind: "mi", name: "X" }, tags: [] }, path: [] };
  assert.deepEqual(buildResults("purchtable li", { ...none, flat: [link] }).groups.map((g) => g.id), ["saved"], "plain words that match something are a search");
});
