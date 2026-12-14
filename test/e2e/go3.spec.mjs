// Go and the popup, second pass: Enter before the results are there, keys with a saved link on top, notes, names the catalog lacks,
// hints and PROD marking, Forms labels, a remembered entity this environment lacks, Recent in step, Add this site in the box.
// Run: node tools/pack.mjs test && node --test test/e2e/go3.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, playwrightAvailable } from './harness.mjs';
import { PORT } from '../mock/server.mjs';

const ok = await playwrightAvailable();
const sample = JSON.parse(readFileSync(new URL('../../examples/routes.sample.json', import.meta.url), 'utf8').replaceAll(':4300', ':' + PORT));
const route = (id, name, target, extra = {}) => ({ id, type: 'route', name, target, company: null, params: {}, q: null, tags: [], onlyEnvs: null, overrides: {}, ...extra });
const doc = (routes = [], envs = sample.environments) => ({ companion: 1, environments: envs, settings: { pageSize: 200, pinnedEnvs: 4 }, routes: { id: 'root', type: 'folder', name: '', children: routes } });
const TREE = [
  route('r1', 'Vendor', { kind: 'mi', name: 'VendTable' }),
  route('r2', 'Customer', { kind: 'mi', name: 'CustTable' }),
  route('r3', 'PurchTable', { kind: 'mi', name: 'PurchTable' }),
  route('r4', 'Orders table', { kind: 'table', name: 'PurchTable' }),
  route('r5', 'Dev only', { kind: 'mi', name: 'DevOnlyForm' }, { onlyEnvs: ['e-dev'] }),
];
const CATALOG = { stamp: 'go3#1', tables: [{ name: 'PurchTable' }, { name: 'LedgerTrans' }],
  menuItems: [{ name: 'PurchTable', type: 'display', label: 'Purchase order' }, { name: 'PurchTableListPage', type: 'display', label: 'All purchase orders' }, { name: 'ConNewFormDetails', type: 'display', label: 'Details' }],
  entities: [] };

let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);
const newPage = (fn) => Promise.all([h.context.waitForEvent('page'), fn()]).then(([pg]) => pg);
const seed = (d, extra = {}) => h.worker.evaluate(async ([x, e]) => { await chrome.storage.local.clear(); await chrome.storage.local.set({ doc: x, ...e }); }, [d, extra]);
async function open(d = doc(TREE), { popup = false, env = 'UAT', width, extra, catalog } = {}) {
  await seed(d, extra);
  const p = popup ? await h.popup() : await h.context.newPage();
  if (width) await p.setViewportSize({ width, height: 700 });
  if (!popup) await p.goto(h.extUrl('src/panel/panel.html'));
  await p.waitForSelector('#env-bar .bar-head');
  await p.locator('.envbtn', { hasText: env }).click();
  if (catalog) await p.evaluate(async ([u, c]) => (await import(u)).saveCatalog(c, 'file'), [h.extUrl('src/shared/catalog.js'), catalog]);
  return p;
}
const lines = (p) => p.locator('.list .item').allInnerTexts().then((l) => l.map((x) => x.replace(/\s+/g, ' ')));

