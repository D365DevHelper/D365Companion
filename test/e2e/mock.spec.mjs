// Proves the mock F&O server + bridge, and that the extension service worker starts. Run: node --test test/e2e/mock.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { startMock, PORT, entities } from '../mock/server.mjs';
import { BRIDGE_PORT, BRIDGE_TOKEN } from '../mock/bridge.mjs';
import { EXT_DIR, launch, playwrightAvailable } from './harness.mjs';

let mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.stop(); });

// Node's fetch forbids setting Host; use http.request against 127.0.0.1 with an explicit Host header.
const get = (host, path, { cookie, port = PORT, headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path, headers: { host: `${host}:${port}`, ...(cookie ? { cookie } : {}), ...headers } }, (res) => {
    let body = ''; res.on('data', (c) => (body += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body) }));
  });
  req.on('error', reject); req.end();
});
const UAT = 'uat.fno.localhost';
const session = async (host) => (await get(host, '/')).headers['set-cookie'][0].split(';')[0];
const firstEntity = () => entities.find((e) => !e.forbidden && !e.count && e.rows?.length);

test('three hosts serve an F&O-shaped page and set a session cookie', async () => {
  for (const h of ['dev', 'uat', 'prod']) {
    const r = await get(`${h}.fno.localhost`, '/?cmp=USMF&mi=PurchTable');
    assert.equal(r.status, 200);
    assert.match(r.headers['set-cookie'][0], /fno_session=.*SameSite=Lax; HttpOnly/);
    assert.match(r.body, /data-dyn-form-name=/);
    assert.match(r.body, /data-dyn-controlname=/);
  }
  const t = await get(UAT, '/?mi=PurchTable');
  assert.match(t.body, /Vendor account/);
  assert.match(t.body, /data-dyn-controlname="PurchTable_OrderAccount"/);
});

test('401 without the session cookie, 200 after visiting a page, 401 after /signout', async () => {
  const e = firstEntity().publicCollectionName;
  assert.equal((await get(UAT, `/data/${e}?$top=1`)).status, 401);
  const c = await session(UAT);
  assert.equal((await get(UAT, `/data/${e}?$top=1`, { cookie: c })).status, 200);
  const so = await get(UAT, '/signout', { cookie: c });
  assert.match(so.headers['set-cookie'][0], /Max-Age=0/);
});

test('paging: $top/$skip and @odata.nextLink on the 25,000-row wide entity', async () => {
  const c = await session(UAT);
  const p1 = (await get(UAT, '/data/WideDemoEntities?$top=200&$select=Id', { cookie: c })).json();
  assert.equal(p1.value.length, 200); assert.equal(p1['@odata.nextLink'], undefined);
  const big = (await get(UAT, '/data/WideDemoEntities?$select=Id', { cookie: c })).json();
  assert.equal(big.value.length, 1000);
  const u = new URL(big['@odata.nextLink']);
  const p2 = (await get(u.hostname, u.pathname + u.search, { cookie: c })).json();
  assert.equal(p2.value[0].Id, 1001);
  assert.equal(Number((await get(UAT, '/data/WideDemoEntities/$count', { cookie: c })).body), 25000);
  const wide = (await get(UAT, '/data/WideDemoEntities?$top=1', { cookie: c })).json().value[0];
  assert.equal(Object.keys(wide).length, 321);
});

test('$filter, $select, $count, cross-company and 403', async () => {
  const c = await session(UAT), e = entities.find((x) => x.rows?.length && x.dataAreaScoped);
  const key = e.fields.find((f) => f.key && !/^dataareaid$/i.test(f.name)).name, coll = e.publicCollectionName;
  const q = (s) => get(UAT, `/data/${coll}?${s}`, { cookie: c }).then((r) => ({ ...r, v: r.status === 200 ? r.json().value : null }));
  const def = await q('');
  assert.ok(def.v.every((r) => r.DataAreaId === 'USMF'), 'default company is USMF');
  const all = await q('cross-company=true');
  assert.ok(new Set(all.v.map((r) => r.DataAreaId)).size > 1, 'cross-company returns several companies');
  const sample = all.v[0][key];
  const f = await q(`cross-company=true&$filter=${encodeURIComponent(`${key} eq '${String(sample).replace(/'/g, "''")}'`)}&$select=${key}`);
  assert.ok(f.v.length >= 1 && f.v.every((r) => Object.keys(r).join() === key));
  const w = await q(`cross-company=true&$filter=${encodeURIComponent(`${key} eq '*'`)}&$top=3`);
  assert.equal(w.v.length, Math.min(3, all.v.length), "'*x*' wildcard form works");
  assert.equal((await q('$select=NoSuchField')).status, 400);
  assert.equal((await get(UAT, `/data/${coll}/$count?cross-company=true`, { cookie: c })).body, String(entities.find((x) => x === e).rows.length));
  const forbidden = entities.find((x) => x.forbidden);
  if (forbidden) assert.equal((await get(UAT, `/data/${forbidden.publicCollectionName}`, { cookie: c })).status, 403);
});

