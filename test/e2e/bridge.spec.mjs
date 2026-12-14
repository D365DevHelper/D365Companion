// Bridge pairing, cached catalog and guides, catalog file, bookmark import (T9).
// Uses its own mock ports (4310 / 4375), so it does not collide with the specs that need 4300/4365. node tools/pack.mjs test && node --test test/e2e/bridge.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, playwrightAvailable } from './harness.mjs';
import { startMock } from '../mock/server.mjs';
import { fromChromeFile } from '../../src/options/bookmarks.js';

const ok = await playwrightAvailable();
let h, p, mocks;
const bridge = () => mocks.bridge;
const ext = (path, fn, arg) => p.evaluate(async ([path, fn, arg]) => (await import(chrome.runtime.getURL(path)))[fn](arg), [path, fn, arg]);
const summary = () => p.locator('#devsuite summary').innerText();
const open = async () => { if (!(await p.locator('#devsuite').evaluate((d) => d.open))) await p.click('#devsuite summary'); };
const reopen = async () => { await p.reload(); await open(); };
const pairWith = async (code) => { await p.fill('#pair-code', code); await p.click('#pair-btn'); };

before(async () => { if (!ok) return; mocks = await startMock({ port: 4310, bridgePort: 4375 }); h = await launch({ mock: false }); p = await h.options(); });
after(async () => { await h?.close(); await mocks?.stop(); });

test('off by default: nothing is sent to the bridge until the user pairs', { skip: !ok }, async () => {
  await open();
  assert.equal(await summary(), 'D365 Suite app: not paired');
  assert.match(await p.locator('#pair-info').innerText(), /No catalog yet/);
  assert.match(await p.locator('#pair-info').innerText(), /Guides: 46 processes \(bundled snapshot\)/);
  assert.equal(bridge().calls.length, 0);
});

test('a malformed code is explained and nothing is called', { skip: !ok }, async () => {
  await pairWith('hello');
  assert.match(await p.locator('#pair-error').innerText(), /not a pairing code/);
  assert.equal(bridge().calls.length, 0);
});

test('pair: status, catalog and guides are read and cached; only the token is stored', { skip: !ok }, async () => {
  await pairWith(bridge().code);
  await p.waitForFunction(() => document.querySelector('#devsuite summary').textContent === 'D365 Suite app: paired');
  assert.equal(await summary(), 'D365 Suite app: paired');
  const info = await p.locator('#pair-info').innerText();
  assert.match(info, /Paired on port 4375/);
  assert.match(info, /Catalog: [\d,]+ tables, [\d,]+ entities, [\d,]+ menu items, read \d{4}-\d\d-\d\d \(from D365 Suite app\)/);
  assert.match(info, /Guides: 1 processes \(from D365 Suite app/);
  assert.deepEqual(bridge().calls.map((c) => c.path), ['/v1/status', '/v1/status', '/v1/catalog', '/v1/guides'].slice(0, bridge().calls.length));
  assert.ok(bridge().calls.some((c) => c.path === '/v1/catalog') && bridge().calls.some((c) => c.path === '/v1/guides'));
  const store = await p.evaluate(() => chrome.storage.local.get(null));
  assert.ok(Object.keys(store).every((k) => k === 'doc'), 'storage.local (readable by content scripts) holds the document only: ' + Object.keys(store));
  const pairing = await ext('src/shared/store.js', 'getPairing');
  assert.deepEqual(Object.keys(pairing).sort(), ['pairedAt', 'port', 'token']);
  assert.ok(!JSON.stringify(store).includes(pairing.token), 'the token is not in storage.local or the exported document');
  assert.equal(await p.locator('#pair-code').isVisible(), false);
});

test('the catalog is searchable from the cache, entities of a table ranked', { skip: !ok }, async () => {
  const tables = await ext('src/shared/catalog.js', 'tablesFor', 'PurchReq');
  assert.ok(tables.some((t) => t.name === 'PurchReqTable'));
  const ents = await ext('src/shared/catalog.js', 'entitiesOfTable', 'PurchReqTable');
  assert.ok(ents.length >= 2);
  assert.ok(ents.every((e, i) => i === 0 || ents[i - 1].root >= e.root || ents[i - 1].mapped >= e.mapped));
  assert.equal(ents[0].mapped, Math.max(...ents.map((e) => e.mapped)));
  assert.ok((await ext('src/shared/catalog.js', 'menuItems', 'PurchReq')).length >= 1);
  const g = await ext('src/shared/catalog.js', 'getGuides');
  assert.equal(g.stamp, 'mock-guides#1'); assert.equal(g.source, 'bridge');
});

test('status, open and explain work while paired', { skip: !ok }, async () => {
  const st = await ext('src/shared/bridge.js', 'status');
  assert.equal(st.app, 'd365-suite'); assert.equal(st.bridge, 1);
  assert.equal(await p.evaluate(async () => (await import(chrome.runtime.getURL('src/shared/bridge.js'))).openInApp({ kind: 'table', name: 'PurchReqTable' })), true);
  assert.match(await p.evaluate(async () => (await import(chrome.runtime.getURL('src/shared/bridge.js'))).explain({ form: 'PurchTable', menuItem: 'PurchTable' })), /mock explanation/);
  assert.equal(bridge().calls.at(-1).path, '/v1/explain');
});

test('revoked in the app: Refresh says so; unpair and pair again with the new code', { skip: !ok }, async () => {
  bridge().revoke();
  await p.click('#pair-refresh');
  await p.waitForFunction(() => /refused this code/.test(document.querySelector('#pair-error').textContent));
  await p.click('#pair-unpair');
  await p.waitForFunction(() => document.querySelector('#devsuite summary').textContent === 'D365 Suite app: not paired');
  assert.equal(await ext('src/shared/store.js', 'getPairing'), undefined);
  assert.match(await p.locator('#pair-info').innerText(), /Catalog: [\d,]+ tables/, 'the cached catalog is kept');
  await pairWith(bridge().code);
  await p.waitForFunction(() => document.querySelector('#devsuite summary').textContent === 'D365 Suite app: paired');
});

test('app closed: cached catalog and guides still used, Refresh says it is not running, open returns false', { skip: !ok }, async () => {
  await bridge().stop();
  await reopen();
  await p.waitForFunction(() => /not running/.test(document.querySelector('#devsuite summary').textContent));
  await p.waitForFunction(() => /still used/.test(document.querySelector('#pair-info').textContent));
  assert.ok((await ext('src/shared/catalog.js', 'tablesFor', 'VendT')).length >= 1);
  assert.equal((await ext('src/shared/catalog.js', 'getGuides')).stamp, 'mock-guides#1');
  assert.equal(await ext('src/shared/bridge.js', 'status'), null);
  assert.equal(await p.evaluate(async () => (await import(chrome.runtime.getURL('src/shared/bridge.js'))).openInApp({ kind: 'table', name: 'X' })), false);
  await p.click('#pair-refresh');
  await p.waitForFunction(() => /The D365 Suite app is not running\./.test(document.querySelector('#pair-error').textContent));
});

test('catalog file: loads without the app and replaces the cached catalog', { skip: !ok }, async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'companion-cat-')), 'companion-catalog.json');
  writeFileSync(f, JSON.stringify({ stamp: 'file#1', tables: [{ name: 'FileTable', label: null, fields: 3 }], entities: [{ name: 'FileEntity', publicEntityName: 'FileEntity', publicCollectionName: 'FileEntities', label: null, rootTable: 'FileTable', tables: [{ name: 'FileTable', mapped: 3 }] }], menuItems: [] }));
  await p.setInputFiles('#catalog-file', f);
  await p.waitForFunction(() => /Catalog: 1 tables, 1 entities/.test(document.querySelector('#catalog-msg').textContent));
  assert.match(await p.locator('#catalog-msg').innerText(), /from a file/);
  assert.deepEqual((await ext('src/shared/catalog.js', 'tablesFor', 'file')).map((t) => t.name), ['FileTable']);
  assert.deepEqual((await ext('src/shared/catalog.js', 'entitiesOfTable', 'FileTable')).map((e) => e.name), ['FileEntity']);
  const bad = join(mkdtempSync(join(tmpdir(), 'companion-cat-')), 'bad.json');
  writeFileSync(bad, '{"tables":[]}');
  await p.setInputFiles('#catalog-file', bad);
  await p.waitForFunction(() => /menuItems|entities/.test(document.querySelector('#catalog-msg').textContent));
  assert.equal((await ext('src/shared/catalog.js', 'tablesFor', 'file')).length, 1, 'a bad file leaves the cache alone');
});

