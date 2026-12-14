// Options: "Toolbar icon and shortcuts". Run: node tools/pack.mjs test && node --test test/e2e/options-shortcuts.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, playwrightAvailable } from './harness.mjs';

const ok = await playwrightAvailable();
let h, p;
const stored = () => p.evaluate(async () => (await chrome.storage.local.get('doc')).doc);
const rowText = () => p.locator('.shortcut-row').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
const stubCommands = (list) => p.evaluate((l) => { chrome.commands.getAll = async () => l; }, list);

before(async () => { if (!ok) return; h = await launch({ mock: false }); p = await h.options(); await p.waitForSelector('#shortcuts .choice'); });
after(async () => { await h?.close(); });

test('the section renders after the links note and before the D365 Suite app disclosure; default is Search box', { skip: !ok }, async () => {
  assert.equal(await p.locator('#shortcuts h2').innerText(), 'Toolbar icon and shortcuts');
  assert.equal(await p.locator('#shortcuts legend').innerText(), 'Clicking the icon opens');
  assert.deepEqual(await p.locator('#shortcuts .choice').allInnerTexts(), ['Search box', 'Side panel']);
  assert.equal(await p.locator('#icon-popup').isChecked(), true);
  assert.match(await p.locator('#shortcuts').innerText(), /The search box is a small window under the icon for quick searches\. The side panel stays open beside the page\./);
  assert.match(await p.locator('#shortcuts').innerText(), /Browsers only let you change shortcuts on their own page\./);
  const order = await p.evaluate(() => [...document.querySelector('#app').children].map((e) => e.id));
  assert.ok(order.indexOf('links-note') < order.indexOf('transfer') && order.indexOf('transfer') < order.indexOf('shortcuts') && order.indexOf('shortcuts') < order.indexOf('devsuite'), order.join());
});

test('command rows show a binding or "not set"', { skip: !ok }, async () => {
  const rows = await rowText();
  assert.ok(rows.length >= 1);
  for (const r of rows) assert.match(r, /\S/);
  assert.match(rows[0], /^Open \(same as clicking the icon\) /);
});

test('choosing Side panel stores settings.iconClick and survives reload; Search box goes back', { skip: !ok }, async () => {
  await p.locator('#shortcuts .choice', { hasText: 'Side panel' }).click();
  await p.waitForFunction(async () => (await chrome.storage.local.get('doc')).doc?.settings?.iconClick === 'panel');
  assert.equal((await stored()).settings.iconClick, 'panel');
  await p.reload();
  await p.waitForSelector('#shortcuts .choice');
  await p.waitForFunction(() => document.querySelector('#icon-panel').checked);
  await p.locator('#shortcuts .choice', { hasText: 'Search box' }).click();
  await p.waitForFunction(async () => (await chrome.storage.local.get('doc')).doc?.settings?.iconClick === 'popup');
});

test('a change made elsewhere shows here', { skip: !ok }, async () => {
  await p.evaluate(async () => { const { doc } = await chrome.storage.local.get('doc'); doc.settings.iconClick = 'panel'; await chrome.storage.local.set({ doc }); });
  await p.waitForFunction(() => document.querySelector('#icon-panel').checked);
  await p.evaluate(async () => { const { doc } = await chrome.storage.local.get('doc'); doc.settings.iconClick = 'popup'; await chrome.storage.local.set({ doc }); });
  await p.waitForFunction(() => document.querySelector('#icon-popup').checked);
});

test('rows are read again when the tab regains focus or becomes visible', { skip: !ok }, async () => {
  await stubCommands([{ name: '_execute_action', description: 'x', shortcut: 'Alt+Shift+D' }, { name: 'open-panel', description: 'y', shortcut: '' }]);
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.waitForFunction(() => /Alt\+Shift\+D/.test(document.querySelector('#shortcut-list').innerText));
  assert.deepEqual(await rowText(), ['Open (same as clicking the icon) Alt+Shift+D', 'Open or close the side panel not set']);
  await stubCommands([{ name: '_execute_action', shortcut: '' }, { name: 'open-panel', shortcut: 'Ctrl+Shift+Y' }, { name: 'other', description: 'Do other', shortcut: '' }]);
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.waitForFunction(() => /Ctrl\+Shift\+Y/.test(document.querySelector('#shortcut-list').innerText));
  assert.deepEqual(await rowText(), ['Open (same as clicking the icon) not set', 'Open or close the side panel Ctrl+Shift+Y', 'Do other not set']);
});

test('Change shortcuts opens the browser page; a refusal shows the address to copy', { skip: !ok }, async () => {
  await p.evaluate(() => { window.__opened = []; chrome.tabs.create = async (o) => { window.__opened.push(o.url); return {}; }; });
  await p.click('#shortcut-change');
  const ua = await p.evaluate(() => navigator.userAgent);
  const want = /Edg\//.test(ua) ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts';
  assert.deepEqual(await p.evaluate(() => window.__opened), [want]);
  assert.equal(await p.locator('#shortcut-msg').innerText(), '');
  await p.evaluate(() => { chrome.tabs.create = async () => { throw new Error('refused'); }; });
  await p.click('#shortcut-change');
  await p.waitForFunction(() => document.querySelector('#shortcut-msg').textContent.length > 0);
  assert.equal(await p.locator('#shortcut-msg').innerText(), `Could not open it. Open this address yourself: ${want}`);
  assert.equal(await p.locator('#shortcut-msg').getAttribute('role'), 'status');
  await p.evaluate(() => { chrome.tabs.create = () => Promise.reject(new Error('refused')); });
  await p.click('#shortcut-change');
  await p.waitForFunction((a) => document.querySelector('#shortcut-msg').textContent.endsWith(a), want);
});

