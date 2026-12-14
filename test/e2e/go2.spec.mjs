// WP9: panel Go additions: T2 without the t: prefix, an exactly named saved link goes above Form / Table,
// rename selects, folder delete asks, PROD class runner refused in the background. Run: node tools/pack.mjs test && node --test test/e2e/go2.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, playwrightAvailable } from './harness.mjs';
import { PORT } from '../mock/server.mjs';

const ok = await playwrightAvailable();
const sample = JSON.parse(readFileSync(new URL('../../examples/routes.sample.json', import.meta.url), 'utf8').replaceAll(':4300', ':' + PORT));
const route = (id, name, target, extra = {}) => ({ id, type: 'route', name, target, company: null, params: {}, q: null, tags: [], onlyEnvs: null, overrides: {}, ...extra });
const doc = (routes = []) => ({ companion: 1, environments: sample.environments, settings: { pageSize: 200, pinnedEnvs: 4 }, routes: { id: 'root', type: 'folder', name: '', children: routes } });
const TREE = [
  { id: 'f1', type: 'folder', name: 'Procurement', children: [route('r1', 'Purchase order', { kind: 'mi', name: 'PurchTable' }), route('r5', 'Invoices', { kind: 'mi', name: 'VendInvoice' })] },
  route('r4', 'Vendor', { kind: 'mi', name: 'VendTable' }),
  route('r6', 'PurchReqTable list', { kind: 'mi', name: 'PurchReqTableList' }),
];

let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);
const row = (p, text) => p.locator('.item', { hasText: text }).first();
const newPage = (fn) => Promise.all([h.context.waitForEvent('page'), fn()]).then(([pg]) => pg);

async function panel(d, pin) {
  // Seeded through the worker: a throwaway panel page could write its `ui` back after the clear.
  await h.worker.evaluate(async (x) => { await chrome.storage.local.clear(); await chrome.storage.session?.clear(); await chrome.storage.local.set({ doc: x }); }, d);
  const p = await h.context.newPage();
  const id = pin && await h.worker.evaluate(async (u) => (await chrome.tabs.query({})).find((x) => x.url === u).id, pin.url());
  await p.goto(h.extUrl('src/panel/panel.html') + (pin ? '?tab=' + id : ''));
  await p.waitForSelector('#env-bar .bar-head');
  await p.waitForSelector('.item');
  return p;
}

t('T2 without the t: prefix: pick UAT, type the table, click its Table row, then PROD in the viewer bar', async () => {
  const p = await panel(doc(TREE));
  await p.locator('.envbtn', { hasText: 'UAT' }).click();
  await p.locator('.search').fill('VendInvoiceInfoTable');
  const table = p.locator('.item.open', { hasText: 'Table data' });
  await table.waitFor();
  const v = await newPage(() => table.click());
  await v.waitForURL(/viewer\.html#env=e-uat&table=VendInvoiceInfoTable/);
  await v.locator('.envchip', { hasText: 'PROD' }).click();
  await v.waitForURL(/env=e-prod&table=VendInvoiceInfoTable/);
  await Promise.all([v.close(), p.close()]);
});

t('a saved link named exactly like the query is first and Enter opens it; otherwise Form and Table lead', async () => {
  const p = await panel(doc(TREE));
  const lines = () => p.locator('.list .item').allInnerTexts().then((l) => l.map((x) => x.replace(/\s+/g, ' ')));
  await p.locator('.search').fill('PurchReqTable');
  await p.locator('.section-label', { hasText: 'Saved' }).waitFor();
  assert.deepEqual(await lines(), ['Form by menu item name Enter', 'Table data choose an entity Shift+Enter', 'Table browser in DEV Alt+Enter', 'PurchReqTable list Form']);
  await p.locator('.search').fill('PurchReqTable list');
  await p.locator('.section-label', { hasText: 'Saved' }).waitFor({ state: 'detached' });
  assert.deepEqual(await lines(), ['PurchReqTable list Form']);
  const v = await newPage(() => p.keyboard.press('Enter'));
  await v.waitForURL(/dev\.fno\.localhost.*mi=PurchReqTableList/);
  await Promise.all([v.close(), p.close()]);
});

t('rename selects the whole name; deleting a folder with pages asks first', async () => {
  const p = await panel(doc(TREE));
  await row(p, 'Vendor').click({ button: 'right' });
  await p.getByRole('menuitem', { name: 'Rename' }).click();
  assert.equal(await p.locator('input.rename').evaluate((i) => i.selectionStart === 0 && i.selectionEnd === i.value.length), true);
  await p.keyboard.press('Escape');
  await p.locator('.heading', { hasText: 'Procurement' }).click({ button: 'right' });
  await p.getByRole('menuitem', { name: 'Delete' }).click();
  await p.getByRole('menuitem', { name: /Delete "Procurement" and its 2 pages/ }).waitFor();
  await p.getByRole('menuitem', { name: 'Keep it' }).click();
  assert.equal(await p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.routes.children.length), 3, 'nothing deleted');
  await p.locator('.heading', { hasText: 'Procurement' }).click({ button: 'right' });
  await p.getByRole('menuitem', { name: 'Delete' }).click();
  await p.getByRole('menuitem', { name: /Delete "Procurement"/ }).click();
  await p.waitForFunction(async () => (await chrome.storage.local.get('doc')).doc.routes.children.length === 2);
  await p.close();
});

