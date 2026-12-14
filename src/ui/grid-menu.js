// Popovers for the grid: a plain action menu (header menu) and the column chooser. Text via textContent only; closes on outside click / Escape.
import { h, clear } from "./dom.js";
import { icon } from "./icons.js";

let current = null;
export function closePopover() { current?.(); current = null; }

function place(pop, anchor) {
  document.body.append(pop);
  const a = anchor.getBoundingClientRect(), w = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = `${Math.max(4, Math.min(a.left, innerWidth - w - 4))}px`;
  pop.style.top = `${a.bottom + ph + 8 > innerHeight ? Math.max(4, a.top - ph - 4) : a.bottom + 4}px`;
  const out = (e) => { if (!pop.contains(e.target)) closePopover(); };
  const key = (e) => { if (e.key === "Escape") { closePopover(); anchor.focus?.(); } };
  setTimeout(() => document.addEventListener("pointerdown", out, true));
  document.addEventListener("keydown", key, true);
  current = () => { pop.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key, true); };
}

/** items: [{ label, onClick, disabled }] (a null item is a separator). */
export function openMenu(anchor, items) {
  closePopover();
  const pop = h("div", { class: "cg-pop cg-menu", role: "menu" });
  for (const it of items) {
    if (!it) { pop.append(h("div", { class: "cg-sep" })); continue; }
    pop.append(h("button", { class: "cg-mi", role: "menuitem", disabled: !!it.disabled, onclick: () => { closePopover(); it.onClick(); } }, it.label));
  }
  place(pop, anchor);
  pop.querySelector("button:not(:disabled)")?.focus();
}

/** Column chooser: filter box + one checkbox per column + Hide all / Show all (of the listed columns). `grid` needs columns(), isHidden(), setHidden(), setHiddenMany(), scrollToColumn(). */
export function openChooser(anchor, grid) {
  closePopover();
  const list = h("div", { class: "cg-list" });
  const count = h("span", { class: "muted small" });
  const search = h("input", { type: "search", placeholder: "Filter columns", "aria-label": "Filter columns" });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const cols = grid.columns().filter((c) => !q || c.name.toLowerCase().includes(q));
    clear(list, cols.map((c) => {
      // The box shows or hides; the name scrolls the grid to the column.
      const go = h("button", { class: "cg-name", title: "Go to column", "aria-label": `Go to ${c.name}`, disabled: grid.isHidden(c.name), onclick: () => grid.scrollToColumn(c.name) },
        h("span", { class: "ellipsis", title: c.name }, c.label ?? c.name));
      const box = h("input", { type: "checkbox", "aria-label": `Show ${c.name}`, checked: !grid.isHidden(c.name), onchange: (e) => { grid.setHidden(c.name, !e.target.checked); go.disabled = !e.target.checked; count.textContent = tally(); } });
      return h("div", { class: "cg-opt" }, box, go);
    }));
  };
  const tally = () => `${grid.columns().length - grid.hiddenCount()} of ${grid.columns().length} shown`;
  count.textContent = tally();
  search.addEventListener("input", draw);
  const shownNames = () => grid.columns().filter((c) => !search.value.trim() || c.name.toLowerCase().includes(search.value.trim().toLowerCase())).map((c) => c.name);
  const setAll = (hide) => { const keep = new Set(hide ? grid.keep?.() : []); grid.setHiddenMany(shownNames().filter((n) => !keep.has(n)), hide); draw(); count.textContent = tally(); }; // acts on the columns the filter box lists; Hide all leaves the keys
  const pop = h("div", { class: "cg-pop cg-chooser", role: "dialog", "aria-label": "Columns" },
    h("div", { class: "cg-ch-head" }, search, h("button", { class: "btn ghost", id: "cols-hide-all", onclick: () => setAll(true) }, "Hide all"), h("button", { class: "btn ghost", id: "cols-show-all", onclick: () => setAll(false) }, "Show all"), h("button", { class: "btn icon ghost", "aria-label": "Close", onclick: closePopover }, icon("x"))),
    list, h("div", { class: "cg-ch-foot" }, count));
  draw();
  place(pop, anchor);
  search.focus();
}
