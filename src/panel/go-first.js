// Go before any environment exists: say so and offer the two ways in.
import { h, clear } from "../ui/dom.js";
import { looksLikeFno } from "../shared/url.js";

export function firstRun(list, S, api) {
  clear(list);
  const can = S.tab.url && !S.tab.env && looksLikeFno(S.tab.url);
  list.append(h("div", { class: "empty stack" },
    h("p", {}, "Add an environment to start."),
    S.note ? h("p", { class: "muted", role: "status" }, S.note) : null,
    can ? h("button", { class: "btn primary", onclick: () => api.addSite() }, "Add this site") : null,
    h("button", { class: can ? "btn" : "btn primary", onclick: () => api.openOptions() }, "Open Options"),
    // Only where the tab's address is readable: elsewhere "Add this site" could never show up here.
    !can && /^https?:/i.test(S.tab.url) ? h("p", { class: "muted" }, "Or open your F&O page and click Add this site here.") : null));
  if (S.popup) list.querySelector(".btn.primary")?.focus(); // nothing else to type into
}
