// Allow-list Markdown renderer (plan 9): paragraph, list, code (fenced and inline), bold. Nothing else is interpreted; links stay text.
// Every string goes in as a text node; no innerHTML.
import { h } from "../ui/dom.js";

function inline(text) {
  const out = [];
  for (const part of String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!part) continue;
    if (part.startsWith("**") && part.length > 4) out.push(h("strong", {}, part.slice(2, -2)));
    else if (part.startsWith("`") && part.length > 2) out.push(h("code", {}, part.slice(1, -1)));
    else out.push(part);
  }
  return out;
}

/** Markdown text -> DocumentFragment. Single newlines inside a paragraph are kept as spaces. */
export function renderMd(text) {
  const frag = document.createDocumentFragment();
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  let para = [], list = null, code = null;
  const flush = () => {
    if (para.length) frag.append(h("p", {}, inline(para.join(" ")))); para = [];
    if (list) frag.append(list.el), list = null;
  };
  for (const raw of lines) {
    if (code) {
      if (/^\s*```/.test(raw)) { frag.append(h("pre", {}, h("code", {}, code.join("\n")))); code = null; } else code.push(raw);
      continue;
    }
    if (/^\s*```/.test(raw)) { flush(); code = []; continue; }
    const li = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(raw);
    if (li) {
      const ordered = /^\s*\d/.test(raw);
      if (para.length) flush();
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, el: h(ordered ? "ol" : "ul") };
      list.el.append(h("li", {}, inline(li[1])));
    } else if (!raw.trim()) flush();
    else { if (list) flush(); para.push(raw.trim()); }
  }
  if (code) frag.append(h("pre", {}, h("code", {}, code.join("\n"))));
  flush();
  return frag;
}
