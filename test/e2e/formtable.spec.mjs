// Form or table data for a name: the "Open <Name>" block (Form, Table data, Table browser), its keys, the usual entity.
// Run: node tools/pack.mjs test && node --test test/e2e/formtable.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, playwrightAvailable } from './harness.mjs';
import { PORT } from '../mock/server.mjs';

const ok = await playwrightAvailable();
const sample = JSON.parse(readFileSync(new URL('../../examples/routes.sample.json', import.meta.url), 'utf8').replaceAll(':4300', ':' + PORT));
const DOC = { companion: 1, environments: sample.environments, settings: { pageSize: 200, pinnedEnvs: 4 }, routes: { id: 'root', type: 'folder', name: '', children: [] } };
const REQ = 'PurchaseRequisitionHeaderV2Entity', APPR = 'PurchReqApprovalSummaryEntity';
const CATALOG = { stamp: 'formtable#1', tables: [{ name: 'PurchTable', fields: 60 }],
  menuItems: [{ name: 'PurchTable', type: 'display', label: 'Purchase order' }, { name: 'PurchTableListPage', type: 'display', label: 'All purchase orders' }],
  entities: [REQ, APPR].map((name) => ({ name, publicEntityName: name, rootTable: 'PurchTable', tables: [{ name: 'PurchTable', mapped: 5 }] })) };

let h;
before(async () => {
  if (!ok) return;
  h = await launch();
  for (const e of ['uat', 'dev']) await (await h.fnoTab(e, 'PurchTable')).close(); // visiting a page signs in (cookie)
});
after(async () => { await h?.close(); });
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);

async function panel({ width } = {}) {
  await h.worker.evaluate(async (x) => { await chrome.storage.local.set({ doc: x }); }, DOC);
  const p = await h.context.newPage();
  if (width) await p.setViewportSize({ width, height: 700 });
  await p.goto(h.extUrl('src/panel/panel.html'));
  await p.waitForSelector('#env-bar .bar-head');
  await p.locator('.envbtn', { hasText: 'UAT' }).click();
  return p;
}
const type = async (p, text) => { await p.locator('.search').fill(text); await p.locator('.item.open').first().waitFor(); };
const newPage = (fn) => Promise.all([h.context.waitForEvent('page'), fn()]).then(([pg]) => pg);
const texts = (p, sel) => p.locator(`.item.open ${sel}`).allInnerTexts();
const seedCatalog = (p) => p.evaluate(async ([u, c]) => (await import(u)).saveCatalog(c, 'file'), [h.extUrl('src/shared/catalog.js'), CATALOG]);
const WORDS = ['Form', 'Table data', 'Table browser'];

t('typing a name: one block, three rows in order, the key on each row', async () => {
  const p = await panel();
  await type(p, 'PurchTable');
  assert.equal(await p.locator('.section-label', { hasText: 'Open PurchTable' }).count(), 1);
  assert.deepEqual(await texts(p, '.dest'), WORDS);
  assert.deepEqual(await texts(p, '.desc'), ['by menu item name', 'choose an entity', 'in UAT']);
  assert.deepEqual(await p.locator('.item.open .keyhint:visible').allInnerTexts(), ['Enter', 'Shift+Enter', 'Alt+Enter']);
  assert.equal(await p.locator('.item.open').first().getAttribute('aria-selected'), 'true');
  assert.equal(await p.locator('.item.open[role="option"]').count(), 3);
  await p.keyboard.press('ArrowDown');
  assert.deepEqual(await p.locator('.item.open .keyhint:visible').allInnerTexts(), ['Enter', 'Alt+Enter'], 'the selected Table data row says Enter in place of Shift+Enter');
  assert.match(await p.locator('.search').getAttribute('title'), /Shift\+Enter.*Alt\+Enter/);
  await p.close();
});