const stored = (p) => p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.routes);
const names = (n) => n.children.map((c) => c.name);
const until = async (fn, want) => {
  let got;
  for (let i = 0; i < 40; i++) { got = await fn(); if (JSON.stringify(got) === JSON.stringify(want)) break; await new Promise((r) => setTimeout(r, 100)); }
  assert.deepEqual(got, want);
};
const item = (p, name) => p.getByRole('menuitem', { name, exact: true });

t('the ... button opens the row and heading menus; Move up / Move down reorder and are off at the ends', async () => {
  const p = await panel(doc([...TREE, { id: 'f2', type: 'folder', name: 'Sales', children: [route('r7', 'Orders', { kind: 'mi', name: 'SalesTable' })] }]));
  const before = h.context.pages().length;
  await row(p, 'Vendor').hover();
  await p.getByRole('button', { name: 'More for Vendor' }).click();
  assert.equal(await item(p, 'Move up').isDisabled(), true);
  await item(p, 'Move down').click();
  await until(async () => names(await stored(p)), ['Procurement', 'PurchReqTable list', 'Vendor', 'Sales']);
  assert.equal(h.context.pages().length, before, 'the button does not open the link');
  await row(p, 'Invoices').click({ button: 'right' });
  assert.equal(await item(p, 'Move down').isDisabled(), true, 'last in its heading');
  await item(p, 'Move up').click();
  await until(async () => names((await stored(p)).children[0]), ['Invoices', 'Purchase order']);
  await p.getByRole('button', { name: 'More for Sales' }).focus();
  await p.keyboard.press('Enter');
  assert.equal(await item(p, 'Move down').isDisabled(), true);
  await item(p, 'Move up').click();
  await until(async () => names(await stored(p)), ['Sales', 'PurchReqTable list', 'Vendor', 'Procurement']);
  await until(() => p.locator('.list .heading').allInnerTexts(), ['Sales', 'Procurement']);
  await p.close();
});

