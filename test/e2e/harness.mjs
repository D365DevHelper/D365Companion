// Playwright harness: launches the cached Chromium (no download) with dist/test loaded, starts the mock servers.
// Usage: const h = await launch(); const p = await h.panel(); const t = await h.fnoTab('uat', 'PurchReqTable'); await h.close();
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock, ENVS, PORT } from '../mock/server.mjs';

// EXT_DIR=dist/test-a (see tools/pack.mjs outName) runs the specs against another packed folder.
export const EXT_DIR = resolve(process.env.EXT_DIR || fileURLToPath(new URL('../../dist/test', import.meta.url)));
export const hostOf = (env) => `http://${ENVS[env].host}:${PORT}`;

export async function playwrightAvailable() {
  try { await import('playwright-core'); return true; } catch { return false; }
}

export async function launch({ headless = true, mock = true } = {}) {
  if (!existsSync(join(EXT_DIR, 'manifest.json'))) throw new Error(`dist/test missing: run "node tools/pack.mjs test" first (${EXT_DIR})`);
  const { chromium } = await import('playwright-core');
  const mocks = mock ? await startMock() : null;
  const userDataDir = mkdtempSync(join(tmpdir(), 'companion-pw-'));
  const args = [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, '--no-first-run'];
  if (headless) args.push('--headless=new');
  // channel "chromium" = the full (non headless-shell) build from ms-playwright, which supports extensions.
  const context = await chromium.launchPersistentContext(userDataDir, { channel: 'chromium', headless: false, args, viewport: { width: 1280, height: 800 } });
  let worker = context.serviceWorkers()[0];
  worker ??= await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extId = new URL(worker.url()).host;
  const extUrl = (path) => `chrome-extension://${extId}/${path}`;
  const open = async (url) => { const p = await context.newPage(); await p.goto(url); return p; };
  return {
    context, worker, extId, mocks, extUrl, hostOf,
    panel: () => open(extUrl('src/panel/panel.html')),
    popup: async () => { const p = await context.newPage(); await p.setViewportSize({ width: 520, height: 280 }); await p.goto(extUrl('src/panel/panel.html?view=popup')); return p; },
    viewer: (hash = '') => open(extUrl('src/viewer/viewer.html') + (hash ? '#' + hash.replace(/^#/, '') : '')),
    options: () => open(extUrl('src/options/options.html')),
    fnoTab: (env, mi, { cmp = 'USMF', extra = '' } = {}) => open(`${hostOf(env)}/?cmp=${encodeURIComponent(cmp)}${mi ? '&mi=' + encodeURIComponent(mi) : ''}${extra}`),
    async close() {
      await context.close().catch(() => {});
      await mocks?.stop();
      try { rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    },
  };
}
