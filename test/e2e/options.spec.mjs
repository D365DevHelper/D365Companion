// Options tab (screen 3.4). Run: node tools/pack.mjs test && node --test test/e2e/options.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, playwrightAvailable } from './harness.mjs';

const ok = await playwrightAvailable();
const U = (n) => `http://${n}.fno.localhost:4300`;
let h, p;
const rows = () => p.locator('.env');
const names = () => p.locator('.env .c-name').evaluateAll((els) => els.map((e) => e.value));
const add = async (url) => { await p.fill('#env-url', url); await p.press('#env-url', 'Enter'); };

before(async () => { if (!ok) return; h = await launch({ mock: false }); p = await h.options(); });
after(async () => { await h?.close(); });

test('first run: empty state, URL box focused', { skip: !ok }, async () => {
  await p.waitForFunction(() => document.activeElement.id === 'env-url');
  assert.match(await p.locator('#env-empty').innerText(), /No environments yet/);
  assert.equal(await p.locator('#slot-pairing').count(), 1);
  assert.equal(await p.locator('#env-empty').evaluate((e) => getComputedStyle(e).borderTopWidth), '0px', 'no empty bordered box');
  assert.equal(await p.locator('#shortcut-note').count(), 0, 'the old one-line note is gone');
  assert.match(await p.locator('#shortcuts h2').innerText(), /Toolbar icon and shortcuts/);
  assert.equal(await p.locator('#devsuite summary').innerText(), 'D365 Suite app: not paired');
  assert.equal(await p.locator('#devsuite').evaluate((d) => d.open), false);
  assert.match(await p.locator('#slot-pairing > :first-child').textContent(), /not released yet/);
  assert.match(await p.locator('#links-note').innerText(), /edited in the side panel/);
});

test('first import on empty storage: one Import button; an empty file is refused', { skip: !ok }, async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'cmp-')), 'first.json');
  writeFileSync(file, '{"companion":1}');
  await p.setInputFiles('#import-file', file);
  await p.waitForFunction(() => /no environments and no links/.test(document.querySelector('#transfer-msg').textContent));
  writeFileSync(file, JSON.stringify({ companion: 1, environments: [{ id: 'x1', name: 'Other', short: 'OTH', kind: 'test', origin: U('test') }] }));
  await p.setInputFiles('#import-file', file);
  await p.waitForSelector('#import-first');
  assert.equal(await p.locator('#import-folder-btn, #import-replace').count(), 0);
  await p.click('#import-cancel');
});

test('add by Enter: name, short and kind guessed; bad and duplicate input explained', { skip: !ok }, async () => {
  await add('not a url');
  assert.match(await p.locator('#add-error').innerText(), /https address/);
  await add(U('dev'));
  await add(U('uat'));
  await add(U('prod'));
  assert.deepEqual(await names(), ['DEV', 'UAT', 'PROD']);
  await add(U('uat'));
  assert.match(await p.locator('#add-error').innerText(), /already/);
  assert.equal(await p.locator('#perm-note').count(), 0, 'granted: no refusal note');
  const kinds = await p.locator('.env select.c-kind').evaluateAll((els) => els.map((e) => e.value));
  assert.equal(kinds.length, 3);
});

test('edit in the row persists; kind change recolours; PROD is marked', { skip: !ok }, async () => {
  const r = rows().nth(2);
  await r.locator('input.c-name').fill('Production');
  await r.locator('input.c-short').fill('PROD');
  await r.locator('select.c-kind').selectOption('prod');
  assert.equal(await r.locator('.dot.prod').count(), 1);
  assert.equal(await r.locator('.prod-word').innerText(), 'PRODUCTION');
  await r.locator('button[aria-label^="Details"]').click();
  await rows().nth(2).locator('input[aria-label="Default company"]').fill('usmf');
  await rows().nth(2).locator('input[aria-label="Expected companies"]').fill('usmf, usrt');
  await rows().nth(2).locator('input[aria-label="Expected companies"]').blur();
  await p.reload();
  const e = await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.environments);
  assert.equal(e[2].name, 'Production'); assert.equal(e[2].kind, 'prod'); assert.equal(e[2].defaultCompany, 'USMF');
  assert.deepEqual(e[2].expectedCompanies, ['USMF', 'USRT']);
  assert.deepEqual(e.map((x) => x.order), [1, 2, 3]);
});