t('deleting a link offers Undo, which restores it (and its heading) in place; moving around keeps the offer, the next edit drops it', async () => {
  const deep = { id: 'f3', type: 'folder', name: 'A', children: [{ id: 'f4', type: 'folder', name: 'B', children: [
    { id: 'f5', type: 'folder', name: 'C', children: [route('r8', 'Only one', { kind: 'mi', name: 'Only' }, { params: { x: '1' } })] }] }] };
  const p = await panel(doc([...TREE, deep]));
  assert.equal(await p.locator('.heading').last().locator('div').getAttribute('title'), 'A / B / C');
  assert.match(await p.locator('.heading').last().innerText(), /^B\s*\/ C$/);
  const original = await stored(p);
  for (const name of ['Only one', 'Vendor']) {
    await row(p, name).click({ button: 'right' });
    await item(p, 'Delete').click();
    await p.locator('.undo', { hasText: `Deleted ${name}.` }).waitFor();
    await p.locator('.item', { hasText: name }).waitFor({ state: 'detached' });
    await p.getByRole('button', { name: 'Undo' }).click();
    await until(() => stored(p), original);
  }
  await row(p, 'Vendor').click({ button: 'right' });
  await item(p, 'Delete').click();
  await p.locator('.undo').waitFor();
  await p.locator('.search').click();
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowUp');
  assert.equal(await p.locator('.undo').isVisible(), true);
  await row(p, 'Purchase order').click({ button: 'right' });
  await item(p, 'Duplicate').click();
  await p.locator('.undo').waitFor({ state: 'hidden' });
  await p.close();
});

t('"Save link..." on a search result and on Recent keeps the kind; a saved page is not offered twice', async () => {
  const p = await panel(doc(TREE));
  await p.locator('.search').fill('LedgerJournalTable');
  const table = p.locator('.item.open', { hasText: 'Table data' });
  await table.click({ button: 'right' });
  await item(p, 'Save link...').click();
  await item(p, 'Procurement').click();
  await p.locator('input.rename').waitFor();
  await p.keyboard.press('Enter');
  await until(async () => (await stored(p)).children[0].children.at(-1).target, { kind: 'table', name: 'LedgerJournalTable' });
  await p.locator('.search').fill('PurchTable');
  await p.locator('.item.open').first().waitFor();
  await p.locator('.list .item').first().click({ button: 'right' }); // the by-name Form offer
  await item(p, 'Save link...').click();
  assert.equal(await p.locator('.menu').innerText(), 'Already saved under Procurement');
  await p.locator('.search').fill('t:CustTrans');
  await p.locator('.item.open').first().waitFor();
  const v = await newPage(() => p.keyboard.press('Enter'));
  await v.close(); await p.bringToFront();
  await p.locator('.search').fill('');
  await p.locator('.section-label.recent').waitFor();
  await row(p, 'CustTrans').click({ button: 'right' });
  await item(p, 'Save link...').click();
  await item(p, 'No heading').click();
  await p.locator('input.rename').waitFor();
  await p.keyboard.press('Enter');
  await until(async () => (await stored(p)).children.at(-1).target, { kind: 'table', name: 'CustTrans' });
  await p.close();
});

t('"+": a saved page says where it is, Escape cancels an add, a page without a name says so', async () => {
  const f = await h.fnoTab('dev', 'PurchTable');
  const p = await panel(doc(TREE), f);
  await p.locator('.add').click();
  assert.equal(await p.locator('.menu').innerText(), 'Already saved under Procurement');
  await p.locator('.search').click();
  await f.goto(f.url().replace(/mi=[^&]+/, 'mi=CustGroup'));
  await new Promise((r) => setTimeout(r, 400)); // the panel re-reads the tab
  const original = await stored(p);
  await p.locator('.add').click();
  await item(p, 'New heading...').click();
  await p.locator('input.heading-name').fill('Spare');
  await p.keyboard.press('Enter');
  await p.locator('input.rename').waitFor();
  await p.keyboard.press('Escape');
  await until(() => stored(p), original);
  await f.goto(f.url().replace(/[?&]mi=[^&]+/, ''));
  await new Promise((r) => setTimeout(r, 400));
  await p.locator('.add').click();
  assert.equal(await p.locator('.menu').innerText(), 'This page has no name in its address. Open a form first.');
  await Promise.all([p.close(), f.close()]);
});

