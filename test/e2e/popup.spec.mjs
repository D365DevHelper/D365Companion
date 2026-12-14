// Toolbar search box (panel.html?view=popup, 520 x 280). Run: node tools/pack.mjs test && node --test test/e2e/popup.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, playwrightAvailable } from './harness.mjs';
import { PORT } from '../mock/server.mjs';

const ok = await playwrightAvailable();
const sample = JSON.parse(readFileSync(new URL('../../examples/routes.sample.json', import.meta.url), 'utf8').replaceAll(':4300', ':' + PORT));
const route = (id, name, target) => ({ id, type: 'route', name, target, company: null, params: {}, q: null, tags: [], onlyEnvs: null, overrides: {} });
const TREE = [
  route('r1', 'Purchase order', { kind: 'mi', name: 'PurchTable' }),
  route('r3', 'Class demo', { kind: 'class', name: 'SysDemo' }),
  route('r4', 'Vendor', { kind: 'mi', name: 'VendTable' }),
  route('r5', 'Customer', { kind: 'mi', name: 'CustTable' }),
];
const doc = (envs = sample.environments, settings = {}) => ({ companion: 1, environments: envs, settings: { pageSize: 200, pinnedEnvs: 4, ...settings }, routes: { id: 'root', type: 'folder', name: '', children: TREE } });

let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);

async function seed(d, ui) {
  await h.worker.evaluate(async ([x, u]) => { await chrome.storage.local.clear(); await chrome.storage.local.set({ doc: x, ...(u ? { ui: u } : {}) }); }, [d, ui]);
}
async function popup(d = doc(), ui) {
  await seed(d, ui);
  const p = await h.popup();
  await p.waitForSelector('#env-bar .bar-head');
  await p.locator('.item').first().waitFor();
  return p;
}
const storedUi = () => h.worker.evaluate(async () => (await chrome.storage.local.get('ui')).ui);
const popupUrl = () => h.worker.evaluate(() => chrome.action.getPopup({}));
const setIconClick = (v) => h.worker.evaluate(async (v0) => {
  const { doc } = await chrome.storage.local.get('doc');
  doc.settings = { ...doc.settings, iconClick: v0 };
  await chrome.storage.local.set({ doc });
}, v);
const until = async (fn, want) => { for (let i = 0; i < 40; i++) { if ((await fn()) === want) return want; await new Promise((r) => setTimeout(r, 100)); } return fn(); };

t('layout: tabs hidden, search focused, selector and foot present, one head line, no sideways overflow', async () => {
  const p = await popup();
  assert.equal(await p.evaluate(() => document.documentElement.classList.contains('popup')), true);
  assert.equal(await p.locator('#mode-tabs').isVisible(), false);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'go-search');
  assert.deepEqual(await p.locator('.envbtn').allInnerTexts(), ['DEV', 'UAT', 'PROD']);
  assert.match(await p.locator('#env-bar').innerText(), /Open links in/);
  assert.equal(await p.locator('#side-panel').innerText(), 'Side panel');
  assert.match(await p.locator('#popup-foot').innerText(), /Enter opens · Ctrl\+Enter in a new tab · Esc closes/);
  const tops = await p.locator('#env-bar .bar-head > *').evaluateAll((l) => new Set(l.map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); })).size);
  assert.equal(tops, 1, 'head on one line');
  assert.equal(await p.evaluate(() => [document.documentElement.scrollWidth, document.body.scrollHeight]).then((r) => r.join('x')), '520x280');
  await p.close();
});

t('many environments: head wraps, nothing overflows sideways', async () => {
  const names = ['Development', 'Build', 'Test', 'Integration', 'Training', 'Acceptance', 'Pre-production', 'Production'];
  const envs = names.map((n, i) => ({ ...sample.environments[0], id: 'e' + i, name: n, short: 'E' + i, order: i, origin: `http://e${i}.fno.localhost:${PORT}` }));
  const p = await popup(doc(envs));
  assert.deepEqual(await p.locator('.envbtn').allInnerTexts(), names.map((_, i) => 'E' + i), 'short names in the box');
  assert.equal(await p.locator('.envbtn').first().getAttribute('title'), 'Open links in Development (Alt+1)', 'the full name stays in the title');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 520);
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('#env-bar *')].every((e) => e.getBoundingClientRect().right <= 521)), true);
  await p.close();
});

