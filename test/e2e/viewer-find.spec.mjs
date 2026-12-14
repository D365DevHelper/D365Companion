// Viewer: finding things and reading them: word search, table offer, kept state, date and enum filters, cell titles, narrow width,
// company per environment, retry after sign-in. Run: node tools/pack.mjs test && node --test test/e2e/viewer-find.spec.mjs (mock on 4333 / 4393).
import assert from 'node:assert/strict';
import { suite, REQ } from './viewer-lib.mjs';
const { t, viewer, rowsReady, loadedText, names, signOut, signIn } = suite(4333, 4393);
const LINE = 'PurchaseRequisitionLineV2Entity';
const first = (p) => p.locator('.cat-row.item').first().innerText();

t('catalog search: words find entities; an unknown AOT name opens as a table; the text survives going back', async () => {
  const p = await viewer('env=e-uat');
  await p.locator('.cat-row.item').first().waitFor();
  for (const [q, hit] of [['purchase requisition lines', LINE], ['requisition line', LINE], ['released product', 'ReleasedProductsV2Entity']]) {
    await p.fill('#catalog-search', q);
    assert.match(await first(p), new RegExp(hit), q);
  }
  await p.fill('#catalog-search', 'VendTable');
  assert.equal(await p.locator('.cat-row.item').count(), 1);
  assert.match(await first(p), /^Table VendTable\s/);
  await p.press('#catalog-search', 'Enter');
  await p.locator('#table-lead').waitFor();
  assert.equal(await p.locator('#obj-kind').innerText(), 'Table');
  await p.keyboard.press('Alt+ArrowLeft');
  await p.locator('#catalog-search').waitFor();
  assert.equal(await p.locator('#catalog-search').inputValue(), 'VendTable');
  await p.close();
  const c = await viewer('env=e-uat', { catalog: true });
  await c.fill('#catalog-search', 'PurchReqTable');
  await c.locator('.cat-row.item', { hasText: 'Main table PurchReqTable' }).first().waitFor();
  assert.match((await c.locator('.cat-row.item').allInnerTexts()).join(' '), new RegExp(REQ));
  await c.close();
});