test('a failed save puts the radio back and says so once', { skip: !ok }, async () => {
  await p.evaluate(() => { window.__set = chrome.storage.local.set; chrome.storage.local.set = async () => { throw new Error('full'); }; });
  await p.locator('#shortcuts .choice', { hasText: 'Side panel' }).click();
  await p.waitForFunction(() => document.querySelector('#shortcut-msg').textContent.length > 0);
  assert.equal(await p.locator('#shortcut-msg').innerText(), 'Could not save. Try again.');
  assert.equal(await p.locator('#icon-popup').isChecked(), true);
  await p.evaluate(() => { chrome.storage.local.set = window.__set; });
  await p.locator('#shortcuts .choice', { hasText: 'Side panel' }).click();
  await p.waitForFunction(async () => (await chrome.storage.local.get('doc')).doc?.settings?.iconClick === 'panel');
  assert.equal(await p.locator('#shortcut-msg').innerText(), '', 'the line clears on the next try');
});

test('the icon choice is this browser\'s: not exported, kept by every import', { skip: !ok }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmp-icon-'));
  const file = (name, extra) => { const f = join(dir, name); writeFileSync(f, JSON.stringify({ companion: 1, environments: [{ id: 'x1', name: 'Other', short: 'OTH', kind: 'test', origin: 'http://test.fno.localhost:4300' }],
    routes: { id: 'root', type: 'folder', name: '', children: [{ id: 'r1', type: 'route', name: 'Vendors', target: { kind: 'mi', name: 'VendTableListPage' } }] }, settings: extra })); return f; };
  const kept = async () => (await stored()).settings.iconClick;
  await p.evaluate(async () => { const { doc } = await chrome.storage.local.get('doc'); doc.environments = []; doc.routes.children = []; doc.settings.iconClick = 'panel'; await chrome.storage.local.set({ doc }); });
  await p.reload(); await p.waitForFunction(() => document.querySelector('#icon-panel').checked);
  await p.setInputFiles('#import-file', file('a.json', { pageSize: 75 }));
  await p.click('#import-first');
  await p.waitForFunction(() => /Imported the file/.test(document.querySelector('#transfer-msg').textContent));
  assert.equal(await kept(), 'panel', 'first import, file omits it');
  assert.equal((await stored()).settings.pageSize, 75, 'other settings still follow the file');
  for (const [name, extra, go] of [['b.json', { iconClick: 'popup' }, '#import-replace, #import-replace-yes'], ['c.json', { iconClick: null }, '#import-replace, #import-replace-yes'], ['d.json', { iconClick: 'popup' }, '#import-add, #import-folder-btn']]) {
    await p.setInputFiles('#import-file', file(name, extra));
    await p.waitForSelector('#import-replace, #import-add, #import-folder-btn');
    if (go.startsWith('#import-replace')) { await p.click('#import-replace'); await p.click('#import-replace-yes'); } else await p.click(go.split(', ')[0] + ', ' + go.split(', ')[1]);
    await p.waitForFunction(() => document.querySelector('#import-panel').classList.contains('hidden') && document.querySelector('#transfer-msg').textContent.length > 0);
    assert.equal(await kept(), 'panel', name);
    assert.ok(await p.locator('#icon-panel').isChecked(), name + ': radio');
  }
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export-btn')]);
  const out = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.equal('iconClick' in out.settings, false);
  assert.equal(out.settings.pageSize, 200, 'the other settings are exported as stored');
  await p.locator('#shortcuts .choice', { hasText: 'Search box' }).click();
  await p.waitForFunction(async () => (await chrome.storage.local.get('doc')).doc?.settings?.iconClick === 'popup');
});

test('600 px wide: nothing overflows sideways; light and dark both render', { skip: !ok }, async () => {
  await p.setViewportSize({ width: 600, height: 800 });
  for (const scheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme: scheme });
    const r = await p.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth, sec: document.querySelector('#shortcuts').scrollWidth, secBox: document.querySelector('#shortcuts').clientWidth, bg: getComputedStyle(document.body).backgroundColor }));
    assert.ok(r.doc <= r.win, `${scheme}: page ${r.doc} > ${r.win}`);
    assert.ok(r.sec <= r.secBox, `${scheme}: section overflows`);
    const label = await p.locator('#shortcuts h2').evaluate((e) => getComputedStyle(e).color);
    assert.notEqual(label, r.bg, `${scheme}: heading readable`);
  }
  const bgs = [];
  for (const scheme of ['light', 'dark']) { await p.emulateMedia({ colorScheme: scheme }); bgs.push(await p.evaluate(() => getComputedStyle(document.body).backgroundColor)); }
  assert.notEqual(bgs[0], bgs[1], 'dark differs from light');
  await p.emulateMedia({ colorScheme: 'light' });
  await p.setViewportSize({ width: 1280, height: 800 });
});

test('screenshot of the section (SHOTS=dir)', { skip: !ok || !process.env.SHOTS }, async () => {
  await stubCommands([{ name: '_execute_action', description: 'Activate the extension', shortcut: 'Alt+Shift+D' }, { name: 'open-panel', description: 'Open or close the side panel', shortcut: '' }]);
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.waitForFunction(() => /Alt\+Shift\+D/.test(document.querySelector('#shortcut-list').innerText));
  await p.evaluate(() => { chrome.tabs.create = async () => { throw new Error('refused'); }; });
  await p.click('#shortcut-change');
  await p.emulateMedia({ colorScheme: 'light' });
  await p.locator('#shortcuts').screenshot({ path: `${process.env.SHOTS}/options-shortcuts.png` });
});
