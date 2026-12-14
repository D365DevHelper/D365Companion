// The stored route tree as the Go panel shows it (flat sections by folder path), its edits, and the popup menus.
import { h } from "../ui/dom.js";
import { updateDoc } from "../shared/store.js";
import { walk, findNode, findParent, removeNode, addNode, moveNode, shiftNode, newRoute, newFolder, uid } from "../shared/routes.js";
import { parseFnoUrl } from "../shared/url.js";

/**
 * The stored tree as one flat list: [{ folder, label, parts, routes }]. First the links in no folder (folder null), then, depth first,
 * each folder that has links of its own, labelled with its path ("Procurement / Inquiries"). Other folders get no heading.
 */
export function sections(root) {
  const out = [];
  walk(root, (n, path) => {
    if (n.type !== "folder") return;
    const routes = n.children.filter((c) => c.type === "route"), top = n === root;
    const parts = top ? [] : [...path, n.name];
    if (routes.length) out.push({ folder: top ? null : n, label: parts.join(" / "), parts, routes });
  });
  return out;
}

/** A folder path as its last two parts; the parent gives way first, so the leaf is not the part that gets cut. */
export function pathLabel(parts) {
  const [up, leaf] = parts.length > 1 ? parts.slice(-2) : [null, parts[0]];
  return h("span", { class: "path" }, up ? h("span", { class: "up ellipsis" }, up) : null, h("span", { class: "leaf ellipsis" }, up ? ` / ${leaf}` : leaf));
}

/** Every folder as a heading choice: [{ id, label (full path), parts }], "No heading" (id null) first. */
export function headings(root) {
  const out = [{ id: null, label: "No heading", parts: ["No heading"] }];
  walk(root, (n, path) => { if (n.type === "folder" && n !== root) out.push({ id: n.id, label: [...path, n.name].join(" / "), parts: [...path, n.name] }); });
  return out;
}

/** What a heading picker offers: "No heading", then only folders that hold links themselves, one per path. Shown as the last two
 *  parts (the full path is the tooltip), or in full where two paths would read the same. */
export function pickable(root) {
  const byPath = new Map();
  for (const s of sections(root)) if (s.folder && !byPath.has(s.label.toLowerCase())) byPath.set(s.label.toLowerCase(), { id: s.folder.id, label: s.label, parts: s.parts });
  const list = [...byPath.values()], short = (c) => c.parts.slice(-2).join(" / ").toLowerCase();
  const clash = new Set(list.map(short).filter((x, i, all) => all.indexOf(x) !== i));
  return [headings(root)[0], ...list.map((c) => (clash.has(short(c)) ? { ...c, parts: null } : c))];
}

/** Mutating: the folder id of a choice { id } or { name } (an existing heading of that name, else a new one at the end). */
export function headingId(root, choice) {
  if (!choice.name) return choice.id ?? null;
  const hit = headings(root).find((x) => x.id && x.label.toLowerCase() === choice.name.toLowerCase());
  return hit ? hit.id : addNode(root, null, newFolder(choice.name)).id;
}

/** Mutating: drop `folder` and any parent that the removal of its last child left empty (an empty folder shows nowhere). */
function prune(root, folder) {
  while (folder && folder !== root && !folder.children.length) {
    const at = findParent(root, folder.id);
    at.parent.children.splice(at.index, 1);
    folder = at.parent;
  }
}

/** A route (or null) for the page the tab shows: from mi / f / table / class of its F&O url. */
export function routeFromUrl(href) {
  const p = parseFnoUrl(href);
  if (!p) return null;
  let target = null;
  if (p.mi === "SysTableBrowser" && p.tableName) target = { kind: "table", name: p.tableName, via: "browser" };
  else if (p.mi === "SysClassRunner" && p.cls) target = { kind: "class", name: p.cls };
  else if (p.mi) target = { kind: "mi", name: p.mi, ...(p.miType ? { miType: p.miType } : {}) };
  else if (p.form) target = { kind: "form", name: p.form };
  return target ? newRoute(target.name, target, { q: p.q, params: Object.fromEntries(p.extra) }) : null;
}

