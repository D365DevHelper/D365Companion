// Virtualised data grid (plan section 6, limits in section 8). Fixed 28 px rows, per-column widths with prefix sums; only the
// visible row and column window plus the pinned columns are in the DOM. One scroll container. Cell text via textContent only.
//   createGrid(el, { columns:[{name,label?,width?,align?,format?(value) shown text; copy keeps the value}], pinned:[names], rowCount, cell(row, colName), onRowClick(row, {column, event}),
//                    onKeySelect(row), onHeaderMenu(colName, anchor), onSort(colName, "asc"|"desc"|null), onChange(state), keep:[names "Hide all" leaves] })
// Rows are the caller's: the grid asks cell(row, name) for a value and never sorts or filters (sorting is server side).
import { h, copyText } from "./dom.js";
import { icon } from "./icons.js";
import { copyTsv } from "../shared/csv.js";
import { openMenu, openChooser, closePopover } from "./grid-menu.js";

export const ROW_H = 28, MAX_TEXT = 2000, DEFAULT_W = 140, MIN_W = 48, MAX_W = 1200, OVER_ROWS = 6, OVER_COLS = 2;

export function createGrid(el, opts) {
  let columns = [], rowCount = opts.rowCount ?? 0, pinnedNames = [...(opts.pinned ?? [])], sort = null;
  const hidden = new Set(), widths = new Map();
  let pinCols = [], scrollCols = [], offs = [0], pinW = 0, totalW = 0, ver = 0, drawn = -1, raf = 0;
  let active = null, selA = -1, selB = -1; // active cell {r, name}; selected rows selA..selB
  const lines = new Map(); // row index -> line; line = { el, spacer, c0, c1, r }
  let head = null, laidW = 0;

  const scroller = h("div", { class: "cg-scroll", tabindex: 0, role: "grid", "aria-label": opts.label ?? "Rows" });
  const headEl = h("div", { class: "cg-head", role: "row" });
  const body = h("div", { class: "cg-body" });
  scroller.append(headEl, body);
  el.classList.add("cg");
  el.replaceChildren(scroller);

  const widthOf = (c) => widths.get(c.name) ?? Math.min(MAX_W, Math.max(MIN_W, c.width ?? DEFAULT_W));
  function layout() {
    const by = new Map(columns.map((c) => [c.name, c]));
    // Narrow grid: pinned columns may take half of it at most; trailing ones scroll with the rest (the first stays).
    laidW = scroller.clientWidth;
    pinCols = [];
    let used = 0;
    for (const c of pinnedNames.filter((n) => by.has(n) && !hidden.has(n)).map((n) => by.get(n))) {
      used += widthOf(c);
      if (laidW && pinCols.length && used > laidW / 2) break;
      pinCols.push(c);
    }
    const pinSet = new Set(pinCols.map((c) => c.name));
    scrollCols = columns.filter((c) => !hidden.has(c.name) && !pinSet.has(c.name));
    offs = [0]; for (const c of scrollCols) offs.push(offs.at(-1) + widthOf(c));
    pinW = pinCols.reduce((s, c) => s + widthOf(c), 0);
    totalW = pinW + offs.at(-1);
    body.style.width = headEl.style.width = `${totalW}px`;
    body.style.height = `${rowCount * ROW_H}px`;
    scroller.setAttribute("aria-colcount", pinCols.length + scrollCols.length);
    scroller.setAttribute("aria-rowcount", rowCount + 1);
    ver++;
  }
  const emit = (what) => opts.onChange?.({ what, ...api.getState() });
  const text = (v) => { if (v === null || v === undefined) return ""; const s = typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v); return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s; };

  // ---- cells ----
  function cellEl(col, r, pinLeft) {
    const isHead = r < 0, w = widthOf(col);
    const c = h("div", { class: isHead ? "cg-hcell" : "cg-cell", role: isHead ? "columnheader" : "gridcell", dataset: { c: col.name } });
    c.style.width = `${w}px`;
    if (pinLeft !== undefined) { c.classList.add("cg-pin"); c.style.left = `${pinLeft}px`; if (col === pinCols.at(-1)) c.classList.add("cg-pin-last"); }
    if (col.align === "right") c.classList.add("right");
    if (!isHead) { const v = opts.cell(r, col.name); c.textContent = text(col.format ? col.format(v) : v); if (active && active.r === r && active.name === col.name) c.classList.add("act"); return c; }
    const dir = sort?.name === col.name ? sort.dir : null;
    if (dir) c.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
    c.append(
      h("button", { class: "cg-hbtn", title: col.name, onclick: () => cycleSort(col.name) }, h("span", { class: "ellipsis" }, col.label ?? col.name), dir && h("span", { class: `cg-sort ${dir}` }, icon("chevron-down", 12))),
      h("button", { class: "cg-hmenu", "aria-label": `Column menu ${col.name}`, onclick: (e) => headerMenu(col.name, e.currentTarget) }, icon("more", 12)),
      h("span", { class: "cg-rz", onpointerdown: (e) => startResize(e, col) }),
    );
    return c;
  }
  function newLine(rowEl, r) {
    let x = 0;
    for (const col of pinCols) { rowEl.append(cellEl(col, r, x)); x += widthOf(col); }
    const spacer = h("div", { class: "cg-spacer" }); rowEl.append(spacer);
    return { el: rowEl, spacer, c0: 0, c1: -1, r };
  }
  function fit(line, c0, c1) {
    if (line.c1 < line.c0 || c0 > line.c1 || c1 < line.c0) { while (line.spacer.nextSibling) line.spacer.nextSibling.remove(); line.c0 = c0; line.c1 = c0 - 1; }
    while (line.c0 < c0) { line.spacer.nextSibling.remove(); line.c0++; }
    while (line.c1 > c1) { line.el.lastChild.remove(); line.c1--; }
    while (line.c0 > c0) { line.c0--; line.spacer.after(cellEl(scrollCols[line.c0], line.r)); }
    while (line.c1 < c1) { line.c1++; line.el.append(cellEl(scrollCols[line.c1], line.r)); }
    line.spacer.style.width = `${offs[c0] ?? 0}px`;
  }

  // ---- render window ----
  function render() {
    raf = 0;
    const vw = scroller.clientWidth, vh = Math.max(0, scroller.clientHeight - ROW_H), st = scroller.scrollTop, sl = scroller.scrollLeft;
    if (!vw) return;
    if (vw !== laidW && pinnedNames.length) layout();
    else laidW = vw;
    if (drawn !== ver) { for (const l of lines.values()) l.el.remove(); lines.clear(); headEl.replaceChildren(); head = null; drawn = ver; }
    const r0 = Math.max(0, Math.floor(st / ROW_H) - OVER_ROWS), r1 = Math.min(rowCount - 1, Math.ceil((st + vh) / ROW_H) + OVER_ROWS);
    let lo = 0, hi = scrollCols.length; // first column whose right edge is past the scrolled-in left edge
    while (lo < hi) { const m = (lo + hi) >> 1; if (offs[m + 1] > sl) hi = m; else lo = m + 1; }
    const c0 = Math.max(0, lo - OVER_COLS);
    let c1 = lo; while (c1 < scrollCols.length && offs[c1] < sl + vw - pinW) c1++;
    c1 = Math.min(scrollCols.length - 1, c1 + OVER_COLS);
    if (!head) head = newLine(headEl, -1);
    fit(head, c0, c1);
    for (const [r, l] of lines) if (r < r0 || r > r1) { l.el.remove(); lines.delete(r); }
    for (let r = r0; r <= r1; r++) {
      let l = lines.get(r);
      if (!l) {
        const rowEl = h("div", { class: "cg-row", role: "row", "aria-rowindex": r + 2, dataset: { r } });
        rowEl.style.top = `${r * ROW_H}px`; rowEl.style.width = `${totalW}px`;
        if (r >= Math.min(selA, selB) && r <= Math.max(selA, selB)) rowEl.classList.add("sel");
        l = newLine(rowEl, r); lines.set(r, l); body.append(rowEl);
      }
      fit(l, c0, c1);
    }
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(render); };
  const redraw = () => { layout(); schedule(); };
  scroller.addEventListener("scroll", schedule, { passive: true });
  const ro = new ResizeObserver(schedule); ro.observe(scroller);

  // ---- sort, resize, menus ----
  function cycleSort(name) {
    const dir = sort?.name !== name ? "asc" : sort.dir === "asc" ? "desc" : null;
    sort = dir ? { name, dir } : null; ver++; schedule(); opts.onSort?.(name, dir);
  }
  function startResize(e, col) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = widthOf(col), t = e.currentTarget, cell = t.parentElement;
    let w = w0;
    t.setPointerCapture(e.pointerId); t.classList.add("on");
    const move = (m) => { w = Math.min(MAX_W, Math.max(MIN_W, w0 + m.clientX - x0)); cell.style.width = `${w}px`; }; // preview; rows follow on release
    const up = () => { t.removeEventListener("pointermove", move); t.removeEventListener("pointerup", up); widths.set(col.name, w); redraw(); emit("resize"); };
    t.addEventListener("pointermove", move); t.addEventListener("pointerup", up);
  }
  function headerMenu(name, anchor) {
    if (opts.onHeaderMenu) return opts.onHeaderMenu(name, anchor);
    const pinned = pinnedNames.includes(name);
    openMenu(anchor, [
      { label: "Sort ascending", onClick: () => setSortAndNotify(name, "asc") },
      { label: "Sort descending", onClick: () => setSortAndNotify(name, "desc") },
      { label: "Clear sort", disabled: sort?.name !== name, onClick: () => setSortAndNotify(name, null) },
      null,
      { label: pinned ? "Unpin" : "Pin", onClick: () => api.setPinned(pinned ? pinnedNames.filter((n) => n !== name) : [...pinnedNames, name]) },
      { label: "Hide column", onClick: () => api.setHidden(name, true) },
      { label: "Copy column", onClick: () => copyText(columnText(name)) },
    ]);
  }
  const setSortAndNotify = (name, dir) => { api.setSort(dir ? name : null, dir); opts.onSort?.(name, dir); };
  const columnText = (name) => Array.from({ length: rowCount }, (_, r) => text(opts.cell(r, name))).join("\n");

  // ---- selection, keyboard, copy ----
  function paintSelection() {
    const a = Math.min(selA, selB), b = Math.max(selA, selB);
    for (const [r, l] of lines) l.el.classList.toggle("sel", r >= a && r <= b);
    for (const c of body.querySelectorAll(".act")) c.classList.remove("act");
    if (active) lines.get(active.r)?.el.querySelector(`[data-c="${CSS.escape(active.name)}"]`)?.classList.add("act");
  }
  function select(r, name, extend) {
    r = Math.max(0, Math.min(rowCount - 1, r)); if (rowCount === 0) return;
    active = { r, name }; if (extend && selA >= 0) selB = r; else selA = selB = r;
    ensureVisible(r, name); render(); paintSelection();
  }
  function ensureVisible(r, name) {
    const vh = scroller.clientHeight - ROW_H, top = r * ROW_H;
    if (top < scroller.scrollTop) scroller.scrollTop = top; else if (top + ROW_H > scroller.scrollTop + vh) scroller.scrollTop = top + ROW_H - vh;
    const i = scrollCols.findIndex((c) => c.name === name);
    if (i >= 0) {
      const room = scroller.clientWidth - pinW;
      if (offs[i] < scroller.scrollLeft) scroller.scrollLeft = offs[i]; else if (offs[i + 1] > scroller.scrollLeft + room) scroller.scrollLeft = Math.min(offs[i], offs[i + 1] - room);
    }
  }
  // A cut or reformatted cell tells its full value on hover (measured then, not for every cell drawn).
  body.addEventListener("mouseover", (e) => {
    const c = e.target.closest(".cg-cell"); if (!c) return;
    const full = text(opts.cell(Number(c.parentElement.dataset.r), c.dataset.c));
    if (c.scrollWidth > c.clientWidth || c.textContent !== full) c.title = full; else c.removeAttribute("title");
  });
  body.addEventListener("click", (e) => {
    const cell = e.target.closest(".cg-cell"), row = e.target.closest(".cg-row"); if (!row) return;
    const r = Number(row.dataset.r), name = cell?.dataset.c ?? active?.name ?? displayed()[0]?.name;
    select(r, name, e.shiftKey); scroller.focus({ preventScroll: true });
    opts.onRowClick?.(r, { column: name, event: e });
  });
  const displayed = () => [...pinCols, ...scrollCols];
  scroller.addEventListener("keydown", (e) => {
    if (e.target !== scroller || !active) { if (e.target === scroller && rowCount && ["ArrowDown", "ArrowRight"].includes(e.key)) { select(0, displayed()[0]?.name); opts.onKeySelect?.(0); e.preventDefault(); } return; }
    const cols = displayed(), ci = cols.findIndex((c) => c.name === active.name), page = Math.max(1, Math.floor((scroller.clientHeight - ROW_H) / ROW_H) - 1);
    const to = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [page, 0], PageUp: [-page, 0], Home: [0, -1e9], End: [0, 1e9] }[e.key];
    if (!to) return;
    e.preventDefault();
    select(active.r + to[0], cols[Math.max(0, Math.min(cols.length - 1, ci + to[1]))]?.name, e.shiftKey);
    if (active) opts.onKeySelect?.(active.r);
  });
  function copyPayload() {
    if (!active) return "";
    const a = Math.min(selA, selB), b = Math.max(selA, selB);
    if (b > a) {
      const cols = displayed(), rows = Array.from({ length: Math.min(b - a + 1, 10000) }, (_, i) => Object.fromEntries(cols.map((c) => [c.name, text(opts.cell(a + i, c.name))])));
      return copyTsv(rows, cols.map((c) => ({ name: c.name, label: c.label })));
    }
    return text(opts.cell(active.r, active.name));
  }
  scroller.addEventListener("copy", (e) => { const t = copyPayload(); if (t) { e.clipboardData.setData("text/plain", t); e.preventDefault(); } });

  // ---- public API ----
  const api = {
    el, scroller,
    setRows(n) { rowCount = n; if (selA >= n) selA = selB = -1; if (active && active.r >= n) active = null; redraw(); },
    refresh() { ver++; schedule(); },
    setColumns(cols, pinned) { columns = cols.map((c) => (typeof c === "string" ? { name: c } : c)); if (pinned) pinnedNames = [...pinned]; redraw(); },
    columns: () => columns, keep: () => opts.keep ?? [], isHidden: (n) => hidden.has(n), hiddenCount: () => hidden.size,
    setHidden(name, on) { on ? hidden.add(name) : hidden.delete(name); redraw(); emit("hidden"); },
    setHiddenMany(names, on) { for (const n of names) on ? hidden.add(n) : hidden.delete(n); redraw(); emit("hidden"); },
    showAll() { hidden.clear(); redraw(); emit("hidden"); },
    setPinned(names) { pinnedNames = [...names]; redraw(); emit("pinned"); },
    setSort(name, dir) { sort = name && dir ? { name, dir } : null; ver++; schedule(); },
    setWidth(name, w) { widths.set(name, Math.min(MAX_W, Math.max(MIN_W, w))); redraw(); },
    scrollToColumn(name) { const i = scrollCols.findIndex((c) => c.name === name); if (i >= 0) scroller.scrollLeft = offs[i]; else scroller.scrollLeft = 0; schedule(); },
    scrollToRow(r) { scroller.scrollTop = Math.max(0, r * ROW_H); schedule(); },
    openChooser: (anchor) => openChooser(anchor, api),
    selectedRows: () => (selA < 0 ? [] : Array.from({ length: Math.abs(selB - selA) + 1 }, (_, i) => Math.min(selA, selB) + i)),
    clearSelection() { selA = selB = -1; active = null; paintSelection(); },
    textForCopy: copyPayload,
    getState: () => ({ hidden: [...hidden], pinned: pinnedNames.filter((n) => columns.some((c) => c.name === n)), widths: Object.fromEntries(widths), sort, shown: pinCols.length + scrollCols.length }),
    destroy() { ro.disconnect(); closePopover(); cancelAnimationFrame(raf); el.replaceChildren(); el.classList.remove("cg"); },
  };
  api.setColumns(opts.columns ?? []);
  return api;
}
