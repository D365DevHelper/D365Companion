// WP4: Viewer tab, second half: limits (section 8), table mode, T3 export, export cap and cancel, Count / Refresh, bridge errors.
// Run: node tools/pack.mjs test && node --test test/e2e/viewer-table.spec.mjs. Own mock on 4332 / 4367.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { suite, REQ, WIDE } from './viewer-lib.mjs';
const { t, getH, viewer, rowsReady, loadedText, hostOf } = suite(4332, 4367);
const h = { extUrl: (p) => getH().extUrl(p) };

t('limits: first rows < 2 s at 320 columns; cells cap 2,000,000; row cap 10,000 with fetch only shown columns', async () => {
  const p = await viewer(`env=e-dev&entity=${WIDE}`);
  await rowsReady(p);
  const ms = Number((await p.locator('#loaded').getAttribute('title')).match(/in ([0-9]+) ms/)[1]);
  assert.ok(ms < 2000, `200 rows x 321 columns took ${ms} ms`);
  assert.match(await p.locator('#columns-btn').innerText(), /Columns 321/);
  await p.click('#load-all');
  await p.locator('#cap-note').waitFor({ timeout: 90000 });
  assert.match(await p.locator('#cap-note').innerText(), /Too wide to load more\. Turn on Fetch only shown columns\./);
  const n = Number((await loadedText(p)).replace(/,/g, '').split(' ')[0]);
  assert.equal(n, Math.floor(2000000 / 321), 'rows x fetched columns stays within 2,000,000');
  assert.equal(await p.locator('#load-all').count(), 0);
  await p.close();
  const q = await viewer(`env=e-dev&entity=${WIDE}&cols=Id,C001`);
  await rowsReady(q);
  await q.click('#options-btn');
  await q.getByLabel('Fetch only shown columns').check();
  await q.waitForFunction(() => document.getElementById('loaded').textContent.startsWith('200 loaded'));
  await q.click('#load-all');
  await q.locator('#cap-note').waitFor({ timeout: 60000 });
  assert.equal(await q.locator('#cap-note').innerText(), '10,000 loaded. Filter, or export.');
  assert.equal(await loadedText(q), '10,000 loaded, more available');
  assert.ok(await q.locator('.cg-row').count() < 60, 'only the visible window is in the DOM');
  await q.close();
});

t('table mode without a catalog: similar names, muted line, table browser link, no D365 Suite app button', async () => {
  const p = await viewer('env=e-uat&table=PurchReq');
  await p.getByText('Entities with a similar name').waitFor();
  assert.ok((await p.locator('.tbl-row.item').count()) >= 1, 'name contains the text');
  await p.locator('.tbl-row.item').first().click();
  await rowsReady(p);
  const q = await viewer('env=e-uat&table=ZzNoSuchTable');
  await q.getByText('No entity has a name like ZzNoSuchTable.').waitFor();
  assert.match(await q.locator('#no-catalog').innerText(), /Pair with the D365 Suite app or import a catalog file in Options/);
  assert.equal(await q.locator('#open-browser').getAttribute('href'), hostOf('uat') + '/?cmp=USMF&mi=SysTableBrowser&tableName=ZzNoSuchTable');
  assert.equal(await q.locator('#open-browser').innerText(), 'Open in table browser (UAT)');
  assert.equal(await q.locator('#open-suite').count(), 0, 'app closed or unpaired: absent');
  assert.match(await q.locator('#table-lead').innerText(), /^ZzNoSuchTable is a table\./);
  assert.equal(await q.locator('#table-empty #open-browser').count(), 1, 'the button is in the content');
  assert.equal(await q.locator('.tbl-head').count(), 0);
  const abbr = await viewer('env=e-uat&table=PurchReqTable'); // F&O spells it out: Purch + Req -> PurchaseRequisition...
  await abbr.locator('.tbl-row.item').first().waitFor();
  assert.match((await abbr.locator('.tbl-row.item').allInnerTexts()).join(' '), /PurchaseRequisitionHeaderV2Entity/);
  assert.equal(await abbr.locator('.tbl-head').count(), 0, 'no empty columns without a catalog');
  await abbr.close();
  const r = await viewer('env=e-uat&table=Vendor');
  await r.locator('.tbl-row.item').first().waitFor();
  assert.match(await r.locator('.tbl-row.item').first().innerText(), /VendorsV2Entity/);
  for (const x of [p, q, r]) await x.close();
});

