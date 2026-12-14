// "PurchTable PO-00123": table data with the key filter already applied. Own mock on 4335 / 4370.
// Run: node tools/pack.mjs test && node --test test/e2e/find-record.spec.mjs
import assert from 'node:assert/strict';
import { suite, REQ } from './viewer-lib.mjs';
const S = suite(4335, 4370), { t, getH, viewer, rowsReady, loadedText } = S;
const chips = (p) => p.locator('.fchip').allInnerTexts();

async function panel({ view = '', width = 320, usual = { purchreqtable: REQ } } = {}) {
  const s = await viewer(''); // stores the environments
  await s.evaluate(async (m) => chrome.storage.local.set({ ui: { usualEntity: m, selectedEnv: 'e-uat' } }), usual);
  await s.close();
  const p = await getH().context.newPage();
  await p.setViewportSize({ width, height: view ? 280 : 400 });
  await p.goto(getH().extUrl('src/panel/panel.html') + view);
  await p.waitForSelector('#env-bar .bar-head');
  return p;
}

for (const key of ['Enter', 'Shift+Enter']) {
  t(`panel: a name and a number, ${key}: that one record, as a normal filter that survives reload`, async () => {
    const p = await panel();
    await p.locator('.search').fill('PurchReqTable PR-4003');
    await p.locator('.item.open').waitFor();
    assert.equal(await p.locator('.section-label').first().innerText(), 'Find PR-4003 in PurchReqTable');
    assert.equal(await p.locator('.item.open .desc').innerText(), `through ${REQ}`);
    const [v] = await Promise.all([getH().context.waitForEvent('page'), p.keyboard.press(key)]);
    await rowsReady(v);
    assert.equal(await v.locator('.cg-row').count(), 1);
    assert.match((await chips(v)).join(), /PurchReqId = PR-4003/);
    assert.ok(!/find=/.test(v.url()) && /f=PurchReqId\.eq\.PR-4003/.test(v.url()), v.url());
    await v.reload(); await rowsReady(v);
    assert.equal(await loadedText(v), '1 rows (all)');
    const recent = JSON.stringify(await p.evaluate(() => chrome.storage.local.get('recent')));
    assert.match(recent, /PurchReqTable/);
    assert.ok(!/PR-4003/.test(recent), 'the value is not kept in Recent');
    await v.close(); await p.close();
  });
}

t('popup: the row is first and fits; an entity works with e:', async () => {
  const p = await panel({ view: '?view=popup', width: 520 });
  await p.locator('.search').fill('e:CustomersV3Entity C-2000');
  await p.locator('.item.open').waitFor();
  assert.equal(await p.locator('.item.open .dest').innerText(), 'Entity');
  assert.equal(await p.locator('.item.open').getAttribute('aria-selected'), 'true');
  const [v] = await Promise.all([getH().context.waitForEvent('page'), p.keyboard.press('Enter')]);
  await rowsReady(v);
  assert.equal(await v.locator('.cg-row').count(), 1);
  await v.close();
});

t('the entity list: pick one, and the value is still found; Back keeps it', async () => {
  const p = await viewer('env=e-uat&table=PurchReqTable&find=PR-4003&pick=1', { catalog: true });
  await p.locator('#table-lead').waitFor();
  assert.match(await p.locator('#table-lead').innerText(), /Pick an entity to find PR-4003 in\./);
  await p.locator('.tbl-row.item', { hasText: REQ }).click();
  await rowsReady(p);
  assert.equal(await p.locator('.cg-row').count(), 1);
  await p.goBack();
  await p.locator('#table-lead').waitFor();
  assert.match(await p.locator('#table-lead').innerText(), /find PR-4003/);
  await p.close();
});

t('wildcard, nothing found, and a key the value does not fit', async () => {
  const w = await viewer(`env=e-uat&entity=${REQ}&find=PR-400*`);
  await rowsReady(w);
  assert.equal(await loadedText(w), '4 rows (all)');
  await w.evaluate((e) => { location.hash = `env=e-uat&entity=${e}&find=PR-4003`; }, REQ);
  await w.waitForFunction(() => document.querySelectorAll('.cg-row').length === 1);
  assert.equal((await chips(w)).length, 1, 'a new value replaces the old filter');
  await w.close();
  const n = await viewer(`env=e-uat&entity=${REQ}&find=NOPE-1`);
  await n.locator('.gstate', { hasText: 'No rows match in USMF' }).waitFor();
  assert.equal(await n.locator('#all-companies').count(), 1);
  assert.match(await n.locator('#find-note').innerText(), /NOPE-1 was not found in .*, in any company\. Looked in PurchReqId/);
  await n.close();
});

t('the row fits a 240 px panel', async () => {
  const p = await panel({ width: 240 });
  await p.locator('.search').fill('PurchReqTable PR-4003');
  await p.locator('.item.open').waitFor();
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await p.close();
  if (!process.env.SHOT) return;
  const b = await panel({ view: '?view=popup', width: 520 });
  await b.emulateMedia({ colorScheme: 'dark' });
  await b.locator('.search').fill('PurchReqTable PR-4003');
  await b.locator('.item.open').waitFor();
  await b.screenshot({ path: 'docs/screens/popup-find.png' });
  await b.close();
});

t('a table without catalog or usual entity goes to its well-known entity; Back does not bounce', async () => {
  const p = await viewer('env=e-uat&table=CustTable&find=C-2000');
  await rowsReady(p);
  assert.match((await chips(p)).join(), /CustomerAccount = C-2000/);
  await p.close();
  const l = await viewer('env=e-uat&table=CustTable');
  await l.locator('.tbl-row.item', { hasText: 'CustomersV3Entity' }).waitFor();
  await l.close();
});

t('not the key: another field, then part of the key, each said on screen', async () => {
  const p = await viewer('env=e-uat&table=PurchTable&find=V-1000');
  await rowsReady(p);
  assert.match((await chips(p)).join(), /OrderVendorAccountNumber = V-1000/);
  await p.evaluate(() => { location.hash = 'env=e-uat&entity=CustomersV3Entity&find=2000'; });
  await p.locator('#find-note', { hasText: 'showing values that contain it' }).waitFor();
  await rowsReady(p);
  assert.match((await chips(p)).join(), /CustomerAccount contains 2000/);
  await p.locator('.fchip button').first().click();
  await p.waitForFunction(() => !document.querySelector('#find-note'));
  await p.close();
});

t('only in another company: all companies are shown, and it says so', async () => {
  const p = await viewer('env=e-uat&entity=CustomersV3Entity&find=C-2000&cmp=ZZZZ');
  await p.locator('#find-note', { hasText: 'Not in ZZZZ: showing all companies.' }).waitFor();
  await rowsReady(p);
  assert.ok((await chips(p)).some((c) => /All companies/.test(c)));
  await p.close();
});

t('signed out while finding: the message, and the value survives the retry', async () => {
  const { signOut, signIn } = S;
  await signOut('uat');
  const p = await viewer('env=e-uat&entity=CustomersV3Entity&find=C-2000');
  await p.locator('.problem', { hasText: 'Not signed in' }).waitFor();
  await signIn('uat');
  await p.locator('.problem button', { hasText: 'Retry' }).click().catch(() => {});
  await rowsReady(p);
  assert.match((await chips(p)).join(), /C-2000/);
  await p.close();
});
