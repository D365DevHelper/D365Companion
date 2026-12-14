import { test } from "node:test";
import assert from "node:assert/strict";
import { scanMetadata, listEntities, entityFields } from "../../src/shared/meta.js";
import { openCache, cachedEntities, cachedFields } from "../../src/shared/metacache.js";
import { ODataError } from "../../src/shared/odata.js";

const env = { id: "e1", origin: "http://uat.fno.localhost:4300" };
const enc = new TextEncoder();
const NS = "Microsoft.Dynamics.DataEntities";
const SMALL = `<?xml version="1.0" encoding="utf-8"?><!-- <EntityType Name="Ghost"> --><edmx:Edmx Version="4.0" xmlns:edmx="x"><edmx:DataServices>
<Schema Namespace="${NS}" xmlns="http://docs.oasis-open.org/odata/ns/edm">
<EnumType Name="NoYes"><Member Name="No" Value="0"/><Member Name="Yes" Value="1"/></EnumType>
<ComplexType Name="Skip"><Property Name="Nope" Type="Edm.String"/></ComplexType>
<EntityType Name="Vendor"><Key><PropertyRef Name="VendorAccount"/><PropertyRef Name="dataAreaId"/></Key>
<Property Name="VendorAccount" Type="Edm.String" Nullable="false"/><Property Name="dataAreaId" Type="Edm.String" Nullable="false"/>
<Property Name="Hold" Type="${NS}.NoYes"/><Property Name="Name" Type="Edm.String" DefaultValue="a > b &amp; c"/>
<NavigationProperty Name="Nav" Type="${NS}.Other"/></EntityType>
<EntityType Name="Other"><Key><PropertyRef Name="Id"/></Key><Property Name="Id" Type="Edm.Int64" Nullable="false"/></EntityType>
<EntityType Name="Unexposed"><Key><PropertyRef Name="Id"/></Key><Property Name="Id" Type="Edm.Int64"/></EntityType>
<EntityContainer Name="C"><EntitySet Name="Vendors" EntityType="${NS}.Vendor"/><EntitySet Name="Others" EntityType="${NS}.Other"/></EntityContainer>
</Schema></edmx:DataServices></edmx:Edmx>`;

const chunked = (text, size) => {
  const bytes = enc.encode(text); let i = 0;
  return { async read() { if (i >= bytes.length) return { done: true }; const v = bytes.subarray(i, i += size); return { value: v, done: false }; } };
};

test("scanMetadata: listing keeps names only, drops types without a set", async () => {
  const r = await scanMetadata(chunked(SMALL, 64));
  assert.deepEqual(r.entities.map((e) => [e.publicEntityName, e.publicCollectionName, e.fields]), [["Vendor", "Vendors", undefined], ["Other", "Others", undefined]]);
  assert.deepEqual(r.enums, { NoYes: ["No", "Yes"] });
});

test("scanMetadata: fields, keys, mandatory, enums, entities, quoted > in attributes; every chunk size", async () => {
  const want = ["Vendor"];
  const base = await scanMetadata(chunked(SMALL, 1 << 20), { wanted: want });
  const f = base.entities[0].fields;
  assert.deepEqual(f.map((x) => x.name), ["VendorAccount", "dataAreaId", "Hold", "Name"]); // no Nav, no ComplexType, no Ghost
  assert.deepEqual(f.map((x) => x.key), [true, true, false, false]);
  assert.deepEqual(f.map((x) => x.mandatory), [true, true, false, false]);
  assert.equal(f[2].enumType, "NoYes");
  assert.equal(f[0].enumType, "");
  assert.equal(base.entities[1].fields, undefined);
  for (const size of [1, 2, 3, 5, 7, 13, 100]) assert.deepEqual(await scanMetadata(chunked(SMALL, size), { wanted: want }), base, `chunk ${size}`);
});

test("scanMetadata: multi-byte characters split across chunks", async () => {
  const xml = `<S><EntityType Name="Caf\u00e9\u20ac"><Property Name="N\u00e4me" Type="Edm.String"/></EntityType><EntitySet Name="Cafes" EntityType="x.Caf\u00e9\u20ac"/></S>`;
  const r = await scanMetadata(chunked(xml, 1), { wanted: ["caf\u00e9\u20ac"] });
  assert.equal(r.entities[0].publicEntityName, "Caf\u00e9\u20ac");
  assert.equal(r.entities[0].fields[0].name, "N\u00e4me");
});