t('Enter right after typing acts on the text typed: fresh box, and a replaced text with old rows on screen', async () => {
  await seed(doc(TREE));
  const fresh = await h.popup(); // typed at once, before the first search could have finished
  await fresh.locator('#go-search').fill('Vendor');
  const v = await newPage(() => fresh.keyboard.press('Enter'));
  await v.waitForURL(/mi=VendTable/);
  await v.close();
  const q = await open(doc(TREE));
  await q.locator('.search').fill('Vendor');
  await q.locator('.item.route', { hasText: 'Vendor' }).first().waitFor();
  const c = await newPage(async () => { await q.locator('.search').fill('CustTable'); await q.keyboard.press('Enter'); });
  await c.waitForURL(/mi=CustTable/);
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(h.context.pages().map((x) => x.url()).filter((u) => u.includes('VendTable')), [], 'no page for the old text');
  const before = h.context.pages().length;
  await q.evaluate(() => { // the text changes again before the render of the first one is back: the key is dropped
    const i = document.querySelector('.search'), set = (v) => { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    set('CustTrans'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); set('zz qq');
  });
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(h.context.pages().length, before, 'nothing opened');
  await Promise.all([c.close(), fresh.close(), q.close()]);
});

t('a saved link of the typed name on top: Shift+Enter and Alt+Enter use the name; a saved table link opens its own table', async () => {
  const p = await open();
  await p.locator('.search').fill('PurchTable');
  await p.locator('.item.open').first().waitFor();
  assert.equal(await p.locator('.list .item').first().innerText().then((x) => x.replace(/\s+/g, ' ')), 'PurchTable Form', 'the saved link leads and is selected');
  assert.equal(await p.locator('.list .item').first().getAttribute('aria-selected'), 'true');
  const v = await newPage(() => p.keyboard.press('Shift+Enter'));
  await v.waitForURL(/viewer\.html#env=e-uat&table=PurchTable/);
  const b = await newPage(() => p.keyboard.press('Alt+Enter'));
  await b.waitForURL(/uat\.fno\.localhost.*mi=SysTableBrowser&tableName=PurchTable/);
  await p.bringToFront();
  await p.locator('.search').fill('Orders table');
  await p.locator('.item', { hasText: 'Orders table' }).first().waitFor();
  const b2 = await newPage(() => p.keyboard.press('Alt+Enter'));
  await b2.waitForURL(/mi=SysTableBrowser&tableName=PurchTable/);
  await p.bringToFront();
  await p.locator('.search').fill('');
  await p.locator('.item', { hasText: 'Orders table' }).first().waitFor();
  for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowDown'); // the plain list: Vendor, Customer, PurchTable, Orders table
  const v2 = await newPage(() => p.keyboard.press('Shift+Enter'));
  await v2.waitForURL(/viewer\.html#env=e-uat&table=PurchTable/);
  await Promise.all([v.close(), b.close(), b2.close(), v2.close(), p.close()]);
});

t('a row that is not available here says why; when every row is unavailable none is preselected', async () => {
  const p = await open(doc(TREE), { env: 'UAT' });
  await p.locator('.search').fill('Dev only');
  await p.waitForFunction(() => document.querySelectorAll('.list .item').length === 1); // search results, not the plain list
  assert.equal(await p.locator('.item[aria-selected="true"]').count(), 0, 'no preselected row');
  await p.locator('.item.route.off').first().click({ force: true }); // aria-disabled: Playwright would wait forever
  assert.match(await p.locator('#go-note[role="status"]').innerText(), /DEV/);
  await p.locator('.search').fill('Dev onl');
  await p.locator('#go-note').waitFor({ state: 'detached' }); // cleared by the next input
  await p.close();
});

t('a name the catalog lacks: after the real hits, never preselected; alone it is the only row, with its line', async () => {
  const p = await open(doc([]), { catalog: CATALOG });
  await p.locator('.search').fill('ConNewForm');
  await p.locator('.section-label', { hasText: 'Not in the catalog' }).waitFor();
  assert.deepEqual(await p.locator('.section-label').allInnerTexts(), ['Forms', 'Not in the catalog']);
  assert.equal(await p.locator('.item[aria-selected="true"]').innerText().then((x) => x.replace(/\s+/g, ' ')), 'ConNewFormDetails Details Form');
  assert.match(await lines(p).then((l) => l.at(-1)), /^Form open ConNewForm by menu item name anyway/);
  const g = await newPage(() => p.locator('.item.open').click());
  await g.waitForURL(/uat\.fno\.localhost.*mi=ConNewForm$/);
  await p.bringToFront();
  await p.locator('.search').fill('hello');
  await p.locator('.list', { hasText: "Nothing named 'hello' in the catalog." }).waitFor();
  assert.equal(await p.locator('.item[aria-selected="true"]').count(), 1);
  const e = await newPage(() => p.keyboard.press('Enter'));
  await e.waitForURL(/mi=hello$/);
  await Promise.all([g.close(), e.close(), p.close()]);
});

t('hints: Enter on the selected Table data row when the form is last; the browser row names the environment, PROD marked', async () => {
  const p = await open(doc([]), { catalog: CATALOG });
  await p.locator('.search').fill('LedgerTrans');
  await p.locator('.item.open').first().waitFor();
  assert.deepEqual(await p.locator('.item.open .keyhint:visible').allInnerTexts(), ['Enter', 'Alt+Enter']);
  assert.deepEqual(await p.locator('.item.open .desc').allInnerTexts(), ['choose an entity', 'in UAT', 'no menu item with this name']);
  await p.locator('.envbtn', { hasText: 'PROD' }).click();
  const desc = p.locator('.item.open .desc').nth(1);
  await p.locator('.item.open .desc', { hasText: 'in PROD' }).waitFor();
  const style = (l) => l.evaluate((e) => { const c = getComputedStyle(e); return [c.color, c.fontWeight]; });
  assert.deepEqual(await style(desc), await style(p.locator('#env-bar .company.prod')), 'the danger colour and weight of the PRODUCTION mark');
  await p.close();
});

t('Forms rows show the label; at 240 px the block row desc goes under the destination word and nothing overflows', async () => {
  const p = await open(doc([]), { catalog: CATALOG, width: 240 });
  await p.locator('.search').fill('purchtable');
  await p.locator('.item.open').first().waitFor();
  assert.equal(await p.locator('.item', { hasText: 'PurchTableListPage' }).locator('.label').innerText(), 'All purchase orders');
  const rect = (l) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom, right: r.right, cut: e.scrollWidth > e.clientWidth }; });
  const row = p.locator('.item.open').nth(1);
  const [dest, desc] = [await rect(row.locator('.dest')), await rect(row.locator('.desc'))];
  assert.ok(desc.top >= dest.bottom - 1 && desc.left === dest.left, 'under the destination word');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= 240), true);
  const name = p.locator('.item .name', { hasText: 'PurchTableListPage' }).first();
  assert.equal(await name.evaluate((e) => e.scrollWidth <= e.clientWidth), true, 'the name keeps its room');
  await p.close();
});