test('T9: import bookmarks.json: 3 environments, 10 folded pages, then each page opens in all three', { skip: !ok }, async () => {
  const tree = fromChromeFile(JSON.parse(readFileSync(new URL('../mock/data/bookmarks.json', import.meta.url), 'utf8')));
  await p.evaluate((tree) => {
    const x = globalThis.browser ?? chrome; // the same object shared/api.js uses
    const request = x.permissions.request.bind(x.permissions);
    x.permissions.request = (q) => (q.permissions?.includes('bookmarks') ? Promise.resolve(true) : request(q));
    Object.defineProperty(x, 'bookmarks', { value: { getTree: async () => [tree] }, configurable: true });
  }, tree);
  await p.click('#bm-btn');
  await p.waitForSelector('#bm-table', { timeout: 5000 }).catch(async (e) => { throw new Error(e.message + ' | ' + await p.locator('#bm-msg').innerText()); });
  assert.equal(await p.locator('#bm-folder option').count(), 4);
  assert.equal(await p.locator('#bm-table tbody tr').count(), 10);
  assert.match(await p.locator('#bm-envs').innerText(), /3 new environments: DEV, UAT, PROD/);
  assert.match(await p.locator('#bm-table tbody tr').first().innerText(), /DEV, UAT, PROD/);
  assert.equal(await p.locator('#bm-import').innerText(), 'Import 10 pages');
  assert.equal((await p.evaluate(() => chrome.storage.local.get('doc'))).doc?.environments?.length ?? 0, 0, 'nothing stored before Import');
  await p.click('#bm-import');
  await p.waitForFunction(() => /Imported 10 pages and 3 new environments/.test(document.querySelector('#bm-msg').textContent));
  await p.waitForFunction(() => document.querySelectorAll('.env').length === 3);
  const opened = await p.evaluate(async () => {
    const { loadDoc } = await import(chrome.runtime.getURL('src/shared/store.js'));
    const { flatten } = await import(chrome.runtime.getURL('src/shared/routes.js'));
    const { resolveRoute } = await import(chrome.runtime.getURL('src/shared/url.js'));
    const d = await loadDoc();
    const routes = flatten(d.routes).map((x) => x.route);
    return { routes: routes.length, envs: d.environments.map((e) => e.short), perEnv: d.environments.map((e) => routes.filter((r) => resolveRoute(r, e)).length) };
  });
  assert.deepEqual(opened, { routes: 10, envs: ['DEV', 'UAT', 'PROD'], perEnv: [10, 10, 10] });
});
