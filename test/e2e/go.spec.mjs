// WP1: side panel mode "Go" (plan 3.1) + T1, T2 (first click), T6-setup. Run: node tools/pack.mjs test && node --test test/e2e/go.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, playwrightAvailable } from './harness.mjs';
import { PORT } from '../mock/server.mjs';

const ok = await playwrightAvailable();
const sample = JSON.parse(readFileSync(new URL('../../examples/routes.sample.json', import.meta.url), 'utf8').replaceAll(':4300', ':' + PORT));
const route = (id, name, target, extra = {}) => ({ id, type: 'route', name, target, company: null, params: {}, q: null, tags: [], onlyEnvs: null, overrides: {}, ...extra });
const doc = (routes = [], envs = sample.environments) => ({
  companion: 1, environments: envs, settings: { pageSize: 200, pinnedEnvs: 4 },
  routes: { id: 'root', type: 'folder', name: '', children: routes },
});
const TREE = [
  { id: 'f1', type: 'folder', name: 'Procurement', children: [
    route('r1', 'Purchase order', { kind: 'mi', name: 'PurchTable' }),
    route('r2', 'Requisition by id (DEV only)', { kind: 'table', name: 'PurchReqTable' }, { onlyEnvs: ['e-dev'] }),
    route('r3', 'Class demo', { kind: 'class', name: 'SysDemo' }),
  ] },
  route('r4', 'Vendor', { kind: 'mi', name: 'VendTable' }, { overrides: { 'e-prod': { target: { kind: 'mi', name: 'VendTableV2' } } } }),
];

let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);

/** Fresh panel page with `d` stored. pin = an F&O Page whose tab is treated as the active one. */
async function panel(d, { pin, scheme } = {}) {
  // Seeded through the worker: a throwaway panel page could write its `ui` back after the clear.
  await h.worker.evaluate(async (x) => { await chrome.storage.local.clear(); await chrome.storage.session?.clear(); await chrome.storage.local.set({ doc: x }); }, d);
  const p = await h.context.newPage();
  let q = '';
  if (pin) {
    const u = pin.url();
    const id = await h.worker.evaluate(async (u0) => (await chrome.tabs.query({})).find((x) => x.url === u0).id, u);
    q = '?tab=' + id;
  }
  await p.goto(h.extUrl('src/panel/panel.html') + q);
  if (scheme) await p.emulateMedia({ colorScheme: scheme });
  await p.waitForSelector('#env-bar .bar-head');
  return p;
}
const row = (p, text) => p.locator('.item', { hasText: text }).first();
const pick = (p, name) => p.locator('.envbtn', { hasText: name }).click();
const selected = (p) => p.locator('.envbtn[aria-pressed="true"]').innerText();
const why = async (p, text) => (await row(p, text).locator('.why').allInnerTexts())[0] ?? '';
const menuItems = async (p, text) => { await row(p, text).click({ button: 'right' }); const all = await p.locator('.menu button').allInnerTexts(); await p.keyboard.press('Escape'); return all.filter((x) => x.startsWith('Open in')); };
const newPage = (fn) => Promise.all([h.context.waitForEvent('page'), fn()]).then(([pg]) => pg);

t('no environment: first-run state, no search box', async () => {
  const p = await panel(doc([], []));
  assert.match(await p.locator('.list').innerText(), /Add an environment to start\./);
  assert.doesNotMatch(await p.locator('.list').innerText(), /Or open your F&O page/, 'no hint when the tab is not a readable web page');
  assert.equal(await p.getByRole('button', { name: 'Open Options' }).count(), 1);
  assert.equal(await p.locator('.search').isVisible(), false);
  assert.equal(await p.getByRole('button', { name: 'Add this site' }).count(), 0, 'not offered on a non-F&O tab');
  await p.close();
});

t('first run: the Add this site hint shows only when the tab address is a readable web page', async () => {
  const web = await h.context.newPage();
  await web.goto(`http://127.0.0.1:${PORT}/board`);
  const p = await panel(doc([], []), { pin: web });
  await p.locator('.list', { hasText: 'Or open your F&O page and click Add this site here.' }).waitFor();
  await Promise.all([p.close(), web.close()]);
});

t('Add this site on an F&O tab adds the environment', async () => {
  const f = await h.fnoTab('uat', 'PurchTable');
  const p = await panel(doc([], []), { pin: f });
  await p.getByRole('button', { name: 'Add this site' }).click();
  await p.waitForSelector('.envbtn');
  assert.match(await p.locator('#env-bar').innerText(), /UAT/);
  await p.close(); await f.close();
});

