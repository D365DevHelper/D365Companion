// WP5: "This page" mode + in-page overlay (plan 3.2, 3.5). T4-T7. Run: node tools/pack.mjs test && node --test test/e2e/page.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, playwrightAvailable } from './harness.mjs';

const ok = await playwrightAvailable();
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);
let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });

const env = (key, kind, order, expected) => ({ id: 'e-' + key, name: key.toUpperCase(), short: key.toUpperCase(), kind, origin: h.hostOf(key),
  defaultCompany: 'USMF', expectedCompanies: expected, lng: null, appConnection: null, order });
const doc = (envs) => ({ companion: 1, environments: envs, settings: { pageSize: 200, pinnedEnvs: 4 }, routes: { id: 'root', type: 'folder', name: '', children: [] } });
const ALL = () => doc([env('dev', 'dev', 1, []), env('uat', 'uat', 2, ['USMF']), env('prod', 'prod', 3, ['USMF'])]);

/** Store `d` and wait until the background registered a content script for each env. */
async function setDoc(d) {
  const p = await h.panel();
  await p.evaluate(async (x) => { await chrome.storage.session?.clear(); await chrome.storage.local.set({ doc: x }); }, d);
  await p.close();
  const ids = d.environments.map((e) => e.id).sort();
  for (let i = 0; i < 50; i++) {
    const have = (await h.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then((r) => r.map((s) => s.id)))).sort();
    if (JSON.stringify(have) === JSON.stringify(ids)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('content scripts not registered');
}
/** Evaluate in the extension's isolated world of `page` (the overlay root is closed: invisible to the page). */
async function iso(page, expr) {
  const cdp = await h.context.newCDPSession(page), ctxs = [];
  cdp.on('Runtime.executionContextCreated', (e) => ctxs.push(e.context));
  await cdp.send('Runtime.enable');
  const c = ctxs.find((x) => x.origin.startsWith('chrome-extension://' + h.extId));
  if (!c) { await cdp.detach(); return undefined; }
  const r = await cdp.send('Runtime.evaluate', { expression: expr, contextId: c.id, returnByValue: true, awaitPromise: true });
  await cdp.detach();
  return r.result.value;
}
const overlay = (page) => iso(page, `(() => { const o = __d365c.overlay.root; return [...o.children].filter((e) => e.style.display !== 'none').map((e) => ({ cls: e.className, text: e.textContent, h: e.style.height, wrong: e.dataset.wrong || '' })); })()`);
const tagOf = async (page) => {
  for (let i = 0; i < 40; i++) { const x = (await overlay(page))?.find((o) => /^tag(\s|$)/.test(o.cls) && o.text); if (x) return x; await new Promise((r) => setTimeout(r, 100)); }
};

async function panelFor(f, d) {
  const id = await h.worker.evaluate(async (u) => (await chrome.tabs.query({})).find((x) => x.url === u).id, f.url());
  const p = await h.context.newPage();
  await p.goto(h.extUrl('src/panel/panel.html') + '?tab=' + id);
  await p.waitForSelector('#env-bar');
  await p.locator('.tab[data-mode=page]').click();
  await p.waitForFunction(() => document.querySelector('#page-mode').innerText.trim().length > 0);
  return p;
}
const seedCatalog = (p) => p.evaluate(async (u) => (await import(u)).saveCatalog({ stamp: 't', tables: [{ name: 'PurchTable', fields: 84 }], entities: [], menuItems: [] }, 'file'), h.extUrl('src/shared/catalog.js'));

t('T7: strip and tag by kind; PROD is 6 px "PRODUCTION"; wrong company warns', async () => {
  await setDoc(ALL());
  const prod = await h.fnoTab('prod', 'PurchTable');
  await prod.waitForSelector('d365c-overlay', { state: 'attached' });
  const tag = await tagOf(prod);
  assert.equal(tag.text, 'PRODUCTION \u00b7 USMF');
  assert.equal((await overlay(prod)).find((x) => x.cls === 'strip prod').h, '');
  assert.equal(tag.wrong, '');
  assert.ok(tag.cls.split(' ').includes('prod'), 'the PRODUCTION tag is drawn at full opacity (class prod)');
  const uat = await h.fnoTab('uat', 'PurchTable', { cmp: 'DEMF' });
  await uat.waitForSelector('d365c-overlay', { state: 'attached' });
  const w = await tagOf(uat);
  assert.equal(w.text, 'UAT \u00b7 DEMF, expected USMF');
  assert.equal(w.wrong, '1');
  assert.equal(await uat.evaluate(() => document.querySelector('d365c-overlay').shadowRoot), null, 'root is closed');
  await Promise.all([prod.close(), uat.close()]);
});

t('nothing is injected on a host that is not an added environment', async () => {
  await setDoc(doc([env('uat', 'uat', 1, [])]));
  const dev = await h.fnoTab('dev', 'PurchTable');
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(await dev.locator('d365c-overlay').count(), 0);
  assert.equal(await iso(dev, 'typeof __d365c'), undefined, 'no isolated world of the extension');
  const reg = await h.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then((r) => r.map((s) => s.matches).flat()));
  assert.deepEqual(reg.map((m) => new URL(m.replace('/*', '/')).hostname), ['uat.fno.localhost']);
  const uat = await h.fnoTab('uat', 'PurchTable');
  await uat.waitForSelector('d365c-overlay', { state: 'attached' });
  await Promise.all([dev.close(), uat.close()]);
});

