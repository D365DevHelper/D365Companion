// The toolbar box, second pass: Escape in every state (default prevented, focus back to the search field), failed opens say so, Add this site
// goes to Options, nothing to show without an environment, and the REAL popup opened from the worker. Run: node tools/pack.mjs test && node --test test/e2e/popup2.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, playwrightAvailable } from './harness.mjs';
import { PORT } from '../mock/server.mjs';

const ok = await playwrightAvailable();
const sample = JSON.parse(readFileSync(new URL('../../examples/routes.sample.json', import.meta.url), 'utf8').replaceAll(':4300', ':' + PORT));
const route = (id, name, target) => ({ id, type: 'route', name, target, company: null, params: {}, q: null, tags: [], onlyEnvs: null, overrides: {} });
const doc = (envs = sample.environments) => ({ companion: 1, environments: envs, settings: { pageSize: 200, pinnedEnvs: 4 },
  routes: { id: 'root', type: 'folder', name: '', children: [route('r1', 'Vendor', { kind: 'mi', name: 'VendTable' }), route('r2', 'Customer', { kind: 'mi', name: 'CustTable' })] } });

let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);
const seed = (d) => h.worker.evaluate(async (x) => { await chrome.storage.local.clear(); await chrome.storage.local.set({ doc: x }); }, d);
async function popup(d = doc()) {
  await seed(d);
  const p = await h.popup();
  await p.waitForSelector('#env-bar .bar-head');
  await p.locator('.item, .empty').first().waitFor();
  // window.close() is only allowed on pages a script opened: count the calls instead.
  await p.evaluate(() => { window.__closed = 0; window.close = () => { window.__closed++; }; window.__dp = []; addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__dp.push(e.defaultPrevented); }); });
  return p;
}
const closed = (p) => p.evaluate(() => window.__closed);
const dp = (p) => p.evaluate(() => window.__dp.splice(0));
const active = (p) => p.evaluate(() => document.activeElement.id || document.activeElement.className);
const menuItem = (p, name) => p.getByRole('menuitem', { name });

t('Escape: text clears alone, a menu closes alone, a rename ends alone; each hands the keys back to the search field; then an empty field closes', async () => {
  const p = await popup();
  await p.locator('#go-search').fill('Vend');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#go-search').inputValue(), '');
  assert.deepEqual([await dp(p), await closed(p), p.isClosed()], [[true], 0, false], 'the key was consumed: the browser would not close the box');
  await p.locator('.item', { hasText: 'Vendor' }).click({ button: 'right' });
  await p.locator('.menu').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.menu').count(), 0);
  assert.deepEqual([await dp(p), await closed(p), await active(p)], [[true], 0, 'go-search']);
  await p.keyboard.type('abc'); // typing goes on
  assert.equal(await p.locator('#go-search').inputValue(), 'abc');
  await p.keyboard.press('Escape'); await dp(p);
  for (const end of ['Escape', 'Enter']) {
    await p.locator('.item', { hasText: 'Vendor' }).click({ button: 'right' });
    await menuItem(p, 'Rename').click();
    const box = p.locator('input.rename');
    await box.waitFor();
    await box.evaluate((e) => e.addEventListener('keydown', (k) => { window.__dp.push(k.defaultPrevented); }));
    await p.keyboard.press(end);
    await box.waitFor({ state: 'detached' });
    assert.deepEqual([await dp(p), await closed(p), await active(p)], [[true], 0, 'go-search'], `rename ended with ${end}`);
  }
  await p.keyboard.press('Escape');
  assert.equal(await closed(p), 1, 'nothing open, nothing typed: the box closes');
  await p.close();
});

t('a failed open says so and keeps the box; a Recent that cannot be stored does not stop the page', async () => {
  const p = await popup();
  await p.evaluate(() => { chrome.runtime.sendMessage = async () => null; });
  await p.locator('#go-search').fill('Vendor');
  await p.locator('.item', { hasText: 'Vendor' }).first().waitFor();
  await p.keyboard.press('Enter');
  assert.equal(await p.locator('#go-note[role="status"]').innerText(), 'The page could not be opened.');
  assert.deepEqual([await closed(p), p.isClosed()], [0, false]);
  await p.evaluate(() => { chrome.runtime.sendMessage = async () => ({ error: 'No tab to use.' }); });
  await p.keyboard.press('Enter');
  await p.locator('#go-note', { hasText: 'No tab to use.' }).waitFor();
  await p.locator('#go-search').fill('Vendo');
  await p.locator('#go-note').waitFor({ state: 'detached' });
  await p.reload();
  await p.waitForSelector('.item');
  await p.evaluate(() => { window.__closed = 0; window.close = () => { window.__closed++; }; chrome.storage.local.set = async () => { throw new Error('quota'); }; });
  await p.locator('#go-search').fill('Customer');
  await p.locator('.item', { hasText: 'Customer' }).first().waitFor();
  const pg = await Promise.all([h.context.waitForEvent('page'), p.keyboard.press('Enter')]).then(([x]) => x);
  await pg.waitForURL(/mi=CustTable/);
  assert.equal(await closed(p), 1);
  await Promise.all([pg.close(), p.close()]);
});