t('environments but empty tree: one muted line', async () => {
  const p = await panel(doc([]));
  assert.match(await p.locator('.list').innerText(), /No pages yet\. Add this page \(\+\), or import bookmarks in Options\./);
  await p.close();
});

t('populated: search focused, selector on one row, first row high, no env buttons on rows, one kind tag per row', async () => {
  const p = await panel(doc(TREE));
  assert.equal(await p.evaluate(() => document.activeElement.id), 'go-search');
  assert.match(await p.locator('#env-bar').innerText(), /Open links in/);
  assert.deepEqual(await p.locator('.envbtn').allInnerTexts(), ['DEV', 'UAT', 'PROD']);
  assert.equal(new Set(await p.locator('.envbtn').evaluateAll((l) => l.map((e) => e.offsetTop))).size, 1);
  assert.equal(await selected(p), 'DEV', 'first non-production env by default');
  assert.match(await p.locator('.envbtn').first().getAttribute('title'), /Alt\+1/);
  assert.ok((await p.locator('.list .item').first().boundingBox()).y < 150);
  assert.equal(await p.locator('.list button:not(.row-more)').count(), 0);
  assert.deepEqual(await p.locator('.list .item .kind').allInnerTexts(), ['Form', 'Form', 'Table', 'Class'], 'loose links first, then the folder');
  assert.deepEqual(await p.locator('.list .heading').allInnerTexts(), ['Procurement']);
  assert.equal(await p.locator('.list [aria-expanded]').count(), 0, 'nothing collapses');
  await p.close();
});

t('8 environments wrap onto rows at 360 px, all shown', async () => {
  const names = ['Development', 'Build', 'Test', 'Integration', 'Training', 'Acceptance', 'Pre-production', 'Production'];
  const envs = names.map((n, i) => ({ ...sample.environments[0], id: 'e' + i, name: n, short: 'E' + i, order: i, origin: `http://e${i}.fno.localhost:${PORT}` }));
  const p = await panel(doc(TREE, envs));
  await p.setViewportSize({ width: 360, height: 800 });
  assert.deepEqual(await p.locator('.envbtn').allInnerTexts(), names);
  assert.ok(new Set(await p.locator('.envbtn').evaluateAll((l) => l.map((e) => e.offsetTop))).size > 1);
  assert.equal(await p.evaluate(() => document.querySelector('.envs').scrollWidth <= document.querySelector('.envs').clientWidth), true);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 360);
  await p.close();
});

t('selection is sticky: stored, and does not follow the active tab', async () => {
  const f = await h.fnoTab('uat', 'VendTable');
  const p = await panel(doc(TREE), { pin: f });
  assert.equal(await selected(p), 'DEV');
  await pick(p, 'PROD');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'go-search');
  await f.goto(f.url().replace('VendTable', 'CustTable'));
  await p.reload(); await p.waitForSelector('.item');
  assert.equal(await selected(p), 'PROD');
  await Promise.all([p.close(), f.close()]);
});

t('not available in the selected env: dimmed with a reason, click and Enter do nothing', async () => {
  const p = await panel(doc([...TREE, route('r9', 'Hidden one', { kind: 'mi', name: 'X' }, { overrides: { 'e-prod': { hidden: true } } })]));
  assert.equal(await why(p, 'Requisition by id'), '', 'DEV has it');
  await pick(p, 'PROD');
  assert.equal(await why(p, 'Requisition by id'), '', 'the name already says DEV');
  assert.match(await row(p, 'Requisition by id').locator('.name').getAttribute('title'), /: DEV only$/);
  assert.equal(await why(p, 'Class demo'), 'No class runner in PROD');
  assert.equal(await why(p, 'Hidden one'), 'Hidden in PROD');
  assert.equal(await row(p, 'Class demo').getAttribute('aria-disabled'), 'true');
  const before = h.context.pages().length;
  await row(p, 'Class demo').click({ force: true });
  await row(p, 'Hidden one').click({ force: true });
  await p.locator('.search').fill('Class demo');
  await p.locator('.item', { hasText: 'Class demo' }).waitFor();
  await p.locator('.item', { hasText: 'Purchase order' }).waitFor({ state: 'detached' });
  await p.keyboard.press('Enter');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(h.context.pages().length, before);
  await p.close();
});