t('This page on a tab that is not an environment', async () => {
  await setDoc(doc([env('uat', 'uat', 1, [])]));
  const dev = await h.fnoTab('dev', 'PurchTable');
  const p = await panelFor(dev);
  assert.match(await p.locator('#page-mode').innerText(), /This tab is not one of your environments\./);
  assert.equal(await p.getByRole('button', { name: 'Add this site' }).count(), 1);
  assert.equal(await p.locator('#diag').isVisible(), false);
  // added right here (no Options tab), and the page tools start on the already open tab without a reload
  const pages = h.context.pages().length;
  await p.getByRole('button', { name: 'Add this site' }).click();
  await p.locator('#page-mode').getByText(/^Added DEV\./).waitFor();
  await p.waitForSelector('#page-mode .toolbar:not(.hidden)');
  assert.equal(h.context.pages().length, pages);
  assert.equal(await p.locator('#diag').isVisible(), true);
  await Promise.all([dev.close(), p.close()]);
});

t('T6: Open in PROD keeps mi, cmp and q in one click', async () => {
  await setDoc(ALL());
  const uat = await h.fnoTab('uat', 'PurchTable', { cmp: 'DEMF', extra: '&q=' + encodeURIComponent("VendAccount eq 'US-101'") });
  const p = await panelFor(uat);
  await p.waitForSelector('#page-mode .openin .chip');
  assert.deepEqual(await p.locator('#page-mode .openin .chip').allInnerTexts(), ['DEV', 'PROD']);
  assert.equal(await p.locator('#page-mode .idrow[data-kind="menu item"]').innerText().then((s) => s.split('\n')[0]), 'PurchTable');
  const [n] = await Promise.all([h.context.waitForEvent('page'), p.locator('#page-mode .chip', { hasText: 'PROD' }).click()]);
  await n.waitForLoadState();
  const u = new URL(n.url());
  assert.equal(u.origin, h.hostOf('prod'));
  assert.deepEqual([u.searchParams.get('mi'), u.searchParams.get('cmp'), u.searchParams.get('q')], ['PurchTable', 'DEMF', "VendAccount eq 'US-101'"]);
  await Promise.all([n.close(), uat.close(), p.close()]);
});