test('reorder with Alt+Arrow and by drag', { skip: !ok }, async () => {
  await rows().nth(2).locator('.grip').focus();
  await p.keyboard.press('Alt+ArrowUp');
  assert.deepEqual(await names(), ['DEV', 'Production', 'UAT']);
  await rows().nth(0).locator('.grip').dragTo(rows().nth(2).locator('.env-main'));
  const after = await names();
  assert.notDeepEqual(after, ['DEV', 'Production', 'UAT'], 'drag changed the order');
  await p.reload();
  assert.deepEqual(await names(), after, 'order persisted');
  const orders = await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.environments.map((e) => e.order).sort());
  assert.deepEqual(orders, [1, 2, 3]);
});

test('export: file name carries prod; import replace and add-as-folder', { skip: !ok }, async () => {
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export-btn')]);
  assert.match(dl.suggestedFilename(), /^companion-settings-PROD\.json$/);
  const file = join(mkdtempSync(join(tmpdir(), 'cmp-')), 'in.json');
  const body = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.equal(body.environments.length, 3);
  assert.equal(JSON.stringify(body).includes('token'), false);

  // environments but no links yet: "Add links" at the root under the file's headings, no folder
  const mine = join(mkdtempSync(join(tmpdir(), 'cmp-')), 'links.json');
  writeFileSync(mine, JSON.stringify({ companion: 1, environments: [{ ...body.environments[0], id: 'dup', name: 'Theirs' }], routes: { id: 'root', type: 'folder', name: '', children: [
    { id: 'f1', type: 'folder', name: 'Procurement', children: [{ id: 'r0', type: 'route', name: 'PO', target: { kind: 'mi', name: 'PurchTable' } }] }] } }));
  await p.setInputFiles('#import-file', mine);
  await p.waitForSelector('#import-add');
  assert.equal(await p.locator('#import-add').innerText(), 'Add links');
  assert.equal(await p.locator('#import-folder-btn, #import-folder').count(), 0);
  assert.equal(await p.locator('#import-replace').count(), 1);
  await p.click('#import-add');
  await p.waitForFunction(() => document.querySelector('#transfer-msg').textContent === 'Added 1 link.');
  const added = await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc);
  assert.deepEqual(added.routes.children.map((c) => c.name), ['Procurement']);
  assert.deepEqual(added.environments.map((e) => e.name), body.environments.map((e) => e.name));

  // add-as-folder: one new env, one route, env referenced in onlyEnvs follows the map
  const inc = { companion: 1, environments: [{ id: 'x1', name: 'Other', short: 'OTH', kind: 'test', origin: U('test') }, { ...body.environments[0], id: 'dup' }],
    routes: { id: 'root', type: 'folder', name: '', children: [{ id: 'r1', type: 'route', name: 'PR', target: { kind: 'mi', name: 'PurchReqTable' }, onlyEnvs: ['dup', 'x1'], overrides: {} }] } };
  writeFileSync(file, JSON.stringify(inc));
  await p.setInputFiles('#import-file', file);
  await p.waitForSelector('#import-panel:not(.hidden)');
  assert.match(await p.locator('#import-panel').innerText(), /2 environments, 1 link/);
  await p.fill('#import-folder', 'From file');
  await p.click('#import-folder-btn');
  await p.waitForFunction(() => document.querySelectorAll('.env').length === 4);
  const d = await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc);
  assert.equal(d.environments.length, 4);
  const f = d.routes.children.find((c) => c.name === 'From file');
  const dev = d.environments.find((e) => e.origin === body.environments[0].origin);
  assert.deepEqual(f.children[0].onlyEnvs, [dev.id, d.environments.find((e) => e.origin === U('test')).id]);

  // the same file again adds nothing
  await p.setInputFiles('#import-file', file);
  await p.waitForSelector('#import-panel:not(.hidden)');
  await p.click('#import-folder-btn');
  await p.waitForFunction(() => /Nothing new/.test(document.querySelector('#transfer-msg').textContent));
  assert.deepEqual(await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc), d);

  // replace asks first, naming what is lost
  writeFileSync(file, JSON.stringify({ companion: 1, environments: [inc.environments[0]], routes: inc.routes }));
  await p.setInputFiles('#import-file', file);
  await p.waitForSelector('#import-panel:not(.hidden)');
  await p.click('#import-replace');
  assert.equal(await p.locator('#import-confirm').innerText(), 'Replace your 4 environments and 2 links?');
  assert.equal(await rows().count(), 4, 'nothing replaced yet');
  await p.click('#import-replace-yes');
  await p.waitForFunction(() => document.querySelectorAll('.env').length === 1);
  assert.deepEqual(await names(), ['Other']);

  // rejected files change nothing and say why
  writeFileSync(file, '{"hello":1}');
  await p.setInputFiles('#import-file', file);
  await p.waitForFunction(() => /not a Companion settings file/.test(document.querySelector('#transfer-msg').textContent));
  assert.equal(await rows().count(), 1);
});