t('the background refuses the class runner in a PROD environment, from any sender path', async () => {
  const prod = sample.environments.find((e) => e.kind === 'prod');
  const dev = sample.environments.find((e) => e.kind === 'dev');
  const p = await panel(doc(TREE));
  const send = (url) => p.evaluate((u) => chrome.runtime.sendMessage({ type: 'nav:open', url: u, newTab: true }), url);
  const refused = await send(`${prod.origin}/?cmp=USMF&mi=action:SysClassRunner&cls=Foo`);
  assert.match(refused.error, /class runner is not opened in production/);
  assert.match((await send(`${prod.origin}/?mi=SysClassRunner`)).error, /production/);
  const [tab, opened] = await Promise.all([h.context.waitForEvent('page'), send(`${dev.origin}/?cmp=USMF&mi=SysClassRunner&cls=Foo`)]);
  assert.equal(opened.ok, true, 'DEV still opens it');
  await tab.waitForURL(/dev\.fno\.localhost.*SysClassRunner/);
  await tab.close();
  await p.close();
});

t('an external link never replaces the F&O tab; a link on the same origin still uses it', async () => {
  const f = await h.fnoTab('dev', 'PurchTable');
  const before = f.url();
  const p = await panel(doc([
    route('u1', 'Team board', { kind: 'url', path: `http://127.0.0.1:${PORT}/board` }),
    route('u2', 'Same site', { kind: 'url', path: '/?mi=CustGroup' }),
  ]), f);
  const v = await newPage(() => row(p, 'Team board').click());
  await v.waitForURL(`http://127.0.0.1:${PORT}/board`);
  assert.equal(f.url(), before);
  await v.close(); await p.bringToFront();
  const pages = h.context.pages().length;
  await row(p, 'Same site').click();
  await f.waitForURL(/dev\.fno\.localhost.*mi=CustGroup/);
  assert.equal(h.context.pages().length, pages);
  await Promise.all([p.close(), f.close()]);
});

const focused = (p) => p.evaluate(() => { const a = document.activeElement; return a.id || a.getAttribute('aria-label') || a.textContent; });

t('keyboard: Shift+F10 opens the row menu, arrows + Enter move down, Escape returns focus; headings are Tab stops', async () => {
  const p = await panel(doc([...TREE, { id: 'f2', type: 'folder', name: 'Sales', children: [route('r7', 'Orders', { kind: 'mi', name: 'SalesTable' })] }]));
  await p.keyboard.press('ArrowDown'); // Vendor
  await p.keyboard.press('Shift+F10');
  await p.locator('.menu').waitFor();
  for (let i = 0; i < 12 && (await focused(p)) !== 'Move down'; i++) await p.keyboard.press('ArrowDown');
  assert.equal(await focused(p), 'Move down');
  await p.keyboard.press('ArrowUp');
  assert.notEqual(await focused(p), 'Move down');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  await until(async () => names(await stored(p)), ['Procurement', 'PurchReqTable list', 'Vendor', 'Sales']);
  await p.locator('.item[aria-selected="true"]', { hasText: 'Vendor' }).waitFor();
  assert.equal(await focused(p), 'go-search');
  await p.keyboard.press('ContextMenu');
  await p.locator('.menu').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.menu').count(), 0);
  assert.equal(await focused(p), 'go-search');
  const head = p.locator('.heading', { hasText: 'Procurement' });
  for (let i = 0; i < 20 && (await focused(p)) !== 'Procurement'; i++) await p.keyboard.press('Tab');
  assert.equal(await head.evaluate((e) => e === document.activeElement && getComputedStyle(e).outlineStyle), 'solid');
  await p.keyboard.press('Shift+F10');
  await item(p, 'Move down').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await focused(p), 'go-search', 'a closed menu hands the keys back to the search box');
  await head.focus();
  await p.keyboard.press('Enter');
  for (let i = 0; i < 6 && (await focused(p)) !== 'Move down'; i++) await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  await until(() => p.locator('.list .heading').allInnerTexts(), ['Sales', 'Procurement']);
  await until(() => focused(p), 'go-search'); // typing continues after the pick
  await p.close();
});