export const addUnder = (node, choice) => updateDoc((d) => { addNode(d.routes, headingId(d.routes, choice), node); });
export const renameNode = (id, name) => updateDoc((d) => { const n = findNode(d.routes, id); if (n && name) n.name = name; });
/** Copy of a link (new id), placed right after the original. */
export const duplicateNode = (id) => updateDoc((d) => {
  const at = findParent(d.routes, id), copy = structuredClone(findNode(d.routes, id));
  if (!at) return;
  copy.id = uid("r");
  copy.name += " copy";
  at.parent.children.splice(at.index + 1, 0, copy);
});
export const moveUnder = (id, choice) => updateDoc((d) => {
  const from = findParent(d.routes, id)?.parent, to = headingId(d.routes, choice);
  if (from && from.id !== (to ?? d.routes.id) && moveNode(d.routes, id, to)) prune(d.routes, from);
});
export const deleteNode = (id) => updateDoc((d) => {
  const from = findParent(d.routes, id)?.parent;
  if (removeNode(d.routes, id)) prune(d.routes, from);
});

export const shiftUnder = (id, delta) => updateDoc((d) => { shiftNode(d.routes, id, delta); });
/** Delete a link. Resolves to a function that puts it (and any heading removed with it) back where it was. */
export async function deleteLink(id) {
  let trail = []; // from the top level down to the link: [{ node, index }]
  await updateDoc((d) => {
    trail = [];
    for (let at = findParent(d.routes, id); at; at = findParent(d.routes, at.parent.id)) {
      trail.unshift({ node: structuredClone(at.parent.children[at.index]), index: at.index });
    }
    const from = findParent(d.routes, id)?.parent;
    if (removeNode(d.routes, id)) prune(d.routes, from);
  });
  return () => updateDoc((d) => {
    let parent = d.routes;
    trail.forEach(({ node, index }, i) => {
      let next = parent.children.find((c) => c.id === node.id);
      if (!next) {
        next = i < trail.length - 1 ? { ...node, children: [] } : node;
        parent.children.splice(Math.min(index, parent.children.length), 0, next);
      }
      parent = next;
    });
  });
}

/** Small popup at (x, y) inside `host`; items = [{ label, run, disabled?, parts? }] (no run = a muted line). Closes on the next click or Escape.
 *  Arrow Up / Down move between items; closing by key or item puts focus in the search box. */
export function showMenu(host, x, y, items) {
  host.querySelector(".menu")?.remove();
  const from = document.activeElement;
  const close = (back = true) => {
    const held = back && menu.contains(document.activeElement);
    menu.remove();
    document.removeEventListener("pointerdown", away, true);
    if (held) (host.querySelector(".search") || (from?.isConnected ? from : null))?.focus(); // typing goes on in the search box
  };
  const away = (e) => { if (!menu.contains(e.target)) close(false); };
  const menu = h("div", { class: "menu", role: "menu", tabindex: "-1", oncontextmenu: (e) => e.preventDefault() }, items.map((it) => (it.run
    ? h("button", { class: "item", role: "menuitem", title: it.label, disabled: !!it.disabled, onclick: () => { close(); it.run(); } },
      it.parts ? pathLabel(it.parts) : h("span", { class: "ellipsis" }, it.label))
    : h("p", { class: "menu-note small muted" }, it.label))));
  host.append(menu);
  place(host, menu, x, y);
  document.addEventListener("pointerdown", away, true);
  menu.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); close(); } // preventDefault: the popup must not close with it
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...menu.querySelectorAll("button:not(:disabled)")], by = e.key === "ArrowDown" ? 1 : -1;
    const at = all.indexOf(document.activeElement);
    all[at < 0 ? 0 : (at + by + all.length) % all.length]?.focus();
  });
  (menu.querySelector("button:not(:disabled)") || menu).focus();
  return close;
}

function place(host, menu, x, y) {
  menu.style.left = Math.max(0, Math.min(x, host.clientWidth - menu.offsetWidth)) + "px";
  menu.style.top = Math.max(0, Math.min(y, host.clientHeight - menu.offsetHeight)) + "px";
}

/** "Which heading?" popup: the existing ones or a new name. onPick({ id } | { name }). */
export function headingMenu(host, x, y, root, onPick) {
  const newName = () => {
    const close = showMenu(host, x, y, []);
    const menu = host.querySelector(".menu");
    const inp = h("input", { class: "heading-name", placeholder: "Heading name", "aria-label": "Heading name", onkeydown: (e) => {
      e.stopPropagation();
      const name = inp.value.trim();
      if (e.key === "Escape") { e.preventDefault(); close(); }
      if (e.key === "Enter" && name) { e.preventDefault(); close(); onPick({ name }); }
    } });
    menu.append(inp);
    place(host, menu, x, y);
    inp.focus();
  };
  showMenu(host, x, y, [...pickable(root).map((c) => ({ label: c.label, parts: c.parts, run: () => onPick({ id: c.id }) })),
    { label: "New heading...", run: newName }]);
}