t('PRODUCTION marking and red head when PROD is selected', async () => {
  const p = await popup();
  await p.locator('.envbtn', { hasText: 'PROD' }).click();
  assert.equal(await p.locator('#env-bar').evaluate((e) => e.classList.contains('prod')), true);
  assert.match(await p.locator('#env-bar .company').innerText(), /PRODUCTION/);
  await p.close();
});

t('typing a saved name + Enter opens the page, writes Recent, closes the popup; ui.mode is not touched', async () => {
  const p = await popup(doc(), { mode: 'page' });
  assert.equal(await p.locator('#page-mode').isVisible(), false, 'never mounts This page');
  await p.locator('#go-search').fill('Vendor');
  await p.locator('.item', { hasText: 'Customer' }).waitFor({ state: 'detached' });
  const closed = new Promise((r) => p.once('close', r));
  const [pg] = await Promise.all([h.context.waitForEvent('page'), p.keyboard.press('Enter')]);
  await pg.waitForURL(/mi=VendTable/);
  await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error('popup did not close')), 5000))]);
  const recent = await h.worker.evaluate(async () => (await chrome.storage.local.get('recent')).recent);
  assert.ok(JSON.stringify(recent).includes('VendTable'), 'Recent written');
  assert.equal((await storedUi()).mode, 'page');
  await pg.close();
});

t('Escape clears the text first, then closes the popup', async () => {
  const p = await popup();
  await p.locator('#go-search').fill('Vend');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#go-search').inputValue(), '');
  assert.equal(p.isClosed(), false);
  const closed = new Promise((r) => p.once('close', r));
  // window.close() is allowed from a script-opened page; the page was opened by Playwright, so close it the way the popup does.
  await p.evaluate(() => { window.close = () => document.body.dataset.closed = '1'; });
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(() => document.body.dataset.closed), '1');
  await p.close(); await closed;
});

t('Side panel button: does not throw; either opens or shows the one-line note', async () => {
  const p = await popup();
  const errors = []; p.on('pageerror', (e) => errors.push(e));
  await p.locator('#side-panel').click();
  await new Promise((r) => setTimeout(r, 500));
  if (!p.isClosed()) assert.match(await p.locator('.note, #go-note, [role=status]').first().innerText(), /The side panel could not be opened here\./);
  assert.deepEqual(errors, []);
  if (!p.isClosed()) await p.close();
});

t('worker: the icon popup follows settings.iconClick', async () => {
  await seed(doc());
  assert.match(await until(popupUrl, await popupUrl()), /panel\.html\?view=popup$/);
  await setIconClick('panel');
  assert.equal(await until(popupUrl, ''), '');
  await setIconClick('popup');
  assert.match(await until(popupUrl, `chrome-extension://${h.extId}/src/panel/panel.html?view=popup`), /panel\.html\?view=popup$/);
  await setIconClick(undefined);
  assert.match(await popupUrl(), /panel\.html\?view=popup$/, 'undefined = popup');
});

t('chrome.action.openPopup from the worker', async (ctx) => {
  let err = null;
  try { await h.worker.evaluate(() => chrome.action.openPopup()); } catch (e) { err = e; }
  if (err) return ctx.skip(`action.openPopup cannot be scripted in this Chromium: ${String(err.message).slice(0, 120)}`);
  assert.ok(true);
});

t('screenshots (SHOTS=<folder>), light and dark', async () => {
  if (!process.env.SHOTS) return;
  for (const scheme of ['light', 'dark']) {
    const p = await popup();
    await p.emulateMedia({ colorScheme: scheme });
    await p.screenshot({ path: `${process.env.SHOTS}/popup-${scheme}.png` });
    await p.locator('.envbtn', { hasText: 'PROD' }).click();
    await p.screenshot({ path: `${process.env.SHOTS}/popup-prod-${scheme}.png` });
    await p.close();
  }
});
