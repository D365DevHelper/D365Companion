// Tiny DOM helpers. Text goes in with textContent only (plan section 9: no innerHTML, no eval). The extension CSP has
// style-src 'self', so never set a style attribute string; use classes, or el.style.prop = value (CSSOM is allowed).

/**
 * h("button", { class: "btn", onclick: fn, dataset: { id: 1 }, "aria-label": "x" }, "text", childEl, ...)
 * Children: strings/numbers become text nodes; null/false/undefined are skipped; arrays are flattened.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && k !== "list" && typeof v !== "object") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Remove all children; optionally put new ones in. */
export function clear(el, ...children) {
  el.replaceChildren();
  return append(el, children);
}

/** Copy text to the clipboard (needs a user gesture or clipboardWrite in some browsers). Returns true on success. */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