t('right-click "Open in" is a one-off: opens there, selection unchanged, only envs that have the route', async () => {
  const p = await panel(doc(TREE));
  assert.deepEqual(await menuItems(p, 'Purchase order'), ['Open in UAT', 'Open in PROD']);
  assert.deepEqual(await menuItems(p, 'Class demo'), ['Open in UAT']);
  await row(p, 'Purchase order').click({ button: 'right' });
  const u = await newPage(() => p.getByRole('menuitem', { name: 'Open in UAT' }).click());
  await u.waitForURL(/uat\.fno\.localhost.*mi=PurchTable/);
  assert.equal(await selected(p), 'DEV');
  await p.bringToFront();
  await p.locator('.search').fill('Vendor');
  await p.locator('.item', { hasText: 'Purchase order' }).waitFor({ state: 'detached' });
  assert.deepEqual(await menuItems(p, 'Vendor'), ['Open in UAT', 'Open in PROD'], 'search results too');
  await Promise.all([u.close(), p.close()]);
});

t('T1: pick UAT, click the route; pick PROD, click the route', async () => {
  const p = await panel(doc(TREE));
  await pick(p, 'UAT');
  const u = await newPage(() => row(p, 'Purchase order').click());
  await u.waitForURL(/uat\.fno\.localhost.*mi=PurchTable/);
  assert.match(u.url(), /cmp=USMF/);
  await p.bringToFront(); await pick(p, 'PROD');
  const pr = await newPage(() => row(p, 'Purchase order').click());
  await pr.waitForURL(/prod\.fno\.localhost.*mi=PurchTable/);
  await p.bringToFront();
  const v = await newPage(() => row(p, 'Vendor').click());
  await v.waitForURL(/mi=VendTableV2/); // per-env override
  await Promise.all([u.close(), pr.close(), v.close(), p.close()]);
});

