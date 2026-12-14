// Process-guide steps for the current form (plan 3.2): grouped by process, numbered, with "Show on page" for each action.
// Guides come from catalog.getGuides() (bridge cache, else the bundled snapshot); absent guides = nothing is drawn.
import { h } from "../ui/dom.js";
import { renderMd } from "./md.js";

const MAX_GROUPS = 3;

/** [{ process, step }] -> grouped [{ process, steps: [{ step, n }] }], n = 1-based position in the process. */
export function groupSteps(matches) {
  const by = new Map();
  for (const { process, step } of matches) {
    if (!by.has(process.id)) by.set(process.id, { process, steps: [] });
    by.get(process.id).steps.push({ step, n: process.steps.indexOf(step) + 1 });
  }
  return [...by.values()];
}

/** Markdown text clamped to two lines with a More / Less toggle (the guide must not fill the panel). */
function clamped(text, cls) {
  const box = h("div", { class: `md small clamp ${cls}` }, renderMd(text));
  const long = text.length > 120;
  const btn = long ? h("button", { class: "btn ghost more-btn", "aria-expanded": "false", onclick: () => {
    const open = box.classList.toggle("open"); btn.textContent = open ? "Short text" : "Full text"; btn.setAttribute("aria-expanded", String(open));
  } }, "Full text") : null;
  if (!long) box.classList.add("open");
  return [box, btn];
}

/** Steps between two matched steps (and before the first) that happen on other pages, as one muted line. */
export function gapText(from, to) {
  const a = from + 1, b = to - 1;
  return a === b ? `Step ${a} is on another page.` : `Steps ${a} to ${b} are on other pages.`;
}

function stepEl(step, n, show) {
  const acts = (step.actions || []).filter((a) => a.label);
  const msg = h("span", { class: "muted small notfound" });
  const row = (a) => h("div", { class: "act" },
    h("span", { class: "grow", title: a.does || a.label }, a.label),
    h("button", { class: "btn", onclick: async () => { msg.textContent = (await show(a.label)) ? "" : "Not on this page"; } }, "Show on page"));
  return h("div", { class: "step", dataset: { step: step.id } },
    h("div", { class: "step-title" }, h("span", { class: "muted" }, `Step ${n}`), step.title),
    clamped((step.what || "").split("\n\n")[0], "muted"),
    step.ours ? clamped(step.ours, "") : null,
    acts.map(row), msg);
}

/** el for `matches` (from catalog.stepsForForm); show(label) -> Promise<boolean>. null when there are no steps. */
export function guideEl(matches, show) {
  const groups = groupSteps(matches);
  if (!groups.length) return null;
  const group = (g) => h("section", { class: "guide", dataset: { process: g.process.id } },
    h("div", { class: "s-group row small" }, h("strong", { class: "grow ellipsis", title: g.process.title }, g.process.title)),
    g.steps.map(({ step, n }, i) => {
      const prev = i ? g.steps[i - 1].n : 0;
      return [n - prev > 1 ? h("p", { class: "small muted note gap" }, gapText(prev, n)) : null, stepEl(step, n, show)];
    }));
  const rest = groups.slice(MAX_GROUPS);
  return h("div", { class: "guides" }, h("div", { class: "section-label" }, "Steps of processes that use this page"), groups.slice(0, MAX_GROUPS).map(group),
    rest.length ? h("details", {}, h("summary", {}, `${rest.length} more process${rest.length > 1 ? "es" : ""}`), rest.map(group)) : null);
}