test("scanMetadata: progress by bytes and cancel", async () => {
  const seen = [];
  await scanMetadata(chunked(SMALL, 200), { onProgress: (b) => seen.push(b) });
  assert.ok(seen.length > 3 && seen.at(-1) === enc.encode(SMALL).length);
  const ac = new AbortController(); let cancelled = false;
  const rd = chunked(SMALL, 50); rd.cancel = async () => { cancelled = true; };
  await assert.rejects(scanMetadata(rd, { signal: ac.signal, onProgress: () => ac.abort() }), { name: "AbortError" });
  assert.ok(cancelled);
});

// ---- 60 MB synthetic $metadata, generated lazily (never held whole) ----
function bigReader(targetBytes) {
  let sent = 0, n = 0, stage = 0; const sets = [];
  const type = (i) => {
    const props = []; for (let p = 0; p < 40; p++) props.push(`<Property Name="Field${p}_${i}" Type="${p % 9 === 0 ? `${NS}.NoYes` : "Edm.String"}" Nullable="${p % 5 ? "true" : "false"}"/>`);
    return `<EntityType Name="Ent${i}"><Key><PropertyRef Name="Field1_${i}"/></Key>${props.join("")}<NavigationProperty Name="N" Type="${NS}.Ent0"/></EntityType>`;
  };
  return {
    async read() {
      if (stage === 0) { stage = 1; return piece(`<?xml version="1.0"?><edmx:Edmx><edmx:DataServices><Schema Namespace="${NS}"><EnumType Name="NoYes"><Member Name="No"/><Member Name="Yes"/></EnumType>`); }
      if (stage === 1) {
        if (sent < targetBytes) { let s = ""; for (let k = 0; k < 40; k++) { s += type(n); sets.push(n++); } return piece(s); }
        stage = 2; return piece(`<EntityContainer Name="C">${sets.map((i) => `<EntitySet Name="Ents${i}" EntityType="${NS}.Ent${i}"/>`).join("")}</EntityContainer></Schema></edmx:DataServices></edmx:Edmx>`);
      }
      return { done: true };
    },
    get count() { return n; },
  };
  function piece(s) { const v = enc.encode(s); sent += v.length; return { value: v, done: false }; }
}

test("scanMetadata: 60 MB synthetic $metadata streams in time and bounded memory", async () => {
  const rd = bigReader(60 * 1024 * 1024);
  let peak = 0, bytes = 0;
  global.gc?.();
  const base = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const r = await scanMetadata(rd, { wanted: ["Ent7", "Ent2000"], onProgress: (b) => { bytes = b; if ((b & 0xfffff) < 20000 || b < 4e6) peak = Math.max(peak, process.memoryUsage().heapUsed); } });
  const secs = (performance.now() - t0) / 1000;
  peak = Math.max(peak, process.memoryUsage().heapUsed);
  assert.ok(bytes >= 60 * 1024 * 1024, "bytes " + bytes);
  assert.equal(r.entities.length, rd.count);
  assert.ok(rd.count > 2000);
  const e7 = r.entities.find((e) => e.publicEntityName === "Ent7");
  assert.equal(e7.fields.length, 40);
  assert.equal(e7.fields.find((f) => f.key).name, "Field1_7");
  assert.equal(e7.fields[0].enumType, "NoYes");
  assert.equal(r.entities.find((e) => e.publicEntityName === "Ent8").fields, undefined);
  console.log(`# 60 MB scan: ${secs.toFixed(1)} s, ${rd.count} entities, heap growth ${((peak - base) / 1048576).toFixed(0)} MB`);
  assert.ok(secs < 15, `scan took ${secs}s`);
  assert.ok(peak - base < 150 * 1048576, `heap grew ${(peak - base) / 1048576} MB`);
});

// ---- listEntities / entityFields ----
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
function server(routes) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); const path = new URL(url).pathname + new URL(url).search; for (const [rx, h] of routes) if (rx.test(decodeURIComponent(path))) return h(path); return new Response("", { status: 404 }); };
  f.calls = calls; return f;
}
const xml = () => new Response(chunkStream(SMALL), { status: 200 });
function chunkStream(text) { const b = enc.encode(text); return new ReadableStream({ start(c) { for (let i = 0; i < b.length; i += 97) c.enqueue(b.subarray(i, i + 97)); c.close(); } }); }

test("listEntities: fast path, only entities with a public collection", async () => {
  const f = server([[/\/Metadata\/DataEntities$/, () => json({ value: [{ Name: "VendorEntity", PublicEntityName: "Vendor", PublicCollectionName: "Vendors" }, { Name: "Internal", PublicEntityName: "", PublicCollectionName: "" }] })]]);
  const l = await listEntities(env, { fetchImpl: f });
  assert.deepEqual(l, [{ name: "VendorEntity", publicEntityName: "Vendor", publicCollectionName: "Vendors" }]);
  assert.equal(f.calls.length, 1);
  assert.ok(f.calls.every((c) => c.init.method === "GET"));
});

