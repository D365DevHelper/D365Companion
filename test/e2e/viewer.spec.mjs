// WP4: Viewer tab (screen 3.3): catalog, entity rows, filters, company, env switch (T2 in the bar), column chooser, signed-out (T8), 403.
// Run: node tools/pack.mjs test && node --test test/e2e/viewer.spec.mjs. Own mock on 4331 / 4366. The rest of the viewer specs: viewer-table.spec.mjs.
import assert from 'node:assert/strict';
import { suite, REQ, WIDE } from './viewer-lib.mjs';
const { t, getH, viewer, rowsReady, loadedText, names, signOut, signIn, hostOf, FRESH } = suite(4331, 4366);
const h = { get mocks() { return getH().mocks; }, get context() { return getH().context; } };

t('catalog: search, Enter opens rows, Ctrl+K and Alt+Left; env chips and company; first run reads the entity list', async () => {
  const p = await viewer('env=e-fresh', { extra: [FRESH] });
  await p.getByText('Reading the entity list of FRESH').waitFor();
  await p.locator('.cat-row.item').first().waitFor();
  assert.equal(await p.locator('#bar .envchip').count(), 4);
  assert.equal(await p.locator('.s-tabs:visible').count(), 0, 'no tabs strip in catalog');
  assert.equal(await p.locator('#foot:visible').count(), 0, 'no foot bar in catalog');
  await p.fill('#catalog-search', 'purchaseorder');
  const hits = await p.locator('.cat-row.item').allInnerTexts();
  assert.equal(hits.length, 2);
  assert.match(hits[0], /PurchaseOrderHeaderV2Entity/);
  await p.press('#catalog-search', 'ArrowDown');
  await p.press('#catalog-search', 'Enter');
  await p.waitForSelector('#obj-name');
  assert.equal(await p.locator('#obj-name').innerText(), 'PurchaseOrderLineV2Entity');
  assert.match(p.url(), /env=e-fresh&entity=PurchaseOrderLineV2Entity/);
  await p.keyboard.press('Control+k');
  await p.waitForSelector('#catalog-search');
  assert.equal(await p.locator('#obj-name').count(), 0);
  await p.keyboard.press('Alt+ArrowLeft');
  await p.waitForSelector('#obj-name');
  await p.close();
});

t('entity rows: first rows fast, key columns pinned, row detail lists every field, Escape closes', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  assert.equal(await loadedText(p), '67 rows (all)', 'USMF has 67 rows');
  assert.deepEqual((await names(p)).slice(0, 2), ['DataAreaId', 'PurchReqId'], 'keys first');
  assert.ok(await p.locator('.cg-pin').first().isVisible());
  const top = await p.locator('.cg-row').first().evaluate((e) => e.getBoundingClientRect().top);
  assert.ok(top < 150, `first row at ${top}px`);
  assert.equal(await p.locator('#obj-name').count(), 1, 'object name once');
  assert.equal(await p.locator('.s-tabs:visible').count(), 1);
  assert.match(await p.locator('#loaded').getAttribute('title'), /first rows arrived in [0-9]+ ms/i);
  assert.doesNotMatch(await p.locator('.foot-main').innerText(), /First rows/, 'no developer note in the foot');
  assert.equal(await p.locator('.btn.primary:visible').count(), 1, 'one accent button');
  await p.locator('.cg-row .cg-cell').nth(2).click();
  await p.waitForSelector('.rd-item');
  assert.equal(await p.locator('.rd-item').count(), 65, 'every field of the entity');
  assert.match(await p.locator('.rd-list').innerText(), /PurchReqName/);
  await p.fill('.rd-filter input', 'status');
  assert.ok((await p.locator('.rd-item').count()) < 65);
  await p.keyboard.press('Escape');
  assert.ok(await p.locator('.detail').evaluate((e) => e.classList.contains('hidden')));
  await p.close();
});