t('T4: Find on page rings the Vendor account control; Inspect card, likely field, guide step', async () => {
  await setDoc(ALL());
  const f = await h.fnoTab('uat', 'PurchTable');
  await f.waitForSelector('d365c-overlay', { state: 'attached' });
  const p = await panelFor(f);
  await seedCatalog(p);
  await p.waitForSelector('#page-mode .toolbar:not(.hidden)');
  await p.locator('#page-mode input[type=search]').fill('Vendor account');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => true);
  const ring = async () => (await overlay(f)).filter((x) => x.cls.includes('ring') || x.cls === 'lbl');
  for (let i = 0; i < 20 && !(await ring()).length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await ring()).find((x) => x.cls === 'lbl').text, 'Vendor account');
  await p.locator('#page-mode input[type=search]').fill('No such label'); await p.keyboard.press('Enter');
  await p.getByText('Not on this page').first().waitFor();
  // Inspect: pick the control; the click must not reach the page
  await f.evaluate(() => { window.__clicks = 0; document.addEventListener('click', () => window.__clicks++); });
  await p.locator('#page-mode').getByRole('button', { name: 'Inspect' }).click();
  await p.locator('#page-mode button[aria-pressed="true"]', { hasText: 'Inspect' }).waitFor(); // the toggle waits for the tab's reply
  await f.bringToFront();
  await f.locator('[data-dyn-controlname="PurchTable_OrderAccount"] input').click();
  const card = p.locator('#page-mode [data-kind="control"]');
  await card.waitFor();
  assert.equal(await f.evaluate(() => window.__clicks), 0, 'pick click swallowed');
  const txt = await p.locator('#page-mode').innerText();
  assert.match(txt, /Vendor account[\s\S]*PurchTable_OrderAccount[\s\S]*Input[\s\S]*PurchTable\.OrderAccount/);
  assert.equal(await p.getByRole('button', { name: 'Inspect' }).getAttribute('aria-pressed'), 'false', 'off after the pick');
  await f.locator('[data-dyn-controlname="PurchTable_OrderAccount"] input').click(); // inspect is off: reaches the page
  assert.equal(await f.evaluate(() => window.__clicks), 1);
  // T5: copy
  await p.bringToFront();
  // clipboard read is not grantable to an extension page headlessly: capture what the copy button hands to the clipboard API
  await p.evaluate(() => { window.__copied = null; Object.defineProperty(navigator.clipboard, 'writeText', { value: async (v) => { window.__copied = v; }, configurable: true }); });
  await card.getByRole('button').click();
  assert.equal(await p.evaluate(() => window.__copied), 'PurchTable_OrderAccount');
  // guide step that uses this form, then Show on page
  const g = p.locator('#page-mode .guide[data-process="purchase-order-to-invoice"]');
  await g.waitFor();
  await g.locator('.step[data-step="confirm"] .act', { hasText: 'Purchase > Confirm' }).getByRole('button', { name: 'Show on page' }).click();
  for (let i = 0; i < 20 && (await ring()).find((x) => x.cls === 'lbl')?.text !== 'Confirm'; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await ring()).find((x) => x.cls === 'lbl').text, 'Confirm', 'Show on page rings the button');
  // "Not on this page" for an action that is not on the mock form
  await g.locator('.step[data-step="submit"] button', { hasText: 'Show on page' }).click();
  await g.locator('.step[data-step="submit"]').getByText('Not on this page').waitFor();
  await Promise.all([f.close(), p.close()]);
});

t('Escape on the page turns Inspect off', async () => {
  await setDoc(ALL());
  const f = await h.fnoTab('dev', 'PurchTable');
  await f.waitForSelector('d365c-overlay', { state: 'attached' });
  const p = await panelFor(f);
  await p.waitForSelector('#page-mode .toolbar:not(.hidden)');
  await p.getByRole('button', { name: 'Inspect' }).click();
  await f.bringToFront(); await f.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('#page-mode [aria-pressed]').getAttribute('aria-pressed') === 'false');
  await Promise.all([f.close(), p.close()]);
});