t('a remembered entity this environment lacks is not promised; no cached list yet: it is', async () => {
  const p = await open(doc([]), { extra: { ui: { usualEntity: { purchtable: 'GoneEntity' } } } });
  const cache = (list) => p.evaluate(async ([u, l]) => { const c = await (await import(u)).openCache(); try { if (l) await c.putEntities('e-uat', l); else await c.clearEnv('e-uat'); } finally { c.close(); } }, [h.extUrl('src/shared/metacache.js'), list]);
  const desc = async () => { await p.locator('.search').fill(''); await p.locator('.search').fill('PurchTable'); await p.locator('.item.open').first().waitFor(); return p.locator('.item.open .desc').nth(1).innerText(); };
  await cache(null);
  assert.equal(await desc(), 'through GoneEntity');
  await cache([{ name: 'Real', publicEntityName: 'Real' }]);
  assert.equal(await desc(), 'choose an entity');
  await cache([{ name: 'GoneEntity', publicEntityName: 'GoneEntity' }]);
  assert.equal(await desc(), 'through GoneEntity');
  await p.close();
});

t('the Go list follows a Recent written elsewhere while the search is empty', async () => {
  const p = await open(doc([]), { env: 'UAT' });
  await p.locator('.list', { hasText: 'No pages yet' }).waitFor();
  await h.worker.evaluate(() => chrome.storage.local.set({ recent: { 'e-uat': [{ name: 'SalesTable', target: { kind: 'mi', name: 'SalesTable' }, at: 1 }] } }));
  await p.locator('.section-label.recent').waitFor();
  assert.equal(await p.locator('.item', { hasText: 'SalesTable' }).count(), 1);
  await p.close();
});

t('saved links to forms the catalog lacks stay first and open; keys on a Form row without table rows are plain Enter; one Enter, one page', async () => {
  const mine = [route('m1', 'My form', { kind: 'mi', name: 'ConNewForm' }), route('m2', 'Vendor', { kind: 'mi', name: 'VendTable' })];
  const p = await open(doc(mine), { catalog: CATALOG });
  for (const q of ['ConNewForm', 'f:ConNewForm']) {
    await p.locator('.search').fill(q);
    await p.locator('.item', { hasText: 'My form' }).waitFor();
    assert.equal(await p.locator('.item[aria-selected="true"]').innerText().then((x) => x.replace(/\s+/g, ' ')), 'My form Form');
    assert.equal(await p.locator('.section-label', { hasText: 'Not in the catalog' }).count(), 0);
    const f = await newPage(() => p.keyboard.press('Enter'));
    await f.waitForURL(/mi=ConNewForm$/);
    await f.close(); await p.bringToFront();
  }
  await p.locator('.search').fill('VendTable');
  await p.locator('.item[aria-selected="true"]', { hasText: 'Vendor' }).waitFor();
  const v = await newPage(() => p.keyboard.press('Enter'));
  await v.waitForURL(/mi=VendTable$/);
  await v.close(); await p.bringToFront();
  const before = h.context.pages().length;
  await p.evaluate(() => { // two Enters while the first render is pending: one page
    const i = document.querySelector('.search'), k = () => i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    i.value = 'LedgerTrans'; i.dispatchEvent(new Event('input', { bubbles: true })); k(); k();
  });
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(h.context.pages().length, before + 1, 'opened once');
  await p.close();
});

t('switching the environment clears a reason line; Alt+Enter on a saved table link keeps its company', async () => {
  const d = doc([route('d', 'Dev only', { kind: 'mi', name: 'DevOnlyForm' }, { onlyEnvs: ['e-dev'] }), route('t', 'Ledger', { kind: 'table', name: 'LedgerTrans' }, { company: 'DAT' })]);
  const p = await open(d, { env: 'UAT' });
  await p.locator('.item.route.off').click({ force: true });
  await p.locator('#go-note').waitFor();
  await p.locator('.envbtn', { hasText: 'DEV' }).click();
  await p.locator('#go-note').waitFor({ state: 'detached' });
  await p.locator('.search').fill('Ledger');
  await p.locator('.item[aria-selected="true"]', { hasText: 'Ledger' }).waitFor();
  const b = await newPage(() => p.keyboard.press('Alt+Enter'));
  await b.waitForURL(/mi=SysTableBrowser&tableName=LedgerTrans/);
  assert.match(b.url(), /cmp=DAT/);
  await Promise.all([b.close(), p.close()]);
});