t('filters: add from + Filter and from the header menu, hostile value explained, remove; sort; empty state; raw filter error with Details', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  const base = await loadedText(p);
  await p.click('#add-filter');
  await p.fill('.fpop input[aria-label="Field"]', 'RequisitionStatus');
  await p.fill('.fpop input[aria-label="Value"]', 'Draft');
  await p.click('#filter-apply');
  await p.locator('.fchip').waitFor();
  await p.waitForFunction((b) => /^\d+ rows \(all\)$/.test(document.getElementById('loaded').textContent) && document.getElementById('loaded').textContent !== b, base);
  const n1 = Number((await loadedText(p)).split(' ')[0]);
  assert.ok(n1 > 0 && n1 < 67, `filtered to ${n1}`);
  assert.match(await p.locator('.fchip').innerText(), /RequisitionStatus = Draft/);
  await p.locator('.cg-hcell[data-c="PurchReqName"] .cg-hmenu').click({ force: true });
  await p.getByRole('menuitem', { name: 'Filter by this column' }).click();
  assert.equal(await p.locator('.fpop input[aria-label="Field"]').inputValue(), 'PurchReqName');
  await p.fill('.fpop input[aria-label="Value"]', "x' or 1 eq 1 --");
  await p.click('#filter-apply'); // a quote is just text: it is doubled, nothing breaks
  await p.waitForSelector('#all-companies, .gstate:has-text("No rows match")');
  assert.match(await p.locator('.gstate').innerText(), /No rows match in USMF\./);
  await p.click('.fchip:nth-child(2) button');
  await p.click('#add-filter');
  await p.click('#filter-apply');
  assert.match(await p.locator('.fpop [role=alert]').innerText(), /Pick a field/);
  await p.fill('.fpop input[aria-label="Field"]', 'PurchReqName');
  await p.click('#filter-apply');
  assert.match(await p.locator('.fpop [role=alert]').innerText(), /Enter a value/);
  await p.keyboard.press('Escape');
  await p.click('.fchip button');
  await p.waitForFunction((b) => document.getElementById('loaded').textContent === b, base);
  // sort through the header
  await p.locator('.cg-hcell[data-c="PurchReqName"] .cg-hbtn').click();
  await p.waitForFunction(() => document.querySelector('.cg-hcell[aria-sort="ascending"]'));
  await p.waitForFunction((b) => document.getElementById('loaded').textContent === b, base);
  const first = await p.locator('.cg-row .cg-cell[data-c="PurchReqName"]').first().innerText();
  assert.match(first, /^Requisition (Lab|Office|Project|Q3|Site)/);
  // raw filter error: server message in one line, URL behind Details
  await p.click('#options-btn');
  await p.fill('#raw-filter', 'x) or (1 eq 1'); // closes our bracket and would drop the company clause: refused before any request
  await p.press('#raw-filter', 'Enter');
  await p.locator('.gstate [role=alert]').first().waitFor();
  assert.match(await p.locator('.gstate [role=alert]').innerText(), /brackets in this filter do not match/);
  await p.fill('#raw-filter', 'PurchReqName bogus 1'); // a server-side rejection: its message in one line, the URL behind Details
  await p.press('#raw-filter', 'Enter');
  await p.locator('.gstate.state .small, .gstate .problem, .gstate [role=alert]').first().waitFor();
  assert.match(await p.locator('.gstate [role=alert]').innerText(), /bad filter|Details/i);
  assert.equal(await p.locator('.gstate details code').count(), 1);
  await p.close();
});