t('Switch company in the ... menu reloads the same tab with the other cmp', async () => {
  const d = ALL(); d.environments[1].expectedCompanies = ['USMF', 'DEMF'];
  await setDoc(d);
  const uat = await h.fnoTab('uat', 'PurchTable', { cmp: 'DEMF' });
  const p = await panelFor(uat);
  await p.waitForSelector('#page-mode .openin .chip');
  await p.locator('#page-mode').getByRole('button', { name: 'More' }).click();
  assert.equal(await p.getByRole('menuitem', { name: 'Switch company to DEMF' }).count(), 0, 'the current company is not offered');
  await Promise.all([uat.waitForURL(/cmp=USMF/), p.getByRole('menuitem', { name: 'Switch company to USMF' }).click()]);
  assert.equal(new URL(uat.url()).searchParams.get('mi'), 'PurchTable');
  await Promise.all([uat.close(), p.close()]);
});

t('WP9: PROD in another company warns by default (no expected companies set), strongly: tag and panel bar', async () => {
  await setDoc(doc([env('uat', 'uat', 1, []), env('prod', 'prod', 2, [])]));
  const prod = await h.fnoTab('prod', 'PurchTable', { cmp: 'DEMF' });
  await prod.waitForSelector('d365c-overlay', { state: 'attached' });
  const w = await tagOf(prod);
  assert.equal(w.text, 'PRODUCTION \u00b7 DEMF, expected USMF');
  assert.equal(w.wrong, '1');
  assert.ok(w.cls.includes('wrong') && w.cls.includes('prod'));
  const big = await iso(prod, `(() => { const t = [...__d365c.overlay.root.children].find((e) => e.className.startsWith('tag')); const s = getComputedStyle(t); return [s.fontSize, s.opacity]; })()`);
  assert.deepEqual(big, ['15px', '1'], 'bigger than the 11px tag, full opacity');
  const p = await panelFor(prod);
  const bar = await p.locator('#env-bar .company').innerText();
  assert.match(bar, /DEMF, expected USMF/);
  assert.equal(await p.locator('#env-bar .company.warn').count(), 1);
  assert.equal(await p.locator('#env-bar.prod .envbtn').count(), 0, 'This page: the head is about the tab, no selector');
  await p.locator('.tab[data-mode=go]').click();
  assert.match(await p.locator('#env-bar .company.warn').innerText(), /PROD tab: PRODUCTION . DEMF, expected USMF/, 'warns in Go with UAT selected');
  const quiet = await h.fnoTab('uat', 'PurchTable', { cmp: 'DEMF' });
  await quiet.waitForSelector('d365c-overlay', { state: 'attached' });
  assert.equal((await tagOf(quiet)).wrong, '', 'UAT without expected companies does not warn');
  await Promise.all([prod.close(), quiet.close(), p.close()]);
});

t('WP9: the guide is short by default, says which steps are on other pages, and names its heading', async () => {
  await setDoc(ALL());
  const f = await h.fnoTab('uat', 'PurchTable');
  await f.waitForSelector('d365c-overlay', { state: 'attached' });
  const p = await panelFor(f);
  const g = p.locator('#page-mode .guide[data-process="purchase-order-to-invoice"]');
  await g.locator('.step[data-step="confirm"]').waitFor();
  assert.match(await p.locator('#page-mode .guides .section-label').first().innerText(), /Steps of processes that use this page/);
  assert.match(await g.locator('.step[data-step="create"] .step-title').innerText(), /^Step 1/);
  assert.match(await g.locator('.gap').first().innerText(), /Step 3 is on another page\./);
  const h1 = await g.locator('.step[data-step="create"] .clamp').first().evaluate((e) => e.getBoundingClientRect().height);
  await g.locator('.step[data-step="create"] .more-btn').first().click();
  const h2 = await g.locator('.step[data-step="create"] .clamp').first().evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(h2 > h1, `clamped ${h1}px, full ${h2}px`);
  await Promise.all([f.close(), p.close()]);
});

