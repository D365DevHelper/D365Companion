// Environment list for the Options tab (plan 3.4): pure helpers (unit-tested) + the row renderer.
import { h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { KINDS } from "../shared/model.js";
import { parseFnoUrl } from "../shared/url.js";

export const KIND_LABEL = { prod: "Production", preprod: "Pre-production", uat: "UAT", test: "Test", dev: "Development", other: "Other (not marked)" };

/** The company in a pasted F&O address (`?cmp=`), upper-cased, or null. */
export const companyOf = (input) => {
  const s = String(input).trim();
  return parseFnoUrl(/^[a-z]+:\/\//i.test(s) ? s : "https://" + s)?.company?.toUpperCase() || null;
};

/** Environments in chip order. */
export const sorted = (envs) => [...envs].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

/** Mutating: assign order 1..n following array order. */
export const renumber = (envs) => { envs.forEach((e, i) => { e.order = i + 1; }); return envs; };

/** Move env `id` to position `to` (0-based, clamped). Returns a new, renumbered array in order. */
export function moveEnv(envs, id, to) {
  const list = sorted(envs);
  const from = list.findIndex((e) => e.id === id);
  if (from < 0) return list;
  const [e] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, e);
  return renumber(list);
}

/** "USMF, usrt;USMF" -> ["USMF", "USRT"] (upper-cased, de-duplicated, order kept). */
export const parseCompanies = (text) => [...new Set(String(text || "").split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];

export const originPattern = (env) => env.origin.replace(/\/+$/, "") + "/*";

/** Guess from the typed address, or null when it cannot be a host (the URL parser accepts "not a url"). */
export function checkAddress(input, guessEnv) {
  const g = guessEnv(String(input).trim());
  if (!g) return null;
  const host = new URL(g.origin).hostname;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(host) && (host.includes(".") || host === "localhost") ? g : null;
}

/** A new environment record from a guess ({name, short, kind, origin}). */
export const makeEnv = (guess, id, order, company = null) => ({
  id, name: guess.name, short: guess.short, kind: guess.kind, origin: guess.origin,
  defaultCompany: company, expectedCompanies: [], lng: null, appConnection: null, order,
});

const field = (label, ctl, hint) => h("label", { class: "field" }, h("span", { class: "small muted" }, label), ctl, hint && h("span", { class: "small muted" }, hint));

/**
 * Render rows into `host`. api = { save(id, patch), move(id, toIndex), remove(id), allow(id) }; state = { envs, perms, confirming, open, added }.
 * Rows re-render only on structural changes; text edits save on `change` without touching the DOM (keeps focus).
 */
export function renderEnvList(host, state, api, rerender) {
  clear(host);
  const envs = sorted(state.envs);
  if (!envs.length) {
    host.append(h("p", { class: "muted empty", id: "env-empty" }, "No environments yet. Paste the address of an F&O page above; the browser will ask to allow that one site."));
    return;
  }
  const head = h("div", { class: "env-head section-label" }, h("span", { class: "c-grip" }), h("span", { class: "c-name" }, "Name"),
    h("span", { class: "c-short" }, "Short"), h("span", { class: "c-kind" }, "Kind"));
  const list = h("div", { class: "env-rows", role: "list" });
  envs.forEach((env, i) => list.append(row(env, i, envs.length, state, api, rerender)));
  host.append(head, list);
  if (envs.some((e) => state.perms[e.id] === false)) {
    host.append(h("p", { class: "small muted", id: "perm-note" }, "Not allowed yet: links to these sites still work; the page strip, inspector and data do not until you allow the site."));
  }
}

function row(env, i, n, state, api, rerender) {
  const allowed = state.perms[env.id] !== false;
  const open = state.open === env.id;
  const prod = env.kind === "prod";
  const dot = h("span", { class: `dot ${env.kind}` });
  const grip = h("button", {
    class: "btn ghost icon grip", "aria-label": `Reorder ${env.name}`, title: "Drag, or Alt+Up / Alt+Down",
    onmousedown: () => { r.draggable = true; },
    onkeydown: (e) => {
      if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      api.move(env.id, i + (e.key === "ArrowUp" ? -1 : 1)).then(() => document.querySelector(`[data-env="${env.id}"] .grip`)?.focus());
    },
  }, icon("grip"));
  const name = h("input", { class: "c-name", value: env.name, "aria-label": "Name", onchange: (e) => e.target.value.trim() ? api.save(env.id, { name: e.target.value.trim() }) : (e.target.value = env.name) });
  const short = h("input", { class: "c-short", value: env.short, "aria-label": "Short name", onchange: (e) => e.target.value.trim() ? api.save(env.id, { short: e.target.value.trim() }) : (e.target.value = env.short) });
  const kind = h("select", { class: "c-kind", "aria-label": "Kind", onchange: async (e) => { if (state.added === env.id) state.added = null; await api.save(env.id, { kind: e.target.value }); rerender(); } },
    KINDS.map((k) => h("option", { value: k, selected: k === env.kind }, KIND_LABEL[k])));
  const addr = h("span", { class: "c-addr mono small", title: env.origin }, env.origin.replace(/^https?:\/\//, ""));
  const status = h("span", { class: "small status" },
    prod && h("strong", { class: "prod-word" }, "PRODUCTION"),
    !allowed && [h("span", { class: "warn-text" }, "Not allowed yet"), " ", h("a", { href: "#", class: "allow", onclick: (e) => { e.preventDefault(); api.allow(env.id); } }, "Allow")]);
  const ask = env.kind === "other" && state.added === env.id && h("span", { class: "small warn-text kind-note" }, "Is this production? Set its kind so it is marked.");
  const more = h("button", { class: "btn ghost icon", "aria-label": `Details for ${env.name}`, "aria-expanded": String(open), onclick: () => { state.open = open ? null : env.id; rerender(); } }, icon(open ? "chevron-down" : "chevron-right"));
  const del = h("button", { class: "btn ghost icon del", "aria-label": `Remove ${env.name}`, onclick: () => { state.confirming = env.id; rerender(); } }, icon("x"));
  const r = h("div", { class: `env ${prod ? "prod" : ""}`, role: "listitem", dataset: { env: env.id },
    ondragstart: (e) => { e.dataTransfer.setData("text/plain", env.id); e.dataTransfer.effectAllowed = "move"; },
    ondragend: () => { r.draggable = false; },
    ondragover: (e) => { e.preventDefault(); r.classList.add("over"); },
    ondragleave: () => r.classList.remove("over"),
    ondrop: (e) => { e.preventDefault(); r.classList.remove("over"); const id = e.dataTransfer.getData("text/plain"); if (id && id !== env.id) api.move(id, i); },
  }, h("div", { class: "env-main item" }, grip, dot, name, short, kind, more, del, h("div", { class: "env-sub" }, addr, status, ask)));
  if (state.confirming === env.id) {
    r.append(h("div", { class: "env-confirm small" },
      h("span", { class: "grow" }, `Remove ${env.name}? This also removes its site permission, its cached metadata and its settings in links. Links limited to it alone will not open anywhere.`),
      h("button", { class: "btn", onclick: () => { state.confirming = null; rerender(); } }, "Keep"),
      h("button", { class: "btn primary confirm-remove", onclick: () => api.remove(env.id) }, "Remove")));
  }
  if (open) {
    const co = h("input", { value: env.defaultCompany || "", placeholder: "e.g. USMF", "aria-label": "Default company", onchange: (e) => api.save(env.id, { defaultCompany: e.target.value.trim().toUpperCase() || null }) });
    const ex = h("input", { value: (env.expectedCompanies || []).join(", "), placeholder: "USMF, USRT", "aria-label": "Expected companies", onchange: (e) => api.save(env.id, { expectedCompanies: parseCompanies(e.target.value) }) });
    const conn = h("input", { value: env.appConnection || "", placeholder: "name of the D365 Suite app connection", "aria-label": "D365 Suite app connection", onchange: (e) => api.save(env.id, { appConnection: e.target.value.trim() || null }) });
    const lng = h("input", { value: env.lng || "", placeholder: "e.g. en-us", "aria-label": "Language", onchange: (e) => api.save(env.id, { lng: e.target.value.trim() || null }) });
    r.append(h("div", { class: "env-more" },
      field("Default company", co, "Used when the open tab is not this environment."),
      field("Expected companies", ex, "Any other company on a page here shows a warning."),
      field("D365 Suite app connection", conn), field("Language", lng)));
  }
  return r;
}