t('T2 first clicks: a table route opens the viewer for the selected env', async () => {
  const p = await panel(doc(TREE));
  const v = await newPage(() => row(p, 'Requisition by id').click());
  await v.waitForURL(/viewer\.html#env=e-dev&table=PurchReqTable/);
  await Promise.all([v.close(), p.close()]);
});

t('same tab when the active tab is the selected env, new tab with ctrl or middle click or another env', async () => {
  const f = await h.fnoTab('uat', 'VendTable');
  const p = await panel(doc(TREE), { pin: f });
  await pick(p, 'UAT');
  const before = h.context.pages().length;
  await row(p, 'Purchase order').click();
  await f.waitForURL(/uat\.fno\.localhost.*mi=PurchTable/);
  assert.equal(h.context.pages().length, before, 'no new tab');
  const c = await newPage(() => row(p, 'Purchase order').click({ modifiers: ['Control'] }));
  await c.waitForURL(/mi=PurchTable/);
  const mid = await newPage(() => row(p, 'Purchase order').click({ button: 'middle' }));
  await mid.waitForURL(/mi=PurchTable/);
  await p.bringToFront(); await pick(p, 'DEV');
  const other = await newPage(() => row(p, 'Purchase order').click());
  await other.waitForURL(/dev\.fno\.localhost/);
  await Promise.all([c.close(), other.close(), mid.close(), p.close(), f.close()]);
});

t('PROD marking: head and selector marked, class runner refused', async () => {
  const p = await panel(doc(TREE));
  assert.equal(await p.locator('#env-bar.prod').count(), 0);
  await pick(p, 'PROD');
  assert.equal(await p.locator('#env-bar.prod').count(), 1);
  assert.match(await p.locator('.company').innerText(), /PRODUCTION · USMF/);
  await p.locator('.search').fill('c:Foo');
  await p.locator('.list', { hasText: 'Class runner is not available in PROD' }).waitFor();
  await p.close();
});

t('search: Enter opens the Form, Arrow Down + Enter the Table, in the selected env, with no catalog; clear restores the list', async () => {
  const p = await panel(doc(TREE));
  await pick(p, 'UAT');
  await p.locator('.search').fill('PurchTable');
  await p.locator('.item.open').first().waitFor();
  const first = p.locator('.list .item');
  assert.deepEqual(await p.locator('.item.open .dest').allInnerTexts(), ['Form', 'Table data', 'Table browser']);
  assert.equal(await first.nth(0).getAttribute('aria-selected'), 'true');
  assert.equal(await p.locator('.section-label', { hasText: 'Saved' }).count(), 0, 'the plain saved Purchase order link opens what the Form row opens: not listed again');
  const f = await newPage(() => p.keyboard.press('Enter'));
  await f.waitForURL(/uat\.fno\.localhost.*mi=PurchTable/);
  await p.bringToFront();
  await p.keyboard.press('ArrowDown');
  const v = await newPage(() => p.keyboard.press('Enter'));
  await v.waitForURL(/viewer\.html#env=e-uat&table=PurchTable/);
  await p.bringToFront();
  await p.locator('.search').fill('');
  await p.locator('.heading', { hasText: 'Procurement' }).waitFor();
  await Promise.all([f.close(), v.close(), p.close()]);
});

t('search: a plain word with no hits is offered by name; several words say so; prefixes', async () => {
  const p = await panel(doc(TREE));
  await pick(p, 'UAT');
  await p.locator('.search').fill('zzqq');
  await p.locator('.item.open').first().waitFor(); // search is async
  const m = await newPage(() => p.keyboard.press('Enter'));
  await m.waitForURL(/uat\.fno\.localhost.*mi=zzqq/);
  await p.bringToFront();
  await p.locator('.search').fill('zz qq');
  await p.locator('.list', { hasText: "Nothing named 'zz qq'." }).waitFor();
  await p.locator('.search').fill('t:PurchTable');
  await p.locator('.item.open[aria-selected="true"] .dest', { hasText: 'Table data' }).waitFor();
  await p.locator('.search').fill('c:Foo');
  await p.locator('.item', { hasText: 'Foo' }).waitFor();
  const c = await newPage(() => p.keyboard.press('Enter'));
  await c.waitForURL(/mi=SysClassRunner&cls=Foo/);
  assert.equal(await p.locator('.search').getAttribute('placeholder'), 'Search or type a name');
  assert.match(await p.locator('.search').getAttribute('title'), /f: form, t: table, e: entity/);
  await Promise.all([m.close(), c.close(), p.close()]);
});

t('keyboard: arrows move over links only, Alt+n selects the env, Enter and Ctrl+Enter open there', async () => {
  const p = await panel(doc(TREE));
  await p.keyboard.press('ArrowDown');
  assert.match(await p.locator('.item[aria-selected="true"]').innerText(), /^Vendor/);
  const before = h.context.pages().length;
  await p.keyboard.press('Alt+2');
  await p.locator('.envbtn[aria-pressed="true"]', { hasText: 'UAT' }).waitFor();
  assert.equal(h.context.pages().length, before, 'Alt+n only selects');
  await p.keyboard.press('ArrowDown');
  await p.locator('.item[aria-selected="true"]', { hasText: 'Purchase order' }).waitFor();
  const c = await newPage(() => p.keyboard.press('Control+Enter'));
  await c.waitForURL(/uat\.fno\.localhost.*mi=PurchTable/);
  await p.bringToFront(); await p.locator('.envbtn', { hasText: 'PROD' }).focus();
  await p.keyboard.press('Enter'); // a focused segment selects, it does not open the row
  await p.locator('.envbtn[aria-pressed="true"]', { hasText: 'PROD' }).waitFor();
  await Promise.all([c.close(), p.close()]);
});

t('recent lists only unsaved things (max 3); add this page asks for a heading, existing or new', async () => {
  const f = await h.fnoTab('uat', 'CustTable');
  const p = await panel(doc(TREE), { pin: f });
  await pick(p, 'UAT');
  await row(p, 'Vendor').click();
  await f.waitForURL(/mi=VendTable/);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await p.locator('.section-label.recent').count(), 0, 'a saved link is not repeated under Recent');
  for (const name of ['AaaTable', 'BbbTable', 'CccTable', 'DddTable']) {
    await p.locator('.search').fill('t:' + name);
    await p.locator('.item.open').first().waitFor();
    const v = await newPage(() => p.keyboard.press('Enter'));
    await v.close(); await p.bringToFront();
  }
  await p.locator('.search').fill('');
  await p.locator('.section-label.recent', { hasText: 'Recent (UAT)' }).waitFor();
  assert.deepEqual((await p.locator('.list .item[id]').allInnerTexts()).slice(-3).map((x) => x.split(/\s+/)[0]), ['DddTable', 'CccTable', 'BbbTable']);
  assert.equal(await p.locator('.item', { hasText: 'AaaTable' }).count(), 0);

  const root = () => p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.routes);
  const goTo = async (mi) => { await f.goto(f.url().replace(/mi=[^&]+/, 'mi=' + mi)); await new Promise((r) => setTimeout(r, 400)); }; // the panel re-reads the tab
  await goTo('CustGroup');
  await p.locator('.add').click();
  await p.getByRole('menuitem', { name: 'Procurement', exact: true }).click();
  await p.locator('input.rename').fill('Customers');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.item.route:has-text("Customers")');
  assert.deepEqual((await root()).children[0].children.at(-1).target, { kind: 'mi', name: 'CustGroup' }); // the page of the pinned tab
  await goTo('SalesTable');
  await p.locator('.add').click();
  await p.getByRole('menuitem', { name: 'New heading...' }).click();
  await p.locator('input.heading-name').fill('Sales');
  await p.keyboard.press('Enter');
  await p.locator('input.rename').fill('Sales page');
  await p.keyboard.press('Enter');
  await p.locator('.heading', { hasText: 'Sales' }).waitFor();
  assert.deepEqual((await root()).children.at(-1).children.map((c) => c.name), ['Sales page']);
  await Promise.all([p.close(), f.close()]);
});