test('$metadata, /Metadata APIs, and ?nometa=1 on dev', async () => {
  const c = await session('dev.fno.localhost');
  const x = await get('dev.fno.localhost', '/data/$metadata', { cookie: c });
  assert.equal(x.status, 200);
  assert.match(x.body, /<EntityType Name=/); assert.match(x.body, /<Key><PropertyRef/); assert.match(x.body, /<EntitySet Name="WideDemoEntities"/);
  const de = await get('dev.fno.localhost', '/Metadata/DataEntities', { cookie: c });
  assert.ok(de.json().value.length >= 13);
  const pe = await get('dev.fno.localhost', "/Metadata/PublicEntities('WideDemo')", { cookie: c });
  assert.equal(pe.json().Properties.length, 321);
  assert.equal((await get('dev.fno.localhost', '/Metadata/DataEntities?nometa=1', { cookie: c })).status, 404);
  assert.equal((await get('dev.fno.localhost', "/Metadata/PublicEntities('WideDemo')?nometa=1", { cookie: c })).status, 404);
  assert.equal((await get('uat.fno.localhost', '/data/$metadata')).status, 401);
});

test('prod rows differ from UAT (prodChanges)', async () => {
  const coll = entities.find((x) => x.prodChanges?.length).publicCollectionName;
  const [u, p] = await Promise.all(['uat', 'prod'].map(async (h) => get(`${h}.fno.localhost`, `/data/${coll}?cross-company=true&$top=3`, { cookie: await session(`${h}.fno.localhost`) }).then((r) => r.json().value)));
  assert.notDeepEqual(u, p);
});

test('prod adds latency', async () => {
  const c = await session('prod.fno.localhost'), t = Date.now();
  await get('prod.fno.localhost', '/data/WideDemoEntities?$top=1', { cookie: c });
  assert.ok(Date.now() - t >= 280);
});

test('bridge: token, Host, extension Origin, pinning, no CORS headers', async () => {
  const ok = { authorization: `Bearer ${BRIDGE_TOKEN}`, origin: 'chrome-extension://abcdefghijklmnop' };
  const b = (path, headers, host = '127.0.0.1') => get(host, path, { port: BRIDGE_PORT, headers });
  assert.equal((await b('/v1/status', {})).status, 401);
  assert.equal((await b('/v1/status', { ...ok, authorization: 'Bearer nope' })).status, 401);
  assert.equal((await b('/v1/status', { ...ok, origin: 'https://evil.example' })).status, 401);
  assert.equal((await b('/v1/status', ok, 'localhost')).status, 401, 'Host must be 127.0.0.1:<port>');
  const s = await b('/v1/status', ok);
  assert.equal(s.status, 200); assert.equal(s.json().bridge, 1);
  assert.equal(s.headers['access-control-allow-origin'], undefined);
  assert.equal((await b('/v1/status', { ...ok, origin: 'chrome-extension://other' })).status, 401, 'origin pinned by first success');
  assert.ok(Array.isArray((await b('/v1/catalog', ok)).json().tables));
  assert.ok((await b('/v1/guides', ok)).json().processes);
  mock.bridge.revoke();
  assert.equal((await b('/v1/status', ok)).status, 401);
});

test('extension service worker starts with dist/test loaded', async (t) => {
  if (!existsSync(join(EXT_DIR, 'manifest.json'))) return t.skip('dist/test missing: node tools/pack.mjs test');
  if (!(await playwrightAvailable())) return t.skip('playwright-core not installed');
  const h = await launch({ mock: false });
  try {
    assert.match(h.extId, /^[a-p]{32}$/);
    assert.match(h.worker.url(), /background\.js$/);
    const page = await h.fnoTab('uat', 'PurchTable');
    assert.match(await page.title(), /UAT/);
  } finally { await h.close(); }
});
