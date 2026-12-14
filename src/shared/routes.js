// Route tree operations (plan 4.1). Pure, no imports. The tree is { id, type: "folder", children: [...] };
// a route is { id, type: "route", name, target, company, params, q, tags, onlyEnvs, overrides }.

export const uid = (prefix = "n") => `${prefix}-${globalThis.crypto.randomUUID().slice(0, 8)}`;

export const newFolder = (name, children = []) => ({ id: uid("f"), type: "folder", name, children });
export const newRoute = (name, target, extra = {}) => ({
  id: uid("r"), type: "route", name, target, company: null, params: {}, q: null, tags: [], onlyEnvs: null, overrides: {}, ...extra,
});

/** Depth-first visit; fn(node, path, parent) where path = names of the enclosing folders (root excluded). */
export function walk(node, fn, path = [], parent = null) {
  fn(node, path, parent);
  if (node.type === "folder") {
    const inner = parent === null ? [] : [...path, node.name];
    for (const c of node.children || []) walk(c, fn, inner, node);
  }
}

/** All routes with their folder path: [{ route, path: ["Procurement", "Purchase requisitions"] }]. */
export function flatten(root) {
  const out = [];
  walk(root, (n, path) => { if (n.type === "route") out.push({ route: n, path }); });
  return out;
}

export function findNode(root, id) {
  let hit = null;
  walk(root, (n) => { if (!hit && n.id === id) hit = n; });
  return hit;
}

export function findParent(root, id) {
  let hit = null;
  walk(root, (n, _p, parent) => { if (!hit && n.id === id && parent) hit = { parent, index: parent.children.indexOf(n) }; });
  return hit;
}

/** Mutating. Adds node under folder `parentId` (root when null) at `index` (end by default). */
export function addNode(root, parentId, node, index) {
  const parent = parentId ? findNode(root, parentId) : root;
  if (!parent || parent.type !== "folder") throw new Error(`No folder ${parentId}`);
  parent.children.splice(index ?? parent.children.length, 0, node);
  return node;
}

/** Mutating. Returns the removed node or null. */
export function removeNode(root, id) {
  const hit = findParent(root, id);
  return hit ? hit.parent.children.splice(hit.index, 1)[0] : null;
}

/** Mutating. A folder cannot move into itself or its own subtree. Returns true when moved. */
export function moveNode(root, id, newParentId, index) {
  const node = findNode(root, id);
  const dest = newParentId ? findNode(root, newParentId) : root;
  if (!node || !dest || dest.type !== "folder" || (node.type === "folder" && findNode(node, dest.id))) return false;
  const from = findParent(root, id);
  if (!from) return false;
  from.parent.children.splice(from.index, 1);
  const at = from.parent === dest && index !== undefined && index > from.index ? index - 1 : index;
  dest.children.splice(at ?? dest.children.length, 0, node);
  return true;
}

/** Index of the next sibling shown the same way (a link, or a heading with links), `delta` = -1 up / 1 down; -1 at the ends. */
export function neighbour(root, id, delta) {
  const at = findParent(root, id);
  if (!at) return -1;
  const list = at.parent.children, { type } = list[at.index];
  for (let i = at.index + delta; i >= 0 && i < list.length; i += delta) {
    if (list[i].type === type && (type === "route" || flatten(list[i]).length)) return i;
  }
  return -1;
}

/** Mutating: swap a node with that neighbour. Returns true when moved. */
export function shiftNode(root, id, delta) {
  const to = neighbour(root, id, delta);
  if (to < 0) return false;
  const { parent, index } = findParent(root, id), list = parent.children;
  [list[index], list[to]] = [list[to], list[index]];
  return true;
}

/** The route as seen from one env: overrides[envId] may replace name, target, company, params, q. */
export function applyOverride(route, envId) {
  const o = route.overrides?.[envId];
  if (!o) return route;
  const { hidden, ...rest } = o;
  return { ...route, ...rest };
}

/** False when the env is outside `onlyEnvs` or the route is hidden for it by an override. */
export function isAvailable(route, envId) {
  if (Array.isArray(route.onlyEnvs) && route.onlyEnvs.length && !route.onlyEnvs.includes(envId)) return false;
  return !route.overrides?.[envId]?.hidden;
}

/** Environments (sorted by `order`) the route is available in. */
export function envsFor(route, environments) {
  return [...environments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).filter((e) => isAvailable(route, e.id));
}

/**
 * Mutating: forget an env id in every route (when the env is removed). A route limited to that env alone keeps the
 * dead id, so it opens nowhere (an empty list would mean "everywhere", production included).
 */
export function pruneEnv(root, envId) {
  walk(root, (n) => {
    if (n.type !== "route") return;
    const left = n.onlyEnvs?.filter((i) => i !== envId);
    if (left?.length) n.onlyEnvs = left;
    if (n.overrides) delete n.overrides[envId];
  });
}