test('permission refused: row kept with Not allowed yet and Allow', { skip: !ok }, async () => {
  await p.evaluate(() => { chrome.permissions.request = async () => false; });
  await add(U('dev'));
  await p.waitForFunction(() => document.querySelectorAll('.env').length === 2);
  const r = rows().filter({ hasText: 'Not allowed yet' });
  assert.equal(await r.count(), 1);
  assert.equal(await p.locator('#perm-note').count(), 1);
  await p.evaluate(() => { chrome.permissions.request = async () => true; });
  await r.locator('a.allow').click();
  await p.waitForFunction(() => !document.querySelector('#perm-note'));
  assert.equal(await p.locator('.env', { hasText: 'Not allowed yet' }).count(), 0);
});

test('remove asks once, then drops the env and its route references', { skip: !ok }, async () => {
  await p.evaluate(async () => {
    const { doc } = await chrome.storage.local.get('doc');
    const id = doc.environments[1].id;
    doc.routes.children[0] = { ...doc.routes.children[0], onlyEnvs: [id, doc.environments[0].id], overrides: { [id]: { hidden: true } } };
    await chrome.storage.local.set({ doc });
  });
  const removedId = await p.evaluate(async () => {
    const { doc } = await chrome.storage.local.get('doc');
    const id = doc.environments[1].id, { openCache } = await import(chrome.runtime.getURL('src/shared/metacache.js'));
    const c = await openCache();
    await c.putEntities(id, [{ name: 'X' }]); await c.putFields(id, 'X', { fields: [] }); await c.putEntities('keep-me', [{ name: 'Y' }]);
    c.close();
    return id;
  });
  await p.reload();
  const before = await rows().count();
  await rows().nth(1).locator('button.del').click();
  assert.match(await p.locator('.env-confirm').innerText(), /site permission/);
  await p.locator('.env-confirm >> text=Keep').click();
  assert.equal(await rows().count(), before);
  await rows().nth(1).locator('button.del').click();
  await p.click('.confirm-remove');
  await p.waitForFunction((n) => document.querySelectorAll('.env').length === n, before - 1);
  const d = await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc);
  assert.equal(d.environments.length, before - 1);
  assert.deepEqual(d.environments.map((e) => e.order), d.environments.map((_, i) => i + 1));
  assert.equal(JSON.stringify(d.routes).includes('"hidden":true'), false);
  const cached = await p.evaluate(async (id) => {
    const { openCache } = await import(chrome.runtime.getURL('src/shared/metacache.js'));
    const c = await openCache();
    try { return [await c.getEntities(id), await c.getFields(id, 'X'), !!(await c.getEntities('keep-me'))]; } finally { c.close(); }
  }, removedId);
  assert.deepEqual(cached, [undefined, undefined, true], 'its cached metadata went with it; other environments keep theirs');
});