t('WP9: a class-runner page offers no PROD chip and no company switch in PROD (the background refuses it anyway)', async () => {
  await setDoc(ALL());
  const f = await h.fnoTab('dev', 'SysClassRunner', { extra: '&cls=Foo' });
  await f.waitForSelector('d365c-overlay', { state: 'attached' });
  const p = await panelFor(f);
  await p.waitForSelector('#page-mode .openin .chip');
  assert.deepEqual(await p.locator('#page-mode .openin .chip').allInnerTexts(), ['UAT'], 'PROD is not offered');
  await Promise.all([f.close(), p.close()]);
});

const stored = (p) => p.evaluate(async () => (await chrome.storage.local.get('doc')).doc.routes.children);
async function addToPages(p) {
  await p.locator('#page-mode').getByRole('button', { name: 'More' }).click();
  await p.getByRole('menuitem', { name: 'Add to pages' }).click();
}

t('Add to pages saves what "+" saves (table link, filter), says where, and does not save twice', async () => {
  await setDoc(ALL());
  const f = await h.fnoTab('uat', 'SysTableBrowser', { extra: '&TableName=VendTable' });
  const p = await panelFor(f);
  await p.waitForSelector('#page-mode .toolbar:not(.hidden)');
  await addToPages(p);
  await p.getByRole('menuitem', { name: 'No heading' }).click();
  await p.getByText('Added under No heading.').waitFor();
  assert.deepEqual((await stored(p)).map((r) => r.target), [{ kind: 'table', name: 'VendTable', via: 'browser' }]);
  await addToPages(p);
  await p.getByText('Already saved under No heading.').waitFor();
  assert.equal((await stored(p)).length, 1);
  await f.goto(`${h.hostOf('uat')}/?cmp=USMF&mi=PurchTable&q=${encodeURIComponent('PurchId=PO1')}`);
  await p.locator('#page-mode .idrow', { hasText: 'PurchTable' }).first().waitFor();
  await p.waitForSelector('#page-mode .toolbar:not(.hidden)');
  await addToPages(p);
  await p.getByRole('menuitem', { name: 'New heading...' }).click();
  await p.locator('input.heading-name').fill('Procurement');
  await p.keyboard.press('Enter');
  await p.getByText('Added under Procurement.').waitFor();
  const link = (await stored(p)).at(-1).children[0];
  assert.deepEqual([link.target.name, link.q], ['PurchTable', 'PurchId=PO1']);
  await Promise.all([f.close(), p.close()]);
});

t('page tools not running: Reload tab brings them back; one environment has no "Open in:" label', async () => {
  await setDoc(doc([env('uat', 'uat', 1, [])]));
  const f = await h.fnoTab('uat', 'PurchTable');
  const p = await panelFor(f);
  await p.waitForSelector('#page-mode .toolbar:not(.hidden)');
  assert.equal(await p.locator('#page-mode .openin').isVisible(), false);
  await new Promise((r) => setTimeout(r, 3200));
  await p.evaluate(() => chrome.storage.session.clear());
  await p.getByText('Page tools are not running on this tab.').waitFor();
  await p.getByRole('button', { name: 'Reload tab' }).click();
  await p.waitForSelector('#page-mode .toolbar:not(.hidden)');
  await Promise.all([f.close(), p.close()]);
});

t('240 px: control and action names wrap, Find on page has its own line', async () => {
  await setDoc(ALL());
  const f = await h.fnoTab('uat', 'PurchTable');
  const p = await panelFor(f);
  await p.setViewportSize({ width: 240, height: 700 });
  await p.waitForSelector('#page-mode .guide .act');
  const cut = await p.locator('#page-mode .act > span, #page-mode .idrow > .grow').evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
  assert.equal(cut, 0);
  const [find, inspect] = await Promise.all([p.locator('#page-mode input[type=search]').boundingBox(), p.getByRole('button', { name: 'Inspect' }).boundingBox()]);
  assert.ok(find.y >= inspect.y + inspect.height && find.width > 200, JSON.stringify({ find, inspect }));
  for (const scheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme: scheme });
    if (process.env.PAGE_SHOT) await p.screenshot({ path: `${process.env.PAGE_SHOT}-${scheme}.png` });
  }
  await Promise.all([f.close(), p.close()]);
});