t('company: kept inside one environment, dropped on a switch', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}&cmp=DEMF`);
  await rowsReady(p);
  await p.getByRole('button', { name: 'Catalog' }).click();
  await p.locator('.cat-row.item').first().waitFor();
  assert.match(p.url(), /cmp=DEMF/);
  await p.locator('.envchip', { hasText: 'DEV' }).click();
  await p.waitForFunction(() => location.hash === '#env=e-dev');
  await p.close();
});

t('cells: date-times read short, a cut cell has the full value; kept columns and sort per entity; chooser name jumps', async () => {
  const p = await viewer(`env=e-uat&entity=${LINE}`);
  await rowsReady(p);
  assert.equal(await p.locator('#obj-kind').innerText(), 'Data entity');
  await p.click('#columns-btn');
  await p.fill('.cg-chooser input[type=search]', 'CreatedDateTime');
  await p.getByRole('button', { name: 'Go to CreatedDateTime' }).click();
  await p.keyboard.press('Escape');
  const cell = p.locator('.cg-row .cg-cell[data-c="CreatedDateTime"]').first();
  assert.match(await cell.innerText(), /^\d{4}-\d\d-\d\d \d\d:\d\dZ$/);
  assert.equal(await cell.evaluate((e) => e.scrollWidth <= e.clientWidth), true, 'the column is wide enough');
  await cell.hover();
  assert.match(await cell.getAttribute('title'), /T\d\d:\d\d/);
  const key = p.locator('.cg-row .cg-cell[data-c="DataAreaId"]').first();
  await key.hover();
  assert.equal(await key.getAttribute('title'), null, 'a whole value needs no title');
  await key.evaluate((e) => { e.style.width = '20px'; });
  await p.mouse.move(0, 0);
  await key.hover();
  assert.equal(await key.getAttribute('title'), 'USMF');
  await p.click('#columns-btn');
  await p.fill('.cg-chooser input[type=search]', 'CreatedDateTime');
  await p.getByRole('checkbox', { name: 'Show CreatedDateTime' }).uncheck();
  await p.keyboard.press('Escape');
  const label = await p.locator('#columns-btn').innerText();
  await p.getByRole('button', { name: 'Catalog' }).click();
  await p.locator('.cat-row.item').first().waitFor();
  await p.keyboard.press('Alt+ArrowLeft');
  await rowsReady(p);
  assert.equal(await p.locator('#columns-btn').innerText(), label);
  await p.close();
});

t('filters: a date-time field takes a day (UTC); an enum field suggests its values', async () => {
  const p = await viewer(`env=e-uat&entity=${LINE}`);
  await rowsReady(p);
  const all = await loadedText(p);
  await p.click('#add-filter');
  await p.fill('.fpop input[aria-label="Field"]', 'LineStatus');
  assert.ok((await p.locator('#fpop-values option').count()) > 0);
  await p.fill('.fpop input[aria-label="Field"]', 'CreatedDateTime');
  const value = p.locator('.fpop input[aria-label="Value"]');
  assert.equal(await value.getAttribute('type'), 'date');
  assert.match(await p.locator('.fpop').innerText(), /UTC/);
  await value.fill('2026-07-01');
  await p.click('#filter-apply');
  assert.match(await p.locator('.fchip').innerText(), /^CreatedDateTime >= 2026-07-01 \(UTC\)$/);
  await p.waitForFunction((b) => { const x = document.getElementById('loaded').textContent; return x && x !== b; }, all);
  await p.close();
});

t('narrow: pinned keys never take more than half the grid, and come back when there is room', async () => {
  const p = await viewer(`env=e-uat&entity=${LINE}`);
  await rowsReady(p);
  const pins = () => p.locator('.cg-head .cg-pin').count();
  const wide = await pins();
  assert.ok(wide > 1);
  await p.setViewportSize({ width: 800, height: 700 });
  await p.locator('.cg-row .cg-cell').nth(1).click();
  await p.waitForFunction(() => document.querySelectorAll('.cg-head .cg-pin').length === 1);
  assert.ok((await names(p)).length > 1);
  await p.setViewportSize({ width: 1280, height: 700 });
  await p.waitForFunction((n) => document.querySelectorAll('.cg-head .cg-pin').length === n, wide);
  await p.close();
});

t('signed out: coming back to the tab retries by itself', async () => {
  await signOut('uat');
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await p.getByText('Not signed in to UAT.').waitFor();
  await signIn('uat');
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await rowsReady(p);
  await p.close();
});

t('address: reload keeps filter and sort; junk in it is ignored; cols apply again to an entity seen before', async () => {
  const p = await viewer(`env=e-uat&entity=${LINE}`);
  await rowsReady(p);
  await p.click('#add-filter');
  await p.fill('.fpop input[aria-label="Field"]', 'CreatedDateTime');
  await p.selectOption('.fpop select', 'le');
  await p.fill('.fpop input[aria-label="Value"]', '2026-03-01');
  await p.click('#filter-apply');
  await p.locator('.cg-hbtn[title="DataAreaId"]').click();
  await rowsReady(p);
  await p.waitForFunction(() => document.getElementById('loaded').textContent);
  assert.match(p.url(), /&f=CreatedDateTime\.le\.2026-03-01&s=DataAreaId\.asc$/);
  const count = await loadedText(p);
  const kept = async () => {
    await rowsReady(p);
    await p.waitForFunction((c) => document.getElementById('loaded').textContent === c, count);
    assert.equal(await p.locator('.fchip').innerText(), 'CreatedDateTime <= 2026-03-01 (UTC)');
    assert.equal(await p.locator('.cg-hcell[data-c="DataAreaId"]').getAttribute('aria-sort'), 'ascending');
  };
  await p.reload();
  await kept();
  await p.evaluate(() => { location.hash += '&cols=CreatedDateTime'; });
  await p.waitForFunction(() => /Columns \d+ of \d+/.test(document.getElementById('columns-btn')?.textContent));
  await kept();
  const few = await p.locator('#columns-btn').innerText();
  await p.click('#columns-btn');
  await p.click('#cols-show-all');
  await p.keyboard.press('Escape');
  assert.doesNotMatch(p.url(), /cols=/);
  await p.evaluate(() => { location.hash += '&cols=CreatedDateTime'; });
  await p.waitForFunction((x) => document.getElementById('columns-btn')?.textContent === x, few);
  await p.evaluate((e) => { location.hash = `env=e-uat&entity=${e}&f=Nope.eq.1,CreatedDateTime.zz.1&s=Nope.asc`; }, LINE);
  await rowsReady(p);
  assert.equal(await p.locator('.fchip').count(), 0);
  assert.doesNotMatch(p.url(), /Nope/);
  await p.close();
});