test('dark theme renders (screenshots for review)', { skip: !ok }, async () => {
  await p.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await p.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(27, 27, 26)');
  await p.emulateMedia({ colorScheme: 'light' });
});

test('import merges into the stored document, also while a row has focus', { skip: !ok }, async () => {
  await rows().nth(0).locator('input.c-name').focus();
  await p.evaluate(async () => {
    const { doc } = await chrome.storage.local.get('doc');
    doc.routes.children = [{ id: 'kept', type: 'route', name: 'Added in the panel', target: { kind: 'mi', name: 'CustTable' } }];
    await chrome.storage.local.set({ doc });
  });
  const file = join(mkdtempSync(join(tmpdir(), 'cmp-')), 'add.json');
  writeFileSync(file, JSON.stringify({ companion: 1, routes: { id: 'root', type: 'folder', name: '', children: [{ id: 'n1', type: 'route', name: 'From file', target: { kind: 'mi', name: 'VendTable' } }] } }));
  await p.setInputFiles('#import-file', file);
  await p.click('#import-folder-btn');
  await p.waitForFunction(() => /Added 1 link/.test(document.querySelector('#transfer-msg').textContent));
  const d = await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc);
  assert.deepEqual(d.routes.children.map((c) => c.name), ['Added in the panel', 'Imported']);
});

test('an unanswered permission question still saves the row, with its company', { skip: !ok }, async () => {
  await p.evaluate(() => { chrome.permissions.request = () => new Promise(() => {}); });
  await add('https://pending.example.com/?cmp=usmf&mi=PurchReqTable');
  await p.locator('.env', { hasText: 'pending.example.com' }).locator('a.allow').waitFor();
  const e = await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.environments.at(-1));
  assert.equal(e.defaultCompany, 'USMF');
  await p.reload();
});

test('a tab already open gets the strip when its environment is added', { skip: !ok }, async () => {
  const origin = 'http://late.fno.localhost:4399'; // served by the route below: no server listens
  const tab = await h.context.newPage();
  await tab.route(origin + '/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>late</title><p>F&O</p>' }));
  await tab.goto(origin + '/?cmp=USMF');
  assert.equal(await tab.locator('d365c-overlay').count(), 0);
  await add(origin);
  await tab.locator('d365c-overlay').waitFor({ state: 'attached' });
  assert.equal(await tab.locator('d365c-overlay').count(), 1);
  await tab.close();
});

test('an unknown host asks about production until a kind is set; the address stays readable', { skip: !ok }, async () => {
  await add('https://erp.example.com');
  const r = p.locator('.env', { hasText: 'erp.example.com' });
  await r.locator('.kind-note').waitFor();
  for (const [width, colorScheme] of [[600, 'light'], [600, 'dark'], [1280, 'light'], [1280, 'dark']]) {
    await p.setViewportSize({ width, height: 800 });
    await p.emulateMedia({ colorScheme });
    const cut = await p.locator('.env .c-addr').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().width < 100).length);
    assert.equal(cut, 0, `address cut at ${width} ${colorScheme}`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/options-${width}-${colorScheme}.png`, fullPage: true });
  }
  await p.emulateMedia({ colorScheme: 'light' });
  await r.locator('select.c-kind').selectOption('test');
  await r.locator('.kind-note').waitFor({ state: 'detached' });
  await r.locator('select.c-kind').selectOption('other');
  assert.equal(await p.locator('.kind-note').count(), 0, 'kept as Other on purpose: not asked again');
  await add('https://erp2.example.com');
  await p.locator('.kind-note').waitFor();
  await p.reload();
  await rows().first().waitFor();
  assert.equal(await p.locator('.kind-note').count(), 0, 'only for the row just added in this page');
});
