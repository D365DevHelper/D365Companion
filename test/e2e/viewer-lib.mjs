// Shared setup of the viewer specs (not a spec): one mock per spec file on its own ports, a seeded doc and catalog, helpers.
// Usage: const { t, getH, viewer, rowsReady, loadedText, names, signOut, signIn, hostOf, REQ, WIDE, FRESH } = suite(4331, 4366);
import { test, before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { launch, playwrightAvailable } from './harness.mjs';
import { startMock } from '../mock/server.mjs';

const ok = await playwrightAvailable();
const sample = JSON.parse(readFileSync(new URL('../../examples/routes.sample.json', import.meta.url), 'utf8'));
export const REQ = 'PurchaseRequisitionHeaderV2Entity', WIDE = 'WideDemoEntity';
const CATALOG = {
  stamp: 'viewer-spec#1',
  tables: [{ name: 'PurchReqTable', label: 'Purchase requisitions', fields: 63 }, { name: 'PurchReqLine', label: 'Lines', fields: 48 }],
  menuItems: [],
  entities: [
    { name: REQ, publicEntityName: REQ, rootTable: 'PurchReqTable', tables: [{ name: 'PurchReqTable', mapped: 41 }] },
    { name: 'PurchReqApprovalSummaryEntity', publicEntityName: 'PurchReqApprovalSummaryEntity', rootTable: 'PurchReqTable', tables: [{ name: 'PurchReqTable', mapped: 3 }] }],
};

export function suite(PORT, BRIDGE) {
  const hostOf = (env) => `http://${env}.fno.localhost:${PORT}`;
  const FRESH = { id: 'e-fresh', name: 'Fresh', short: 'FRESH', kind: 'uat', origin: hostOf('prod'), defaultCompany: 'USMF', expectedCompanies: [], lng: null, appConnection: null, order: 9 };
  const envs = sample.environments.map((e) => ({ ...e, origin: e.origin.replace(':4300', ':' + PORT) }));
  const doc = (extra = []) => ({ companion: 1, environments: [...envs, ...extra], settings: { pageSize: 200, pinnedEnvs: 4 }, routes: { id: 'root', type: 'folder', name: '', children: [] } });
  let h, mock;
  const run = ok ? undefined : 'playwright-core not installed';
  const t = (name, fn) => test(name, { skip: run }, fn);
  before(async () => {
    if (!ok) return;
    mock = await startMock({ port: PORT, bridgePort: BRIDGE });
    h = await launch({ mock: false });
    h.mocks = mock;
    h.fnoTab = (env, mi) => { const u = `${hostOf(env)}/?cmp=USMF${mi ? '&mi=' + mi : ''}`; return h.context.newPage().then(async (p) => { await p.goto(u); return p; }); };
    for (const e of ['dev', 'uat', 'prod']) await (await h.fnoTab(e, 'PurchTable')).close(); // visiting a page signs in (cookie)
  });
  after(async () => { await h?.close(); await mock?.stop(); });

  /** New viewer page with a stored doc, then the hash. `catalog` seeds the real catalog cache first (otherwise it is emptied). */
  async function viewer(hash, { extra = [], catalog = false, scheme } = {}) {
    const p = await h.context.newPage();
    await p.goto(h.extUrl('src/options/options.html'));
    await p.evaluate(async (d) => { await chrome.storage.local.clear(); await chrome.storage.local.set({ doc: d }); }, doc(extra));
    // The real catalog module reads IndexedDB: seed it (or clear it) from an extension page, as Options would.
    await p.evaluate(async ({ cat }) => {
      const { importCatalogText } = await import(chrome.runtime.getURL('src/shared/catalog.js'));
      const db = await new Promise((res, rej) => { const r = indexedDB.open('companion', 1); r.onupgradeneeded = () => { for (const s of ['entities', 'fields', 'catalog', 'guides']) r.result.createObjectStore(s); }; r.onsuccess = () => res(r.result); r.onerror = rej; });
      await new Promise((res) => { const tx = db.transaction('catalog', 'readwrite'); tx.objectStore('catalog').delete('current'); tx.oncomplete = res; });
      db.close();
      if (cat) await importCatalogText(JSON.stringify(cat));
    }, { cat: catalog ? CATALOG : null });
    await p.goto('about:blank');
    if (scheme) await p.emulateMedia({ colorScheme: scheme });
    await p.goto(h.extUrl('src/viewer/viewer.html') + (hash ? '#' + hash : ''));
    return p;
  }
  const rowsReady = (p, n = 1) => p.waitForFunction((k) => document.querySelectorAll('.cg-row').length >= k, n, { timeout: 15000 });
  const loadedText = (p) => p.locator('#loaded').innerText();
  const names = (p) => p.locator('.cg-head .cg-hcell').evaluateAll((els) => els.map((e) => e.dataset.c));
  const signOut = async (env) => { const s = await h.context.newPage(); await s.goto(`${hostOf(env)}/signout`); await s.close(); };
  const signIn = async (env) => (await h.fnoTab(env, 'PurchTable')).close();
  return { t, getH: () => h, viewer, rowsReady, loadedText, names, signOut, signIn, hostOf, FRESH };
}
