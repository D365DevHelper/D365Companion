// Grid on a bare test page (no extension): node --test test/e2e/grid.spec.mjs. Needs playwright-core and the cached Chromium.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
let server, base, browser, page, skip = false;

before(async () => {
  let chromium;
  try { ({ chromium } = await import("playwright-core")); } catch { skip = "playwright-core is not installed"; return; }
  server = http.createServer(async (req, res) => {
    const p = resolve(join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname)));
    if (!p.startsWith(ROOT) || !TYPES[extname(p)]) { res.writeHead(404); return res.end(); }
    try { const b = await readFile(p); res.writeHead(200, { "content-type": TYPES[extname(p)] }); res.end(b); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ channel: "chromium", headless: false, args: ["--headless=new"] });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => { throw e; });
});
after(async () => { await browser?.close(); server?.close(); });

const open = async (cols, rows, pinned, extra) => {
  if (!(await page.evaluate(() => window.ready).catch(() => false))) await page.goto(`${base}/test/e2e/grid-page.html`);
  await page.waitForFunction(() => window.ready);
  const ms = await page.evaluate(([c, r, p]) => window.mount(c, r, p), [cols, rows, pinned]);
  await page.waitForSelector(".cg-row");
  return ms;
};
const counts = () => page.evaluate(() => ({ cells: document.querySelectorAll(".cg-cell").length, rows: document.querySelectorAll(".cg-row").length, hcells: document.querySelectorAll(".cg-hcell").length }));
const t = (name, fn) => test(name, async (c) => { if (skip) return c.skip(skip); await fn(c); });

t("wide grid: only a window of rows and columns is in the DOM", async () => {
  await open(600, 10000);
  const n = await counts();
  assert.ok(n.rows < 60, `rows ${n.rows}`);
  assert.ok(n.cells < 60 * 40, `cells ${n.cells}`);
  assert.ok(n.hcells < 40, `header cells ${n.hcells}`);
  await page.evaluate(() => { const s = document.querySelector(".cg-scroll"); s.scrollLeft = s.scrollWidth; s.scrollTop = s.scrollHeight; });
  await page.waitForTimeout(100);
  assert.ok((await counts()).cells < 60 * 40);
  assert.equal(await page.evaluate(() => document.querySelector(".cg-row:last-child .cg-cell:last-child").textContent), "Col599:9999");
});

t("first rows: 200 rows x 320 columns render in under 2 s", async () => {
  const ms = await open(320, 200);
  assert.ok(ms < 2000, `mount ${ms} ms`);
});

t("pinned columns stay at the left edge while scrolling sideways", async () => {
  await open(320, 1000, ["Col0", "Col1"]);
  await page.evaluate(() => { document.querySelector(".cg-scroll").scrollLeft = 20000; });
  await page.waitForTimeout(100);
  const r = await page.evaluate(() => {
    const s = document.querySelector(".cg-scroll").getBoundingClientRect();
    const p = [...document.querySelectorAll(".cg-row:nth-child(3) .cg-pin")].map((e) => e.getBoundingClientRect().left - s.left);
    const hp = [...document.querySelectorAll(".cg-head .cg-pin")].map((e) => e.getBoundingClientRect().left - s.left);
    return { p, hp, first: document.querySelector(".cg-row .cg-cell:not(.cg-pin)").dataset.c };
  });
  assert.deepEqual(r.p.map(Math.round), [0, 140]);
  assert.deepEqual(r.hp.map(Math.round), [0, 140]);
  assert.notEqual(r.first, "Col2");
});

t("scroll smoothness: no frame over 32 ms at 320 columns x 10,000 rows", async () => {
  await open(320, 10000);
  const stats = await page.evaluate(async () => {
    const s = document.querySelector(".cg-scroll"), max = s.scrollWidth - s.clientWidth, d = [];
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    await frame(); await frame();
    let last = performance.now();
    for (let i = 0; i <= 240; i++) { s.scrollLeft = (max * i) / 240; s.scrollTop = i * 3500 % 280000; await frame(); const n = performance.now(); d.push(n - last); last = n; }
    return d.slice(3);
  });
  stats.sort((a, b) => a - b);
  console.log(`# frames: n=${stats.length} p50=${stats[stats.length >> 1].toFixed(1)} p99=${stats[Math.floor(stats.length * 0.99)].toFixed(1)} max=${stats.at(-1).toFixed(1)} ms`);
  assert.ok(stats.at(-1) <= 32, `slowest frame ${stats.at(-1)} ms`);
});

