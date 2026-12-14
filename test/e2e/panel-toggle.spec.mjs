// Alt+Shift+S toggles the real side panel. Run: node tools/pack.mjs test && node --test test/e2e/panel-toggle.spec.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, playwrightAvailable } from './harness.mjs';

const ok = await playwrightAvailable();
let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);

const open = () => h.worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length);
const until = async (want) => { for (let i = 0; i < 50 && (await open()) !== want; i++) await new Promise((r) => setTimeout(r, 100)); return open(); };
const winId = () => h.worker.evaluate(async () => (await chrome.windows.getAll())[0].id);
// The key itself cannot be pressed from here; this fires the same event the browser does.
const press = (windowId) => h.worker.evaluate((w) => chrome.commands.onCommand.dispatch('open-panel', { windowId: w }), windowId);
async function openPanel() {
  const p = await h.popup();
  await p.locator('#side-panel').click();
  assert.equal(await until(1), 1, 'the side panel is open');
  await new Promise((r) => setTimeout(r, 800)); // loaded, so its listener is there
}

t('the key closes an open side panel, and it opens again afterwards', async () => {
  for (let i = 0; i < 2; i++) {
    await openPanel();
    await press(await winId());
    assert.equal(await until(0), 0, 'closed');
  }
});

t('a key press in another window, and the press that opened the panel, leave it open', async () => {
  await openPanel();
  const w = await winId();
  await press(w + 999);
  await h.worker.evaluate((id) => chrome.runtime.sendMessage({ type: 'panel:close', windowId: id, at: Date.now() - 60000 }).catch(() => {}), w);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(await open(), 1);
});

t('opening an open panel does not reload or close it', async () => {
  const p = await h.popup();
  const ids = () => h.worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).map((c) => c.contextId).join());
  const was = await ids();
  await p.locator('#side-panel').click();
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(was); assert.equal(await ids(), was);
});