t('no environment: no foot, the primary button has the focus; with one the foot is on the bar tier; Add this site opens Options with the address', async () => {
  const p = await popup(doc([]));
  assert.equal(await p.locator('#popup-foot').count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Open Options');
  await p.close();
  const q = await popup();
  assert.equal(await q.locator('#popup-foot').evaluate((e) => e.classList.contains('s-bar')), true);
  await q.close();
  const f = await h.fnoTab('uat', 'PurchTable'); // an F&O address not saved as an environment
  const id = await h.worker.evaluate(async (u) => (await chrome.tabs.query({})).find((x) => x.url === u).id, f.url());
  await seed(doc([]));
  const r = await h.context.newPage();
  await r.goto(h.extUrl(`src/panel/panel.html?view=popup&tab=${id}`));
  await r.evaluate(() => { window.__closed = 0; window.close = () => { window.__closed++; }; });
  const o = await Promise.all([h.context.waitForEvent('page'), r.getByRole('button', { name: 'Add this site' }).click()]).then(([x]) => x);
  await o.waitForURL(/options\.html#add=/);
  assert.equal(await o.locator('#env-url').inputValue(), `http://uat.fno.localhost:${PORT}`);
  assert.equal(await closed(r), 1, 'the box closes; Options does the saving');
  assert.deepEqual(await h.worker.evaluate(async () => (await chrome.storage.local.get('doc')).doc.environments), [], 'nothing saved without the user');
  await Promise.all([f.close(), r.close(), o.close()]);
});

// The real popup is a page target Playwright does not list in context.pages(): drive it over CDP (Target.sendMessageToTarget).
async function realPopup(ctx) {
  await seed(doc());
  const anchor = await h.context.newPage();
  await anchor.goto('about:blank');
  await anchor.bringToFront();
  try { await h.worker.evaluate(() => chrome.action.openPopup()); } catch (e) { ctx.skip(`action.openPopup cannot be scripted in this Chromium: ${String(e.message).slice(0, 100)}`); return null; }
  const cdp = await h.context.newCDPSession(anchor);
  const find = async () => (await cdp.send('Target.getTargets')).targetInfos.find((x) => /panel\.html\?view=popup$/.test(x.url));
  let target = null;
  for (let i = 0; i < 30 && !(target = await find()); i++) await new Promise((r) => setTimeout(r, 100));
  if (!target) { ctx.skip('the real popup page was not found among the browser targets'); return null; }
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  let n = 0; const waiting = new Map();
  cdp.on('Target.receivedMessageFromTarget', (e) => { const m = JSON.parse(e.message); waiting.get(m.id)?.(m); });
  const call = (method, params = {}) => new Promise((res) => { const id = ++n; waiting.set(id, res); cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }); });
  const value = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
  const key = async (k, code, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }); };
  return { value, key, call, alive: async () => !!(await find()), done: () => anchor.close() };
}

t('the real popup (chrome.action.openPopup, driven over CDP): Escape with text clears it and the popup stays open', async (ctx) => {
  const pop = await realPopup(ctx);
  if (!pop) return;
  for (let i = 0; i < 40 && !(await pop.value("document.querySelectorAll('.item').length")); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await pop.value("document.activeElement.id"), 'go-search', 'the cursor is in the search field');
  await pop.call('Input.insertText', { text: 'Vend' });
  assert.equal(await pop.value("document.getElementById('go-search').value"), 'Vend');
  await pop.key('Escape', 'Escape', 27);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(await pop.alive(), true, 'Escape with text does not close the popup');
  assert.equal(await pop.value("document.getElementById('go-search').value"), '');
  await pop.key('Escape', 'Escape', 27); // empty field, nothing open: now it closes
  for (let i = 0; i < 30 && (await pop.alive()); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await pop.alive(), false, 'Escape with an empty field closes the popup');
  await pop.done();
});