test("listEntities: falls back to the streaming $metadata scan on 404", async () => {
  const f = server([[/\/data\/\$metadata$/, xml]]);
  const l = await listEntities(env, { fetchImpl: f });
  assert.deepEqual(l.map((e) => e.publicCollectionName), ["Others", "Vendors"]);
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every((c) => c.init.method === "GET" && c.init.credentials === "include"));
});

test("listEntities: signed out is not retried on the other path", async () => {
  const f = server([[/./, () => new Response("", { status: 401 })]]);
  await assert.rejects(listEntities(env, { fetchImpl: f }), (e) => e instanceof ODataError && e.kind === "signed_out");
  assert.equal(f.calls.length, 1);
});

test("entityFields: fast path and quote escaping in the path", async () => {
  const f = server([[/PublicEntities\('Vendor'\)$/, () => json({ Name: "Vendor", EntitySetName: "Vendors", Properties: [{ Name: "A", TypeName: "Edm.String", IsKey: true, IsMandatory: true }, { Name: "H", TypeName: `${NS}.NoYes`, IsKey: false, IsMandatory: false }] })]]);
  const r = await entityFields(env, { name: "VendorEntity", publicEntityName: "Vendor", publicCollectionName: "Vendors" }, { fetchImpl: f });
  assert.equal(r.fields[0].key, true); assert.equal(r.fields[1].enumType, "NoYes"); assert.equal(r.publicCollectionName, "Vendors");
  await entityFields(env, "O'Brien", { fetchImpl: f }).catch(() => {});
  assert.ok(f.calls.some((c) => /PublicEntities\('O''Brien'\)/.test(decodeURIComponent(c.url))));
});

test("entityFields: falls back to scan; unknown entity is a server error", async () => {
  const f = server([[/\/data\/\$metadata$/, xml]]);
  const r = await entityFields(env, "Vendor", { fetchImpl: f });
  assert.deepEqual(r.fields.map((x) => x.name), ["VendorAccount", "dataAreaId", "Hold", "Name"]);
  assert.equal(r.publicCollectionName, "Vendors");
  await assert.rejects(entityFields(env, "Nope", { fetchImpl: server([[/\/data\/\$metadata$/, xml]]) }), (e) => e.kind === "server");
});

// ---- metacache against a minimal in-memory IndexedDB ----
function fakeIdb() {
  const stores = {};
  const req = (fn) => { const r = {}; queueMicrotask(() => { try { r.result = fn(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } }); return r; };
  const db = {
    objectStoreNames: { contains: (n) => n in stores },
    createObjectStore: (n) => { stores[n] = new Map(); },
    transaction(names) {
      const tx = {};
      const os = (n) => ({ get: (k) => req(() => stores[n].get(k)), put: (v, k) => req(() => stores[n].set(k, structuredClone(v))), delete: (k) => req(() => stores[n].delete(k)), getAllKeys: () => req(() => [...stores[n].keys()]) });
      tx.objectStore = os;
      setTimeout(() => tx.oncomplete?.(), 5);
      return tx;
    },
    close() {},
  };
  return { open() { const r = {}; queueMicrotask(() => { r.result = db; r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; } };
}

test("metacache: read once per env, refresh only on request", async () => {
  const cache = await openCache(fakeIdb());
  let loads = 0;
  const load = async () => { loads++; return [{ publicEntityName: "Vendor" }]; };
  assert.equal((await cachedEntities(cache, env, load)).length, 1);
  await cachedEntities(cache, env, load);
  assert.equal(loads, 1);
  let fl = 0;
  const ent = { publicEntityName: "Vendor" };
  await cachedFields(cache, env, ent, async () => { fl++; return { fields: [1] }; });
  assert.deepEqual((await cachedFields(cache, env, ent, async () => { fl++; return {}; })).fields, [1]);
  assert.equal(fl, 1);
  await cachedEntities(cache, env, load, true);
  assert.equal(loads, 2);
  assert.equal(await cache.getFields(env.id, "Vendor"), undefined, "refresh drops field lists of that env");
  await cache.putCatalog({ tables: [] }); assert.deepEqual((await cache.getCatalog()).tables, []);
  await cache.putGuides({ n: 1 }); assert.equal((await cache.getGuides()).n, 1);
});