t('T3: search the table, Enter, click the 41-of-63 entity, Export: every field is a column; no-entity state; T2 table to PROD', async () => {
  const p = await viewer('env=e-uat', { catalog: true });
  await p.fill('#catalog-search', 'PurchReqTable');
  await p.locator('.cat-row.item').first().waitFor();
  assert.match(await p.locator('.cat-row.item').first().innerText(), /PurchReqTable\s+Purchase requisitions\s+Table/);
  await p.press('#catalog-search', 'Enter');
  await p.waitForSelector('.tbl-row.item');
  assert.equal(await p.locator('#obj-name').innerText(), 'PurchReqTable');
  const rows = await p.locator('.tbl-row.item').allInnerTexts();
  assert.match(rows[0], new RegExp(`${REQ}\\s+41 of 63\\s+yes`));
  assert.match(rows[1], /PurchReqApprovalSummaryEntity\s+3 of 63\s+yes/);
  assert.equal(await p.locator('#no-catalog').count(), 0);
  await p.locator('.envchip', { hasText: 'PROD' }).click();
  await p.waitForSelector('.tbl-row.item');
  assert.equal(await p.locator('#obj-name').innerText(), 'PurchReqTable', 'T2: table kept in PROD');
  assert.match(p.url(), /env=e-prod&table=PurchReqTable/);
  await p.locator('.envchip', { hasText: 'UAT' }).click();
  await p.locator('.tbl-row.item').first().click();
  await rowsReady(p);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export-btn')]);
  assert.match(dl.suggestedFilename(), /^UAT-PurchaseRequisitionHeadersV2-\d{8}-\d{4}\.csv$/);
  const text = readFileSync(await dl.path(), 'utf8');
  const lines = text.split('\r\n').filter(Boolean);
  assert.equal(text.charCodeAt(0), 0xfeff, 'BOM');
  assert.equal(lines[0].slice(1).split(',').length, 65, 'every entity field is a column');
  assert.equal(lines.length, 68, 'header + the 67 USMF rows');
  await p.locator('#export-result').waitFor();
  assert.match(await p.locator('#export-result').innerText(), /Saved \d+ rows to UAT-/);
  await p.click('.cg-row .cg-cell >> nth=2');
  await p.waitForSelector('.rd-item');
  assert.equal(await p.locator('.rd-item').count(), 65);
  const e = await viewer('env=e-uat&table=PurchReqLine', { catalog: true });
  await e.getByText('No public entity reads PurchReqLine.').waitFor();
  assert.equal(await e.locator('#table-empty #open-browser').count(), 1, 'one table browser link, in the content');
  assert.equal(await e.locator('#open-browser').count(), 1);
  await e.close(); await p.close();
});

t('export: PROD file name carries the env; cancel stops and saves nothing', async () => {
  const p = await viewer(`env=e-prod&entity=${REQ}`);
  await rowsReady(p);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export-btn')]);
  assert.match(dl.suggestedFilename(), /^PROD-/);
  await p.close();
  const w = await viewer(`env=e-uat&entity=${WIDE}`);
  await rowsReady(w);
  let downloads = 0;
  w.on('download', () => downloads++);
  await w.click('#export-btn');
  await w.locator('#export-confirm').waitFor(); // 200 loaded of 25,000: say so and offer a cap before starting
  assert.match(await w.locator('#export-confirm').innerText(), /Only 200 rows are loaded.*reads every matching row/);
  assert.equal(await w.locator('#export-cap').inputValue(), '100000', 'default cap = plan section 8');
  await w.click('#export-go');
  assert.equal(await w.locator('#export-btn').isDisabled(), true, 'one export at a time');
  await w.waitForFunction(() => /Exporting [1-9]\d*,?\d* rows/.test(document.querySelector('.foot-extra')?.textContent || ''));
  await w.click('#export-cancel');
  await w.locator('#export-result').waitFor();
  assert.match(await w.locator('#export-result').innerText(), /^Export cancelled after [\d,]+ rows\. Nothing was saved\.$/);
  await w.waitForTimeout(300);
  assert.equal(downloads, 0);
  await w.close();
});

t('Count, Copy OData URL via more menu, Refresh metadata; light and dark', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  await p.click('#options-btn');
  await p.click('#count-btn');
  await p.waitForFunction(() => /^\d+ rows$/.test(document.getElementById('count-result').textContent));
  assert.equal(await loadedText(p), '67 rows (all)');
  await p.getByRole('button', { name: 'More' }).click();
  assert.equal(await p.getByRole('menuitem', { name: 'Open in D365 Suite app' }).count(), 0);
  await p.getByRole('menuitem', { name: 'Refresh metadata' }).click();
  await rowsReady(p);
  const light = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await p.emulateMedia({ colorScheme: 'dark' });
  const dark = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.notEqual(light, dark);
  await p.close();
});