t("sort: header click cycles asc, desc, none and reports it", async () => {
  await open(20, 100);
  await page.evaluate(() => (window.events.length = 0));
  const h = page.locator('.cg-head [data-c="Col5"] .cg-hbtn');
  await h.click(); await page.waitForTimeout(50);
  assert.equal(await page.locator('.cg-head [data-c="Col5"]').getAttribute("aria-sort"), "ascending");
  await page.locator('.cg-head [data-c="Col5"] .cg-hbtn').click(); await page.waitForTimeout(50);
  assert.equal(await page.locator('.cg-head [data-c="Col5"]').getAttribute("aria-sort"), "descending");
  await page.locator('.cg-head [data-c="Col5"] .cg-hbtn').click(); await page.waitForTimeout(50);
  assert.equal(await page.locator('.cg-head [data-c="Col5"]').getAttribute("aria-sort"), null);
  assert.deepEqual((await page.evaluate(() => window.events)).filter((e) => e[0] === "sort"), [["sort", "Col5", "asc"], ["sort", "Col5", "desc"], ["sort", "Col5", null]]);
});

t("resize: dragging the handle sets the column width", async () => {
  await open(20, 100, []);
  const hc = page.locator('.cg-head [data-c="Col2"]');
  const box = await hc.boundingBox();
  await page.mouse.move(box.x + box.width - 3, box.y + 10); await page.mouse.down();
  await page.mouse.move(box.x + box.width + 57, box.y + 10, { steps: 5 }); await page.mouse.up();
  await page.waitForTimeout(80);
  assert.equal(Math.round((await page.locator('.cg-head [data-c="Col2"]').boundingBox()).width), 200);
  assert.equal(Math.round((await page.locator('.cg-row:first-child [data-c="Col2"]').boundingBox()).width), 200);
  assert.equal((await page.evaluate(() => window.grid.getState())).widths.Col2, 200);
});

t("pin and unpin from the header menu", async () => {
  await open(20, 100, []);
  await page.locator('.cg-head [data-c="Col4"]').hover();
  await page.locator('.cg-head [data-c="Col4"] .cg-hmenu').click();
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await page.waitForTimeout(80);
  assert.deepEqual((await page.evaluate(() => window.grid.getState())).pinned, ["Col4"]);
  assert.equal(await page.locator(".cg-head .cg-pin").count(), 1);
  assert.equal(await page.locator(".cg-row:first-child .cg-pin").getAttribute("data-c"), "Col4");
  await page.locator('.cg-head [data-c="Col4"]').hover();
  await page.locator('.cg-head [data-c="Col4"] .cg-hmenu').click();
  await page.getByRole("menuitem", { name: "Unpin" }).click();
  await page.waitForTimeout(80);
  assert.equal(await page.locator(".cg-head .cg-pin").count(), 0);
});

t("column chooser hides and shows columns and jumps to one", async () => {
  await open(320, 50, ["Col0"]);
  await page.click("#chooser");
  await page.getByPlaceholder("Filter columns").fill("Col31");
  const opts = await page.locator(".cg-opt").count();
  assert.equal(opts, 11); // Col31, Col310..Col319
  await page.locator(".cg-opt", { hasText: /^Col31$/ }).locator("input").uncheck();
  assert.equal((await page.evaluate(() => window.grid.getState())).hidden.join(), "Col31");
  assert.equal(await page.locator('.cg-head [data-c="Col31"]').count(), 0);
  assert.match(await page.locator(".cg-ch-foot").textContent(), /319 of 320 shown/);
  await page.locator(".cg-opt", { hasText: /^Col310$/ }).getByRole("button").click();
  await page.waitForTimeout(100);
  assert.ok(await page.locator('.cg-head [data-c="Col310"]').count());
  await page.getByRole("button", { name: "Show all" }).click();
  assert.equal((await page.evaluate(() => window.grid.getState())).hidden.length, 0);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".cg-pop").count(), 0);
});

