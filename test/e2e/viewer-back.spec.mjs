// Viewer, table page and Back. Run: node tools/pack.mjs test && node --test test/e2e/viewer-back.spec.mjs. Own mock on 4334 / 4369.
import assert from 'node:assert/strict';
import { suite, REQ } from './viewer-lib.mjs';
const { t, getH, viewer, rowsReady } = suite(4334, 4369);

/** Store the usual entity of a table (as the viewer does), then open the address on the same page. */
async function withUsual(map, hash) {
  const p = await viewer('');
  await p.evaluate(async (m) => { const { ui } = await chrome.storage.local.get('ui'); await chrome.storage.local.set({ ui: { ...ui, usualEntity: m } }); }, map);
  await p.goto('about:blank');
  await p.goto(getH().extUrl('src/viewer/viewer.html') + '#' + hash);
  return p;
}

t('Back from an entity picked on the plain list returns to that list, not to the entity again', async () => {
  const p = await viewer('env=e-uat&table=PurchReq');
  await p.locator('.tbl-row.item').first().waitFor();
  assert.ok(!/pick=1/.test(p.url()));
  await p.locator('.tbl-row.item').first().click();
  await rowsReady(p);
  assert.match(p.url(), /entity=/);
  await p.goBack();
  await p.locator('.tbl-row.item').first().waitFor();
  assert.match(p.url(), /table=PurchReq&pick=1$/);
  assert.equal(await p.locator('.cg-row').count(), 0, 'the list, not rows');
  assert.equal(await p.locator('#table-usual').count(), 1, 'the pick was remembered');
  await p.close();
});

t('the automatic jump to the usual entity replaces: Back leaves the viewer', async () => {
  const p = await withUsual({ purchreq: 'PurchReqApprovalSummaryEntity' }, 'env=e-uat&table=PurchReq');
  await p.waitForFunction(() => /entity=/.test(location.hash));
  await rowsReady(p).catch(() => {});
  await p.goBack();
  await p.waitForFunction(() => !/viewer\.html/.test(location.href));
  await p.close();
});

t('a remembered entity this environment does not have is named, with the list below', async () => {
  const p = await withUsual({ purchreq: 'GoneEntity' }, 'env=e-uat&table=PurchReq');
  await p.locator('#table-missing').waitFor();
  assert.equal(await p.locator('#table-missing').innerText(), 'GoneEntity is not in UAT. Pick another below.');
  assert.equal(await p.locator('#table-usual').count(), 0);
  assert.ok((await p.locator('.tbl-row.item').count()) >= 1);
  for (const scheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme: scheme });
    const c = await p.locator('#table-missing').evaluate((e) => [getComputedStyle(e).color, getComputedStyle(document.body).backgroundColor]);
    assert.notEqual(c[0], c[1], scheme);
  }
  await p.close();
});