t('BridgeError states: paired but D365 Suite app closed gives a one-line reason in the catalog and table views, never a silent click', async () => {
  const set = (p, v) => p.evaluate(async (x) => { const m = await import(chrome.runtime.getURL('src/shared/store.js')); x ? await m.setPairing(x) : await m.clearPairing(); }, v);
  const p = await viewer('env=e-uat');
  await set(p, { port: 4399, token: 'A'.repeat(26), pairedAt: 1 });
  await p.reload();
  await p.locator('#get-catalog').waitFor();
  await p.click('#get-catalog');
  await p.locator('.bridge-msg.bad[role=alert]').filter({ hasText: 'The D365 Suite app is not running.' }).waitFor();
  await p.goto(h.extUrl('src/viewer/viewer.html') + '#env=e-uat&table=PurchReq');
  await p.reload();
  await p.click('#get-catalog');
  await p.locator('.bridge-msg.bad').filter({ hasText: 'The D365 Suite app is not running.' }).waitFor();
  await set(p, null);
  await p.close();
});

t('export of more rows than are loaded asks first: Cancel starts nothing; a cap of 300 stops at 300 rows', async () => {
  const w = await viewer(`env=e-uat&entity=${WIDE}`);
  await rowsReady(w);
  let downloads = 0;
  w.on('download', () => downloads++);
  await w.click('#export-btn');
  await w.click('#export-no');
  assert.equal(await w.locator('#export-confirm').count(), 0);
  await w.waitForTimeout(300);
  assert.equal(downloads, 0);
  await w.click('#export-btn');
  await w.fill('#export-cap', '300');
  const [dl] = await Promise.all([w.waitForEvent('download'), w.click('#export-go')]);
  assert.equal(readFileSync(await dl.path(), 'utf8').split('\r\n').filter(Boolean).length, 301, 'header + 300 rows');
  assert.match(await w.locator('#export-result').innerText(), /Stopped at 300 rows, as you asked\./);
  assert.equal(await w.locator('#export-btn').isDisabled(), false);
  await w.close();
});

t('All companies and a raw filter stay visible as chips with Options closed; the company box reads All', async () => {
  const p = await viewer(`env=e-uat&entity=${REQ}`);
  await rowsReady(p);
  await p.click('#options-btn');
  await p.getByLabel('All companies').check();
  await p.fill('#raw-filter', "PurchReqName ne 'zz'");
  await p.press('#raw-filter', 'Enter');
  await p.click('#options-btn');
  assert.deepEqual(await p.locator('.fchip:visible').allInnerTexts(), ['All companies', "Raw: PurchReqName ne 'zz'"]);
  assert.equal(await p.locator('input.company').isDisabled(), true);
  assert.equal(await p.locator('input.company').inputValue(), 'All');
  await p.getByRole('button', { name: 'Remove filter All companies' }).click();
  await p.getByRole('button', { name: /^Remove filter Raw:/ }).click();
  assert.equal(await p.locator('.fchip').count(), 0);
  assert.equal(await p.locator('input.company').isDisabled(), false);
  assert.equal(await p.locator('input.company').inputValue(), 'USMF');
  await p.click('#options-btn');
  assert.equal(await p.getByLabel('All companies').isChecked(), false);
  assert.equal(await p.locator('#raw-filter').inputValue(), '');
  await p.waitForFunction(() => document.getElementById('loaded').textContent === '67 rows (all)');
  await p.close();
});

t('environment: a removed id loads nothing; no id takes the stored selection; a chip stores it; company survives reload', async () => {
  const gone = await viewer(`env=e-deleted&entity=${REQ}`);
  await gone.getByText('This environment was removed. Pick one above.').waitFor();
  assert.equal(await gone.locator('.cg-row, input.company').count(), 0);
  assert.equal(await gone.locator('.envchip[aria-pressed=true]').count(), 0);
  assert.match(gone.url(), /env=e-deleted/);
  await gone.locator('.envchip', { hasText: 'UAT' }).click();
  await rowsReady(gone);
  const stored = () => gone.evaluate(async () => (await chrome.storage.local.get('ui')).ui?.selectedEnv);
  assert.equal(await stored(), 'e-uat');
  await gone.fill('input.company', 'demf');
  await gone.press('input.company', 'Enter');
  await gone.waitForFunction(() => location.hash.includes('cmp=DEMF'));
  await gone.reload();
  await rowsReady(gone);
  assert.equal(await gone.locator('input.company').inputValue(), 'DEMF');
  assert.equal(await gone.locator('.cg-row .cg-cell[data-c="DataAreaId"]').first().innerText(), 'DEMF');
  await gone.locator('.envchip', { hasText: 'PROD' }).click();
  await gone.waitForSelector('#prod-mark');
  assert.doesNotMatch(gone.url(), /cmp=/, 'another environment starts with its own default company');
  await rowsReady(gone);
  assert.equal(await gone.locator('input.company').inputValue(), 'USMF');
  await gone.evaluate(() => chrome.storage.local.set({ ui: { selectedEnv: 'e-uat' } }));
  await gone.goto(h.extUrl('src/viewer/viewer.html'));
  await gone.locator('.cat-row.item').first().waitFor();
  assert.match(gone.url(), /#env=e-uat$/);
  await gone.close();
});