t('company: empty state offers All companies; options persist across tabs', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}&cmp=XXXX`);
  await p.waitForSelector('.gstate:has-text("No rows match in XXXX.")');
  await p.click('#all-companies');
  await rowsReady(p);
  assert.equal(await loadedText(p), '200 loaded, more available');
  await p.close();
});

t('env switch keeps object, filters, hidden columns; PROD is marked; T2', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  const all = await loadedText(p);
  await p.click('#add-filter');
  await p.fill('.fpop input[aria-label="Field"]', 'PurchReqName');
  await p.selectOption('.fpop select[aria-label="Operator"]', 'contains');
  await p.fill('.fpop input[aria-label="Value"]', 'Office');
  await p.click('#filter-apply');
  await p.waitForFunction((b) => document.getElementById('loaded').textContent !== b, all);
  await p.locator('.cg-hcell[data-c="Description"] .cg-hmenu').click({ force: true });
  await p.getByRole('menuitem', { name: 'Hide column' }).click();
  assert.match(await p.locator('#columns-btn').innerText(), /64 of 65/);
  const uat = await p.locator('#loaded').innerText();
  assert.equal(await p.locator('#prod-mark').count(), 0);
  await p.evaluate(() => { window.__sawLoading = false; new MutationObserver(() => { if (document.querySelector('.gstate')?.textContent.includes('Loading rows...')) window.__sawLoading = true; }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); });
  await p.locator('.envchip', { hasText: 'PROD' }).click();
  await p.waitForSelector('#prod-mark');
  assert.match(p.url(), /env=e-prod&entity=PurchaseRequisitionHeaderV2Entity/);
  await p.waitForFunction(() => document.querySelector('#loaded')?.textContent.endsWith('rows (all)') && !document.querySelector('.gstate:not(.hidden)'), null, { timeout: 15000 });
  assert.equal(await p.evaluate(() => window.__sawLoading), true, 'Loading rows... was shown');
  assert.equal(await p.locator('#obj-name').innerText(), REQ);
  assert.match(await p.locator('.fchip').innerText(), /PurchReqName/);
  assert.match(await p.locator('#columns-btn').innerText(), /64 of 65/);
  assert.equal((await names(p)).includes('Description'), false);
  assert.equal(await loadedText(p), uat);
  assert.equal(await p.locator('#app.is-prod').count(), 1);
  assert.match(await p.locator('#prod-mark').innerText(), /PRODUCTION/);
  assert.equal(await p.locator('.envchip[aria-pressed=true]').innerText(), 'PROD');
  await p.close();
});

t('column chooser hides and shows columns; Fields tab lists name, type, key, mandatory with a filter', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  await p.click('#columns-btn');
  await p.fill('.cg-chooser input[type=search]', 'PurchReqName');
  await p.locator('.cg-chooser input[type=checkbox]').first().uncheck();
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('.cg-hcell[data-c="PurchReqName"]'));
  assert.match(await p.locator('#columns-btn').innerText(), /64 of 65/);
  await p.getByRole('tab', { name: 'Fields' }).click();
  await p.waitForSelector('.fields-grid .cg-row');
  assert.match(await p.locator('.fields-bar').innerText(), /65 of 65 fields/);
  assert.deepEqual(await names(p), ['Name', 'Type', 'Key', 'Mandatory']);
  await p.fill('.fields-bar input', 'status');
  assert.match(await p.locator('.fields-bar').innerText(), /^\d+ of 65 fields/m);
  assert.equal(await p.locator('#foot:visible').count(), 0, 'no foot bar in Fields');
  await p.getByRole('tab', { name: 'Rows' }).click();
  await rowsReady(p);
  assert.match(await p.locator('#columns-btn').innerText(), /64 of 65/, 'tab switch keeps the columns');
  await p.close();
});

t('not signed in (T8): Open PROD, Retry loads rows; catalog without cache; no bridge call', async () => {
  const before = h.mocks.bridge.calls.length;
  await signOut('prod');
  const p = await viewer(`env=e-prod&entity=${REQ}`);
  await p.getByText('Not signed in to PROD.').waitFor();
  const open = p.getByRole('link', { name: 'Open PROD' });
  assert.equal(await open.getAttribute('href'), hostOf('prod') + '/');
  assert.equal(await p.locator('.state .btn.primary').count(), 1, 'one accent button in the state');
  await signIn('prod');
  await p.getByRole('button', { name: 'Retry' }).click();
  await rowsReady(p);
  assert.equal(await loadedText(p), '67 rows (all)');
  // a fresh environment (no cached metadata) that is signed out gives the same state in Catalog mode
  await signOut('prod');
  const c = await viewer('env=e-fresh2', { extra: [{ ...FRESH, id: 'e-fresh2', short: 'FRESH2' }] });
  await c.getByText('Not signed in to FRESH2.').waitFor();
  await signIn('prod');
  await c.getByRole('button', { name: 'Retry' }).click();
  await c.locator('.cat-row.item').first().waitFor();
  assert.equal(h.mocks.bridge.calls.length, before, 'no bridge call was made');
  await c.close(); await p.close();
});

t('403: "Your user cannot read this entity in UAT."', async () => {
  const p = await viewer('env=e-uat&entity=WorkersV2Entity');
  await p.getByText('Your user cannot read this entity in UAT.').waitFor();
  assert.equal(await p.locator('#bar .envchip').count(), 3, 'bars stay');
  await p.close();
});

t('column chooser: Hide all and Show all act on the listed columns; beginner wording for the table list', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  await p.click('#columns-btn');
  await p.fill('.cg-chooser input[type=search]', 'PurchReq');
  const listed = await p.locator('.cg-chooser .cg-opt').count();
  await p.click('#cols-hide-all');
  assert.match(await p.locator('#columns-btn').innerText(), new RegExp(`${65 - listed + 1} of 65`), 'the listed key PurchReqId stays');
  await p.fill('.cg-chooser input[type=search]', '');
  await p.click('#cols-hide-all');
  assert.match(await p.locator('#columns-btn').innerText(), /Columns 2 of 65/, 'Hide all keeps the key columns');
  await p.waitForFunction(() => [...document.querySelectorAll('.cg-head .cg-hcell')].map((e) => e.dataset.c).join() === 'DataAreaId,PurchReqId');
  await p.click('#cols-show-all');
  assert.match(await p.locator('.cg-ch-foot').innerText(), /65 of 65 shown/);
  // Export says when only some columns were written, and is off with none
  await p.click('#cols-hide-all');
  await p.keyboard.press('Escape');
  await Promise.all([p.waitForEvent('download'), p.click('#export-btn')]);
  await p.locator('#export-result').waitFor();
  assert.match(await p.locator('#export-result').innerText(), /^Saved 67 rows, 2 of 65 columns to UAT-/);
  await p.click('#columns-btn');
  for (const key of ['DataAreaId', 'PurchReqId']) {
    await p.fill('.cg-chooser input[type=search]', key);
    await p.locator(`.cg-chooser .cg-opt:has(span[title="${key}"]) input`).uncheck();
  }
  assert.equal(await p.locator('#export-btn').isDisabled(), true, 'no columns, no export');
  await p.close();
});

t('row detail follows the keyboard and keeps its field filter', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  const id = (r) => p.locator(`.cg-row[data-r="${r}"] .cg-cell[data-c="PurchReqId"]`).innerText();
  const shown = () => p.locator('.rd-item:has(.rd-name:text-is("PurchReqId")) .rd-value').innerText();
  await p.locator('.cg-row[data-r="0"] .cg-cell').nth(1).click();
  await p.fill('.rd-filter input', 'PurchReqId');
  assert.equal(await shown(), await id(0));
  await p.locator('.cg-scroll').focus();
  await p.keyboard.press('ArrowDown');
  assert.equal(await shown(), await id(1));
  assert.equal(await p.locator('.rd-filter input').inputValue(), 'PurchReqId');
  await p.locator('.cg-row[data-r="2"] .cg-cell').nth(1).click();
  assert.equal(await shown(), await id(2));
  assert.equal(await p.locator('.rd-filter input').inputValue(), 'PurchReqId');
  await p.close();
});
