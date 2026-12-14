// Go panel edits: the row / heading menus, the name box, "+" and "Save link...", and the Undo line after a delete.
import { h, clear } from "../ui/dom.js";
import { walk, flatten, findNode, neighbour, applyOverride, newRoute } from "../shared/routes.js";
import { resolveRoute } from "../shared/url.js";
import { targetKey, tableRoute } from "../shared/search.js";
import { routeFromUrl, addUnder, renameNode, duplicateNode, moveUnder, shiftUnder, deleteNode, deleteLink, showMenu, headingMenu } from "./tree.js";

const UNDO_MS = 8000;
/** What makes two links the same page: kind + name, parameters and filter. */
export const pageKey = (r) => JSON.stringify([targetKey(r.target), Object.entries(r.params || {}).map(([k, v]) => `${k.toLowerCase()}=${v}`).sort(), r.q || ""]);

export function createEdit({ host, S, api, env, input, render }) {
  let editing = null, added = null, timer = null;

  function nameBox(node) {
    const done = (ok) => {
      if (editing !== node.id) return;
      const cancelAdd = !ok && added === node.id; // Escape on a link that was just added takes it out again
      editing = added = null;
      const name = inp.value.trim();
      (cancelAdd ? deleteNode(node.id) : ok && name ? renameNode(node.id, name) : Promise.resolve()).then(render);
    };
    const inp = h("input", { class: "rename", value: node.name, "aria-label": "Name", onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); done(e.key === "Enter"); } }, onblur: () => done(true) });
    return inp;
  }

  const rename = (id) => ({ label: "Rename", run: () => { editing = id; render(); } });
  const moves = (id) => [["Move up", -1], ["Move down", 1]].map(([label, by]) =>
    ({ label, disabled: neighbour(S.doc.routes, id, by) < 0, run: () => shiftUnder(id, by) }));

  /** Save `route` (not yet in the tree) under a heading to be picked at (x, y); `envId` = whose overrides count as "saved". */
  function save(route, envId, x, y) {
    const key = pageKey(route);
    const hit = flatten(S.doc.routes).find((f) => pageKey(f.route) === key || pageKey(applyOverride(f.route, envId)) === key);
    if (hit) return showMenu(host, x, y, [{ label: `Already saved under ${hit.path.slice(-2).join(" / ") || "No heading"}` }]);
    headingMenu(host, x, y, S.doc.routes, (choice) => { dismiss(); input.value = ""; editing = added = route.id; addUnder(route, choice); }); // the doc change redraws
  }

  /** "+": the page the active tab shows. */
  function addPage(button) {
    const route = S.tab.url ? routeFromUrl(S.tab.url) : null;
    const b = button.getBoundingClientRect(), box = host.getBoundingClientRect(), x = b.right - box.left, y = b.bottom - box.top;
    if (route) return save(route, S.tab.env?.id, x, y);
    showMenu(host, x, y, [{ label: S.tab.env ? "This page has no name in its address. Open a form first." : "Open an F&O page to add it." }]);
  }

  /** Menu items that change the links: picking one drops the Undo offer. */
  const edits = (items) => items.map((it) => ({ ...it, run: () => { dismiss(); it.run(); } }));

  /** A link's menu: a one-off "Open in <env>" (the selection stays); then the edit items (saved) or "Save link..." (not saved). */
  function rowItems(route, x, y) {
    const items = S.envs.filter((to) => to.id !== env().id && resolveRoute(route, to)).map((to) => ({ label: `Open in ${to.name}`, run: () => api.open(route, to) }));
    const { id } = route;
    if (!findNode(S.doc.routes, id)) {
      const t = route.target;
      if (t?.kind === "table" && !t.via) items.push({ label: "Open in table browser", run: () => api.open(tableRoute(t.name, "browser"), env()) });
      items.push(...edits([{ label: "Save link...", run: () => save(newRoute(route.name, structuredClone(route.target)), env().id, x, y) }]));
    } else if (!input.value.trim()) {
      items.push(...edits([rename(id), { label: "Duplicate", run: () => duplicateNode(id) }, ...moves(id),
        { label: "Move to...", run: () => headingMenu(host, x, y, S.doc.routes, (choice) => moveUnder(id, choice)) },
        { label: "Delete", run: () => remove(route) }]));
    }
    return items;
  }

  function headingItems(id, x, y) {
    const folder = findNode(S.doc.routes, id);
    let pages = 0; walk(folder, (n) => { if (n.type === "route") pages++; });
    return edits([rename(id), ...moves(id),
      { label: "Delete", run: () => showMenu(host, x, y, [
        { label: `Delete "${folder.name}" and its ${pages} page${pages > 1 ? "s" : ""}`, run: () => deleteNode(id) }, { label: "Keep it", run: () => {} }]) }]);
  }

  // One status line after deleting a link; it goes with the next edit, or after a while (moving around keeps it).
  const undoLine = h("div", { class: "undo hidden", role: "status" });
  function dismiss() {
    clearTimeout(timer);
    if (undoLine.contains(document.activeElement)) input.focus();
    undoLine.classList.add("hidden");
    clear(undoLine);
  }

  async function remove(route) {
    const restore = await deleteLink(route.id);
    dismiss();
    const text = `Deleted ${route.name}.`;
    const button = h("button", { class: "btn", onclick: () => { dismiss(); restore(); input.focus(); } }, "Undo");
    undoLine.append(h("span", { class: "ellipsis", title: text }, text), button);
    undoLine.classList.remove("hidden");
    button.focus();
    timer = setTimeout(dismiss, UNDO_MS);
  }

  return { nameBox, isEditing: (id) => editing === id, addPage, rowItems, headingItems, undoLine };
}