t("copy: Ctrl+C copies the active cell; shift-click copies the rows as TSV", async () => {
  await open(6, 50, []);
  await page.evaluate(() => { window.copied = []; document.addEventListener("copy", (e) => window.copied.push(e.clipboardData.getData("text/plain"))); });
  await page.locator('.cg-row[data-r="2"] [data-c="Col1"]').click();
  await page.keyboard.press("Control+c");
  await page.locator('.cg-row[data-r="4"] [data-c="Col1"]').click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+c");
  const [one, many] = await page.evaluate(() => window.copied);
  assert.equal(one, "Col1:2");
  const lines = many.split("\n");
  assert.equal(lines.length, 4);
  assert.equal(lines[0], "Col0\tCol1\tCol2\tQuantity\tCol4\tCol5");
  assert.equal(lines[3], "Col0:4\tCol1:4\tCol2:4\tCol3:4\tCol4:4\tCol5:4");
  assert.deepEqual((await page.evaluate(() => window.grid.selectedRows())), [2, 3, 4]);
});

t("keyboard: arrows move the active cell and scroll it into view", async () => {
  await open(100, 1000, ["Col0"]);
  await page.locator('.cg-row[data-r="0"] [data-c="Col0"]').click();
  await page.keyboard.press("PageDown");
  for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowRight");
  const a = await page.evaluate(() => { const c = document.querySelector(".cg-cell.act"), s = document.querySelector(".cg-scroll").getBoundingClientRect(), b = c.getBoundingClientRect(); return { name: c.dataset.c, row: c.parentElement.dataset.r, inside: b.left >= s.left && b.right <= s.right + 1 && b.top >= s.top }; });
  assert.equal(a.name, "Col30"); assert.ok(Number(a.row) > 10); assert.ok(a.inside);
});

t("cells are text only: markup in a value is shown, never parsed", async () => {
  await page.goto(`${base}/test/e2e/grid-page.html`); await page.waitForFunction(() => window.ready);
  await page.evaluate(() => window.mount(3, 5, [], { value: () => '<img src=x onerror="window.pwned=1"><b>x</b>' }));
  // mount() ignores extra; swap the cell function through a second grid
  await page.evaluate(() => { window.grid.destroy(); });
  await page.evaluate(async () => {
    const { createGrid } = await import("/src/ui/grid.js");
    window.grid = createGrid(document.getElementById("host"), { columns: ["A", "B"], rowCount: 3, cell: () => '<img src=x onerror="window.pwned=1"><b>x</b>' });
  });
  await page.waitForSelector(".cg-cell");
  assert.equal(await page.locator(".cg-body img, .cg-body b").count(), 0);
  assert.match(await page.locator(".cg-cell").first().textContent(), /^<img src=x/);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
});

t("cell text is cut at 2,000 characters", async () => {
  await page.evaluate(async () => {
    window.grid.destroy();
    const { createGrid } = await import("/src/ui/grid.js");
    window.grid = createGrid(document.getElementById("host"), { columns: ["A"], rowCount: 2, cell: () => "x".repeat(5000) });
  });
  await page.waitForSelector(".cg-cell");
  assert.equal((await page.locator(".cg-cell").first().textContent()).length, 2000);
});

t("look: three font sizes, 28 px rows, light and dark differ, no emoji in the header", async () => {
  await open(10, 20, ["Col0"]);
  const read = () => page.evaluate(() => { const g = (s, p) => getComputedStyle(document.querySelector(s))[p]; return { row: document.querySelector(".cg-row").getBoundingClientRect().height, fs: g(".cg-cell", "fontSize"), hfs: g(".cg-hcell", "fontSize"), bg: g(".cg-row", "backgroundColor"), head: g(".cg-head", "backgroundColor"), fg: g(".cg-cell", "color"), text: document.querySelector(".cg-head").textContent }; });
  await page.emulateMedia({ colorScheme: "light" }); const l = await read();
  await page.emulateMedia({ colorScheme: "dark" }); const d = await read();
  assert.equal(l.row, 28); assert.equal(l.fs, "13px"); assert.equal(l.hfs, "13px");
  assert.notEqual(l.bg, d.bg); assert.notEqual(l.head, d.head); assert.notEqual(l.fg, d.fg);
  assert.doesNotMatch(l.text, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
  await page.emulateMedia({ colorScheme: "light" });
});