t('add on a tab that is not F&O says what to do', async () => {
  const p = await panel(doc(TREE));
  await p.locator('.add').click();
  assert.match(await p.locator('.menu').innerText(), /Open an F&O page to add it\./);
  await p.close();
});

t('light and dark render without console errors', async () => {
  const p = await panel(doc(TREE), { scheme: 'dark' });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.emulateMedia({ colorScheme: 'light' }); await p.reload(); await p.waitForSelector('.item');
  assert.deepEqual(errs, []);
  await p.close();
});

t('row menu: Duplicate and Move to...; a heading left empty goes away; heading menu renames', async () => {
  const p = await panel(doc(TREE));
  const stored = () => p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.routes);
  const names = (n) => n.children.map((c) => c.name);
  await row(p, 'Vendor').click({ button: 'right' });
  await p.getByRole('menuitem', { name: 'Duplicate' }).click();
  await p.locator('.item.route', { hasText: 'Vendor copy' }).waitFor();
  let root = await stored();
  assert.deepEqual(names(root), ['Procurement', 'Vendor', 'Vendor copy']);
  assert.notEqual(root.children[1].id, root.children[2].id);
  await row(p, 'Vendor copy').click({ button: 'right' });
  await p.getByRole('menuitem', { name: 'Move to...' }).click();
  await p.getByRole('menuitem', { name: 'New heading...' }).click();
  await p.locator('input.heading-name').fill('Spare');
  await p.keyboard.press('Enter');
  await p.locator('.heading', { hasText: 'Spare' }).waitFor();
  assert.deepEqual(names(await stored()), ['Procurement', 'Vendor', 'Spare']);
  await row(p, 'Vendor copy').click({ button: 'right' });
  await p.getByRole('menuitem', { name: 'Move to...' }).click();
  await p.getByRole('menuitem', { name: 'Procurement', exact: true }).click();
  await p.locator('.heading', { hasText: 'Spare' }).waitFor({ state: 'detached' });
  root = await stored();
  assert.deepEqual(names(root), ['Procurement', 'Vendor']);
  assert.equal(root.children[0].children.at(-1).name, 'Vendor copy');
  await p.locator('.heading', { hasText: 'Procurement' }).click({ button: 'right' });
  await p.getByRole('menuitem', { name: 'Rename' }).click();
  await p.locator('input.rename').fill('Buying');
  await p.keyboard.press('Enter');
  await p.locator('.heading', { hasText: 'Buying' }).waitFor();
  await p.close();
});