t('at 240 px the hidden "..." takes no room; search and Recent rows have one with "Save link..."', async () => {
  const p = await panel(doc(TREE));
  await p.setViewportSize({ width: 240, height: 700 });
  const width = (text) => row(p, text).locator('.row-more').evaluate((e) => e.getBoundingClientRect().width);
  const gapToEdge = (text) => row(p, text).evaluate((e) => e.getBoundingClientRect().right - e.querySelector('.kind').getBoundingClientRect().right);
  assert.equal(await width('Vendor'), 0);
  assert.equal(await gapToEdge('Vendor'), 12, 'only the row padding');
  await row(p, 'Vendor').hover();
  assert.equal(await width('Vendor'), 20);
  await p.locator('.search').fill('LedgerJournalTable');
  await p.locator('.item.open').first().waitFor();
  assert.equal(await p.locator('.list .item .row-more').count(), await p.locator('.list .item').count());
  await p.locator('.list .item').first().hover();
  await p.locator('.list .item .row-more').first().click();
  await item(p, 'Save link...').waitFor();
  await p.keyboard.press('Escape');
  await p.locator('.search').fill('t:CustTrans');
  await p.locator('.item.open').first().waitFor();
  const v = await newPage(() => p.keyboard.press('Enter'));
  await v.close(); await p.bringToFront();
  await p.locator('.search').fill('');
  await p.locator('.section-label.recent').waitFor();
  await row(p, 'CustTrans').hover();
  await p.getByRole('button', { name: 'More for CustTrans' }).click();
  await item(p, 'Save link...').waitFor();
  await p.close();
});

t('Tab leaves the list in a few presses: only the selected row\'s "..." is a stop, headings stay stops', async () => {
  const p = await panel(sample);
  const where = () => p.evaluate(() => { const a = document.activeElement;
    return { in: !!a.closest('#go-list, .search-row'), name: a.getAttribute('aria-label') }; });
  const walkOut = async () => {
    await p.locator('.search').focus();
    const seen = [];
    for (let i = 0; i < 20; i++) { await p.keyboard.press('Tab'); const at = await where(); seen.push(at.name); if (!at.in) break; }
    return seen;
  };
  let seen = await walkOut();
  assert.ok(seen.length < 8, `${seen.length} presses`);
  assert.equal(seen.filter((n) => n?.startsWith('More for')).length, 0);
  for (const h2 of ['Procurement / Purchase requisitions / Inquiries', 'Procurement / Purchase orders', 'Vendors']) assert.ok(seen.includes(h2), h2);
  await p.locator('.search').focus();
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  const name = await p.locator('.item[aria-selected="true"] .name').innerText();
  seen = await walkOut();
  assert.ok(seen.length < 8, `${seen.length} presses`);
  assert.deepEqual(seen.filter((n) => n?.startsWith('More for')), [`More for ${name}`]);
  await p.close();
});

t('the heading picker lists only headings that hold links, by their last two parts, with the full path as tooltip', async () => {
  const link = (id) => route(id, id, { kind: 'mi', name: id });
  const folder = (id, name, children) => ({ id, type: 'folder', name, children });
  const p = await panel(doc([link('loose'),
    folder('a', 'Imported', [folder('b', 'Procurement', [folder('c', 'Inquiries', [link('one')])])]),
    folder('d', 'Sales', [folder('e', 'Orders', [link('two')])]),
    folder('f', 'Old', [folder('g', 'Sales', [folder('i', 'Orders', [link('three')])])])]));
  await row(p, 'loose').click({ button: 'right' });
  await item(p, 'Move to...').click();
  const choices = p.locator('.menu button');
  assert.deepEqual(await choices.allInnerTexts().then((l) => l.map((x) => x.replace(/\s+/g, ' '))),
    ['No heading', 'Procurement / Inquiries', 'Sales / Orders', 'Old / Sales / Orders', 'New heading...']);
  assert.equal(await choices.nth(1).getAttribute('title'), 'Imported / Procurement / Inquiries');
  await choices.nth(1).click();
  await until(async () => (await stored(p)).children[0].children[0].children[0].children.map((c) => c.name), ['one', 'loose']);
  await p.close();
});