t('Enter, Shift+Enter, Alt+Enter, and Arrow Down + Enter open the right page in the selected env', async () => {
  const p = await panel();
  await type(p, 'PurchTable');
  const f = await newPage(() => p.keyboard.press('Enter'));
  await f.waitForURL(/uat\.fno\.localhost.*mi=PurchTable$/);
  const v = await newPage(() => p.keyboard.press('Shift+Enter'));
  await v.waitForURL(/viewer\.html#env=e-uat&table=PurchTable/);
  const b = await newPage(() => p.keyboard.press('Alt+Enter'));
  await b.waitForURL(/uat\.fno\.localhost.*mi=SysTableBrowser&tableName=PurchTable/);
  await p.bringToFront();
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  const b2 = await newPage(() => p.keyboard.press('Enter'));
  await b2.waitForURL(/mi=SysTableBrowser&tableName=PurchTable/);
  await Promise.all([f.close(), v.close(), b.close(), b2.close(), p.close()]);
});

t('a click opens each row; Shift+Enter and Alt+Enter work on a row of Tables; its menu offers the table browser', async () => {
  const p = await panel();
  await type(p, 'PurchTable');
  const row = (w) => p.locator('.item.open', { hasText: w });
  const f = await newPage(() => row('Form').click());
  await f.waitForURL(/mi=PurchTable$/);
  const v = await newPage(() => row('Table data').click());
  await v.waitForURL(/viewer\.html#env=e-uat&table=PurchTable$/);
  const b = await newPage(() => row('Table browser').click());
  await b.waitForURL(/mi=SysTableBrowser&tableName=PurchTable/);
  await p.bringToFront();
  await p.evaluate(async (u) => (await import(u)).saveCatalog({ stamp: 'tbl#1', tables: [{ name: 'PurchTableHistory' }], menuItems: [], entities: [] }, 'file'), h.extUrl('src/shared/catalog.js'));
  await p.locator('.search').fill('t:purchtableh');
  await p.locator('.item', { hasText: 'PurchTableHistory' }).first().waitFor();
  await p.locator('.item', { hasText: 'PurchTableHistory' }).first().click({ button: 'right' });
  assert.ok((await p.locator('.menu button').allInnerTexts()).includes('Open in table browser'));
  await p.keyboard.press('Escape');
  const a = await newPage(() => p.keyboard.press('Alt+Enter'));
  await a.waitForURL(/mi=SysTableBrowser&tableName=PurchTableHistory/);
  await p.bringToFront();
  await p.bringToFront();
  const s2 = await newPage(() => p.keyboard.press('Shift+Enter'));
  await s2.waitForURL(/viewer\.html#env=e-uat&table=PurchTableHistory$/);
  await s2.close();
  await Promise.all([f.close(), v.close(), b.close(), a.close(), p.close()]);
});

for (const width of [240, 320]) {
  t(`${width} px wide: no horizontal overflow, destination words fully visible`, async () => {
    const p = await panel({ width });
    await type(p, 'PurchTable');
    for (let i = 0; i < 3; i++) {
      const bad = await p.evaluate((w) => [document.documentElement.scrollWidth > w,
        ...[...document.querySelectorAll('.item.open .dest')].map((e) => e.scrollWidth > e.clientWidth || e.getBoundingClientRect().right > w),
        ...[...document.querySelectorAll('.item.open .keyhint')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().right > w)], width);
      assert.ok(bad.every((x) => x === false), `row ${i} at ${width}: ${bad}`);
      await p.keyboard.press('ArrowDown');
    }
    await p.close();
  });
}

t('catalog: the form row shows the label; picking an entity once makes table data land on rows; pick=1 shows the list', async () => {
  const p = await panel();
  await seedCatalog(p);
  await type(p, 'purchtable');
  assert.deepEqual(await texts(p, '.desc'), ['Purchase order', 'choose an entity', 'in UAT']);
  assert.equal(await p.locator('.section-label', { hasText: 'Forms' }).count(), 1, 'PurchTableListPage stays under Forms');
  const hash = `#env=e-uat&table=PurchTable`;
  const v = await h.context.newPage();
  await v.goto(h.extUrl('src/viewer/viewer.html') + hash);
  await v.locator('#table-lead').waitFor();
  assert.equal(await v.locator('#table-usual').count(), 0, 'two entities have it as main table: nothing is guessed');
  await v.locator('.tbl-row.item', { hasText: REQ }).click();
  await v.waitForFunction(() => document.querySelectorAll('.cg-row').length > 0, null, { timeout: 15000 });
  assert.match(v.url(), /entity=Purchase.*&from=PurchTable/);
  assert.equal((await v.locator('#via-line').innerText()), `PurchTable through ${REQ}`);
  assert.match(await v.locator('#via-browser').getAttribute('href'), /mi=SysTableBrowser&tableName=PurchTable/);
  await v.locator('#via-other').click();
  await v.locator('#table-usual').waitFor();
  assert.equal(await v.locator('#table-usual').innerText(), `Table data for PurchTable opens ${REQ}. Pick another below to change it.`);
  assert.match(v.url(), /table=PurchTable.*&pick=1/);
  assert.equal(await v.locator('.cg-row').count(), 0, 'pick=1: the list, not rows');
  await p.bringToFront();
  await type(p, 'PurchTable');
  assert.equal((await texts(p, '.desc'))[1], `through ${REQ}`);
  const v2 = await newPage(() => p.keyboard.press('Shift+Enter'));
  await v2.waitForFunction(() => document.querySelectorAll('.cg-row').length > 0, null, { timeout: 15000 });
  assert.match(v2.url(), /entity=Purchase.*&from=PurchTable/);
  await v2.goBack().catch(() => {}); // the table address was replaced, not added
  await Promise.all([v.close(), v2.close(), p.close()]);
});
