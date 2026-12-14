// "Diagnose this page" (plan 3.6) end to end on the mock. Run: node tools/pack.mjs test && node --test test/e2e/diag.spec.mjs  (port 4300)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, playwrightAvailable } from './harness.mjs';
import { seen } from '../mock/server.mjs';
import { SENTINELS } from '../mock/tablebrowser.mjs';

const ok = await playwrightAvailable();
const t = (name, fn) => test(name, { skip: !ok && 'playwright-core not installed' }, fn);
let h;
before(async () => { if (ok) h = await launch(); });
after(async () => { await h?.close(); });

const env = (key, kind, order) => ({ id: 'e-' + key, name: key.toUpperCase(), short: key.toUpperCase(), kind, origin: h.hostOf(key), defaultCompany: 'USMF', expectedCompanies: [], lng: null, appConnection: null, order });
async function setDoc(envs) {
  const p = await h.panel();
  await p.evaluate(async (x) => { await chrome.storage.session?.clear(); await chrome.storage.local.set({ doc: x }); },
    { companion: 1, environments: envs, settings: { pageSize: 200, pinnedEnvs: 4 }, routes: { id: 'root', type: 'folder', name: '', children: [] } });
  await p.close();
  const ids = envs.map((e) => e.id).sort();
  for (let i = 0; i < 50; i++) {
    const have = (await h.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then((r) => r.map((s) => s.id)))).sort();
    if (JSON.stringify(have) === JSON.stringify(ids)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('content scripts not registered');
}
const browser = (key) => h.fnoTab(key, 'SysTableBrowser', { extra: '&TableName=CustTable&q=' + encodeURIComponent("AccountNum eq 'SENTINEL-ACCT-7781'") });
async function panelFor(f, seconds) {
  const id = await h.worker.evaluate(async (u) => (await chrome.tabs.query({})).find((x) => x.url === u).id, f.url());
  const p = await h.context.newPage();
  await p.goto(h.extUrl('src/panel/panel.html') + '?tab=' + id + (seconds ? '&diag=' + seconds : ''));
  await p.waitForSelector('#env-bar');
  await p.locator('.tab[data-mode=page]').click();
  await p.waitForSelector('#diag', { state: 'attached' });
  return p;
}

t('Diagnose: whole flow on the mock; structure only, GET only, no host, nothing left on the page', async () => {
  await setDoc([env('dev', 'dev', 1), env('uat', 'uat', 2)]);
  const page = await browser('uat');
  await page.waitForSelector('[data-dyn-controlname=SysTableBrowserGrid]');
  await new Promise((r) => setTimeout(r, 400)); // the page's own load-time XHR is over: it is not part of the recording
  const nativeFetch = await page.evaluate(() => String(fetch));
  const p = await panelFor(page, 3);
  assert.equal(await p.locator('#diag').evaluate((d) => d.open), false, 'closed by default');
  assert.equal(await p.locator('#diag summary').innerText(), 'Diagnose this page (for developers)');
  assert.equal(await page.evaluate(() => typeof __d365cDiag), 'undefined', 'nothing injected before Run');
  await p.locator('#diag summary').click();
  seen.length = 0;
  await p.locator('#diag-run').click();
  await p.waitForFunction(() => /Recording, \d s left/.test(document.querySelector('#diag [role=status]').textContent));
  assert.equal(await p.locator('#diag-run').isDisabled(), true);
  await page.waitForFunction(() => globalThis.__d365cDiag?.started === true);
  await page.evaluate(() => window.__gridLoad()); // the one user action: a filter change (XHR) and a scroll (fetch)
  await page.evaluate(() => window.__gridMore());
  await p.waitForSelector('#diag-report', { timeout: 15000 });
  assert.match(await p.locator('#diag [role=status]').innerText(), /^Done\. 2 requests captured\.$/);
  const text = await p.inputValue('#diag-report');
  const rep = JSON.parse(text);

  assert.equal(rep.schema, 1);
  assert.deepEqual(rep.env, { name: 'UAT', kind: 'uat' });
  assert.deepEqual(Object.keys(rep.browser).sort(), ['family', 'major']);
  assert.match(rep.date, /^\d{4}-\d{2}-\d{2}$/);
  const xhr = rep.requests.find((r) => r.path === '/data/GridRows?$top=<v>&$filter=<v>');
  assert.ok(xhr, JSON.stringify(rep.requests.map((r) => r.path)));
  assert.deepEqual([xhr.method, xhr.status, xhr.contentType, xhr.sameOrigin], ['GET', 200, 'application/json', true]);
  assert.ok(xhr.size > 100 && Number.isFinite(xhr.ms));
  assert.deepEqual(Object.keys(xhr.json.value['[of]']).sort(), ['Active', 'AccountNum', 'Amount', 'Dict', 'Email', 'Lines', 'Name', 'Note', 'RecId', 'Seq'].sort());
  assert.equal(xhr.json.value['[len]'], 3);
  assert.equal(xhr.json.value['[of]'].Note, 'string:129-1024');
  assert.deepEqual(xhr.json.value['[of]'].Lines, { '[len]': 1, '[of]': { ItemId: 'string:9-32', Qty: 'number' } });
  assert.deepEqual(xhr.json.value['[of]'].Dict, { '<name>': 'string:9-32' }, 'an e-mail used as a key is redacted');
  assert.ok(rep.requests.some((r) => r.path === '/data/GridRows?$skip=<v>&$top=<v>&$select=<v>'), 'fetch recorded too');
  assert.deepEqual(rep.probes.odata.status, 200);
  assert.deepEqual([rep.probes.services.status, rep.probes.servicesSlash.status], [401, 401]);

  const g = rep.dom.grids[0];
  assert.deepEqual([g.control, g.columns, g.hidden, g.rows], ['SysTableBrowserGrid', 5, 1, 3]);
  assert.deepEqual(g.headers.map((x) => [x.label, x.visible]), [['Account', true], ['Name', true], ['Amount', true], ['Active', true], ['Hidden column', false]]);
  assert.deepEqual(rep.dom.personalise.map((x) => x.control).sort(), ['AddColumnButton', 'OptionsMenu', 'PersonalizeButton']);
  assert.deepEqual(rep.dom.filters.map((x) => x.control), ['QuickFilter']);
  assert.deepEqual(rep.dom.params, { names: ['cmp', 'mi', 'TableName', 'q'], hasQ: true, hasCmp: true, tableName: 'CustTable', tableNameValid: true });
  assert.equal(rep.whatThisTellsUs.length, 5);
  assert.match(rep.whatThisTellsUs[1], /covering all 4 shown columns/);
  assert.match(rep.whatThisTellsUs[3], /needs a bearer token/);
  assert.match(rep.manualTests.with_q, /^\/\?cmp=.*&mi=SysTableBrowser&TableName=CustTable&q=/);

  for (const s of SENTINELS) assert.ok(!text.includes(s), 'row value leaked: ' + s);
  assert.ok(!/fno\.localhost|4300|127\.0\.0\.1|http:\/\//.test(text), 'no host in the report');
  assert.ok(!seen.some((x) => !x.startsWith('GET ')), 'only GET reached the server: ' + seen.join(' | '));
  assert.ok(seen.includes('GET /api/services') && seen.includes('GET /api/services/') && seen.includes('GET /data/Companies'));
  assert.equal(await page.evaluate(() => typeof __d365cDiag), 'undefined', 'capture removed again');
  assert.equal(await page.evaluate(() => String(fetch)), nativeFetch, 'fetch restored');

  // Copy and Save write exactly the previewed text.
  await p.evaluate(() => { navigator.clipboard.writeText = async (s) => { window.__copied = s; }; });
  await p.locator('#diag-copy').click();
  assert.equal(await p.evaluate(() => window.__copied), text);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('#diag-save').click()]);
  assert.match(dl.suggestedFilename(), /^d365-companion-diagnosis-uat-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8'), text);
  assert.match(await p.locator('#diag').innerText(), /The report holds structure only, no row values/);
  await p.screenshot({ path: process.env.DIAG_SHOT || undefined, fullPage: true }).catch(() => {});
  await Promise.all([page.close(), p.close()]);
});

t('Diagnose: not offered, and nothing injected, on a host that is not an added environment', async () => {
  await setDoc([env('uat', 'uat', 1)]);
  const page = await browser('dev');
  await page.waitForSelector('[data-dyn-controlname=SysTableBrowserGrid]');
  const p = await panelFor(page);
  await p.getByText('This tab is not one of your environments.').waitFor();
  assert.equal(await p.locator('#diag').isVisible(), false, 'no disclosure on an unknown tab');
  assert.equal(await p.locator('#diag-run').count(), 0);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await page.evaluate(() => typeof __d365cDiag), 'undefined');
  assert.equal(await page.evaluate(() => typeof __d365c), 'undefined');
  await Promise.all([page.close(), p.close()]);
});