t('search: Tables, Entities and Forms come from the catalog', async () => {
  const p = await panel(doc(TREE));
  await p.evaluate(async (u) => (await import(u)).saveCatalog({ stamp: 'go#1', tables: [{ name: 'ZzWidgetTable', fields: 3 }],
    entities: [{ name: 'ZzWidgetEntity', rootTable: 'ZzWidgetTable', tables: [{ name: 'ZzWidgetTable', mapped: 3 }] }], menuItems: [{ name: 'ZzWidgetList', type: 'display' }] }, 'file'), h.extUrl('src/shared/catalog.js'));
  await p.locator('.search').fill('zzwidget');
  const list = p.locator('.list');
  await list.locator('.section-label', { hasText: 'Entities (' }).waitFor();
  const text = await list.innerText();
  for (const s of ['Tables', 'ZzWidgetTable', 'ZzWidgetEntity', 'Forms', 'ZzWidgetList', 'Entity']) assert.ok(text.includes(s), s);
  await p.evaluate(async (u) => { const db = await new Promise((r) => { const q = indexedDB.open('companion', 1); q.onsuccess = () => r(q.result); }); await new Promise((r) => { const tx = db.transaction('catalog', 'readwrite'); tx.objectStore('catalog').delete('current'); tx.oncomplete = r; }); db.close(); }, '');
  await p.close();
});

// Overflow: neither mode may be wider than the panel, at any width from 240 px, with many long environment names.
const LONG = ['Development', 'Build and release', 'User acceptance testing', 'Pre-production', 'Production', 'An-environment-with-one-very-long-unbroken-name'];
const manyEnvs = () => LONG.map((n, i) => ({ ...sample.environments[0], id: 'e-' + i, name: n, short: n, kind: n === 'Production' ? 'prod' : 'dev', order: i,
  origin: i === 0 ? sample.environments[0].origin : `http://e${i}.fno.localhost:${PORT}` }));
const WIDE = [route('w1', 'A saved link with a very long name that cannot possibly fit in a narrow side panel', { kind: 'mi', name: 'X' }, { onlyEnvs: ['e-1'] }),
  { id: 'fw', type: 'folder', name: 'A rather long heading name for procurement', children: [{ id: 'fw2', type: 'folder', name: 'Inquiries and reports of all kinds', children: [
    route('w2', 'Unbroken' + 'x'.repeat(60), { kind: 'url', path: 'https://example.com/' })] }] }];

/** Elements wider than their box (ellipsized ones excepted), a sideways scroll, and env buttons outside the panel. */
const overflow = (p, buttons) => p.evaluate((sel) => {
  const w = document.documentElement.clientWidth;
  const wide = [document.documentElement, document.body, ...document.querySelectorAll('#app, #app *')]
    .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow !== 'ellipsis' && !e.matches('input, textarea'))
    .map((e) => `${e.tagName}.${e.className} ${e.scrollWidth}>${e.clientWidth}`);
  const scrolled = [...document.querySelectorAll('*')].filter((e) => e.scrollLeft && !e.matches('input, textarea')).map((e) => e.tagName);
  const cut = [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return !r.width || r.left < 0 || r.right > w; }).map((e) => e.textContent);
  return { wide, scrolled, cut, buttons: document.querySelectorAll(sel).length };
}, buttons);

for (const width of [240, 320, 400]) {
  t(`no horizontal overflow at ${width} px: Go (list, search, menus) and This page`, async () => {
    const f = await h.fnoTab('dev', 'PurchTable', { cmp: 'ZZZZ' });
    const p = await panel(doc(WIDE, manyEnvs()), { pin: f });
    await p.setViewportSize({ width, height: 700 });
    const clean = (n) => ({ wide: [], scrolled: [], cut: [], buttons: n });
    await p.waitForSelector('.item');
    assert.deepEqual(await overflow(p, '.envbtn'), clean(LONG.length));
    assert.match(await p.locator('.heading').first().locator('div').getAttribute('title'), /procurement \/ Inquiries/);
    assert.match(await p.locator('.item .name').first().getAttribute('title'), /narrow side panel/);
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
    await p.locator('.item').first().click({ button: 'right', force: true }); // dimmed row
    assert.deepEqual(await overflow(p, '.envbtn, .menu button'), clean(await p.locator('.envbtn, .menu button').count()));
    await p.keyboard.press('Escape');
    await p.locator('.search').fill('PurchTableWithAnExtremelyLongNameThatGoesOnAndOn');
    await p.locator('.item.open').first().waitFor();
    assert.deepEqual(await overflow(p, '.envbtn, .item.open .dest'), clean(LONG.length + 3));
    await p.locator('.tab[data-mode=page]').click();
    await p.locator('#page-mode .openin .chip').first().waitFor();
    await p.locator('#diag summary').click();
    assert.deepEqual(await overflow(p, '#page-mode .openin .chip'), clean(LONG.length - 1));
    await Promise.all([p.close(), f.close()]);
  });
}
