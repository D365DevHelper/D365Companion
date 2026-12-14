// Side panel mode "This page" (plan 3.2). mount(el, { S, send, refresh, addSite }) -> { update }; S = panel state { doc, envs, selected, tab:{id,url,env,company} }.
// Sections: identity, Open in, toolbar (Inspect, Find on page), picked-control card, process-guide steps. Page data stays here.
import { ext, onMessage, url as extUrl } from "../shared/api.js";
import { MSG, normalizeOrigin } from "../shared/model.js";
import { parseFnoUrl, buildFnoUrl, viewerHref, looksLikeFno, isClassRunnerUrl } from "../shared/url.js";
import { flatten, applyOverride } from "../shared/routes.js";
import { getGuides, stepsForForm, tablesFor } from "../shared/catalog.js";
import { h, clear, $, copyText } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { showMenu, headingMenu, headings, addUnder, routeFromUrl } from "./tree.js";
import { pageKey } from "./go-edit.js";
import { guideEl } from "./guide.js";
import { bridgeAction } from "../ui/bridge-action.js";
import { fetchGuides } from "../shared/bridge.js";
import { mountDiag } from "./diag.js";

export function mount(el, { S, send, refresh, addSite }) {
  const link = h("link", { rel: "stylesheet", href: new URL("./page.css", import.meta.url).href });
  document.head.append(link);
  const st = { state: null, picked: null, inspect: false, since: Date.now(), guides: undefined, tabId: null, url: null, envId: null };
  const idEl = h("div", { class: "region" }), openEl = h("div", { class: "region row openin" }), cardEl = h("div", { class: "region" }), guideBox = h("div", {});
  const note = h("div", { class: "small muted note" }), wait = h("div", { class: "small muted note" });
  const find = h("input", { type: "search", placeholder: "Find on page", "aria-label": "Find on page", class: "grow",
    onkeydown: async (e) => { if (e.key === "Enter" && find.value.trim()) setNote((await highlight(find.value.trim())) ? "Shown on the page." : "Not on this page"); } });
  const inspectBtn = h("button", { class: "btn", "aria-pressed": "false", onclick: () => toggleInspect(!st.inspect) }, icon("target", 14), "Inspect");
  const more = h("button", { class: "btn ghost icon", "aria-label": "More", title: "More", onclick: (ev) => {
    const r = ev.currentTarget.getBoundingClientRect(), p = page(), route = routeFromUrl(S.tab.url), x = r.left - 120, y = r.bottom;
    showMenu($("#app"), x, y, [
      { label: "Copy link", run: () => copyText(buildFnoUrl(S.tab.env, p.u)) },
      ...switchCompanyItems(p),
      route ? { label: "Add to pages", run: () => addPage(route, x, y) } : null].filter(Boolean));
  } }, icon("more", 14));
  const toolbar = h("div", { class: "region row toolbar" }, inspectBtn, find, more);
  el.append(idEl, openEl, wait, toolbar, note, cardEl, guideBox);
  const diag = mountDiag(el, S);

  const setNote = (t = "") => { note.textContent = t; note.classList.toggle("hidden", !t); };
  const tabMsg = (msg) => (S.tab.id == null ? Promise.resolve(null) : ext.tabs.sendMessage(S.tab.id, msg).catch(() => null));

  function page() {
    const u = parseFnoUrl(S.tab.url) || {};
    const mi = (st.state?.mi ?? u.mi) || null;
    return { mi, form: st.state?.form || u.form || mi, company: st.state?.company || u.company || null, u };
  }

  /** The same route and duplicate check as the "+" in Go, answered with a line here. */
  function addPage(route, x, y) {
    const key = pageKey(route), under = (parts) => parts.slice(-2).join(" / ") || "No heading";
    const hit = flatten(S.doc.routes).find((f) => pageKey(f.route) === key || pageKey(applyOverride(f.route, S.tab.env.id)) === key);
    if (hit) return setNote(`Already saved under ${under(hit.path)}.`);
    headingMenu($("#app"), x, y, S.doc.routes, async (choice) => {
      const label = choice.name || under(headings(S.doc.routes).find((c) => c.id === choice.id).parts);
      await addUnder(route, choice);
      setNote(`Added under ${label}.`);
    });
  }

  async function highlight(text) {
    const tries = [["label", text], ["label", text.split(">").pop().trim()], ["control", text]];
    for (const [by, value] of tries) if ((await tabMsg({ type: MSG.HIGHLIGHT, by, value }))?.found) return true;
    return false;
  }
  async function toggleInspect(on) {
    const r = await tabMsg({ type: MSG.INSPECT_SET, on });
    if (!r && on) return setNote("Page tools are not ready on this tab. Reload it.");
    st.inspect = on; setNote(""); inspectBtn.setAttribute("aria-pressed", String(on));
  }
  /** One menu line per other company the env knows (default + expected); same page, same tab, other `cmp`. */
  const switchCompanyItems = (p) => {
    const env = S.tab.env, cur = (p.company || "").toUpperCase();
    if (env.kind === "prod" && isClassRunnerUrl(S.tab.url)) return []; // decision 18: the background refuses it too
    return [...new Set([env.defaultCompany, ...(env.expectedCompanies || [])].filter(Boolean).map((c) => c.toUpperCase()))].filter((c) => c !== cur)
      .map((c) => ({ label: `Switch company to ${c}`, run: () => send(MSG.NAV_OPEN, { url: buildFnoUrl(env, { ...p.u, company: c }), newTab: false, tabId: S.tab.id }) }));
  };

  const copyBtn = (text) => { const b = h("button", { class: "btn ghost icon", "aria-label": `Copy ${text}`, title: "Copy", onclick: async () => {
    if (await copyText(text)) { b.replaceChildren(icon("check", 14)); setTimeout(() => b.replaceChildren(icon("copy", 14)), 1200); }
  } }, icon("copy", 14)); return b; };
  const idRow = (value, kind) => h("div", { class: "row idrow", dataset: { kind } }, h("span", { class: "grow", title: value }, value), h("span", { class: "muted small" }, kind), copyBtn(value));

  function renderIdentity() {
    const p = page();
    clear(idEl, p.mi ? idRow(p.mi, "menu item") : null, p.form && p.form !== p.mi ? idRow(p.form, "form") : null,
      p.company ? idRow(p.company, "company") : null, !p.mi && !p.form ? h("p", { class: "note muted" }, "No page name in this address.") : null);
    const env = S.tab.env;
    const others = S.envs.filter((e) => e.id !== env.id && !(e.kind === "prod" && isClassRunnerUrl(S.tab.url)));
    openEl.classList.toggle("hidden", !others.length);
    clear(openEl, h("span", { class: "muted small" }, "Open in:"), others.map((e) => h("button", {
      class: "chip" + (e.kind === "prod" ? " prod" : ""), title: `Open this page in ${e.name}`, dataset: { env: e.id }, onclick: () => {
        const u = p.u;
        send(MSG.NAV_OPEN, { url: buildFnoUrl(e, { company: u.company, mi: u.mi, miType: u.miType, form: u.form, tableName: u.tableName, cls: u.cls, lng: u.lng, extra: u.extra, q: u.q }), newTab: true });
      } }, e.short || e.name)));
  }

  let cardToken = 0;
  async function renderCard() {
    const token = ++cardToken, d = st.picked;
    if (!d) return clear(cardEl, h("p", { class: "note muted" }, "Click Inspect, then a field or button."));
    const [a, ...rest] = d.control.split("_"), b = rest.join("_");
    const table = a && b ? (await tablesFor(a)).find((t) => t.name.toLowerCase() === a.toLowerCase())?.name : null;
    if (token !== cardToken) return;
    const row = (v, kind, cp) => h("div", { class: "row", dataset: { kind } }, h("span", { class: "grow mono", title: v }, v), h("span", { class: "muted small" }, kind), cp ? copyBtn(v) : null);
    clear(cardEl, h("div", { class: "row card-title" }, h("strong", { class: "grow", title: d.label || d.control }, d.label || d.control)),
      row(d.control, "control", true), d.role ? row(d.role, "type", false) : null, table ? row(`${table}.${b}`, "field (likely)", true) : null,
      d.help ? h("div", { class: "small muted note" }, d.help) : null,
      table ? h("button", { class: "btn ghost opentable", onclick: () => send(MSG.NAV_OPEN, { url: extUrl(viewerHref(S.tab.env.id, "table", table)), newTab: true }) }, icon("database", 14), `Open table ${table}`) : null);
  }

  async function renderGuide() {
    const p = page();
    st.guides ??= await getGuides().catch(() => null);
    const seen = new Set(), matches = [];
    for (const m of [...stepsForForm(st.guides, p.form), ...(p.mi && p.mi !== p.form ? stepsForForm(st.guides, p.mi) : [])]) if (!seen.has(m.step)) { seen.add(m.step); matches.push(m); }
    const update = st.guides?.source === "bundled" ? await bridgeAction({ label: "Update guides from D365 Suite app", id: "update-guides", run: fetchGuides, onDone: () => { st.guides = undefined; return renderGuide(); } }) : null;
    clear(guideBox, guideEl(matches, highlight), update);
  }

  function renderOff() {
    const addable = looksLikeFno(S.tab.url) && normalizeOrigin(S.tab.url);
    clear(idEl, h("p", { class: "note" }, "This tab is not one of your environments."),
      addable ? h("div", { class: "row" }, h("button", { class: "btn", onclick: async () => setNote(await addSite()) }, "Add this site")) : null);
  }

  function render() {
    const on = !!S.tab.env;
    diag.update();
    diag.root.classList.toggle("hidden", !on);
    for (const x of [openEl, toolbar, wait, cardEl, guideBox]) x.classList.toggle("hidden", !on);
    if (!on) return renderOff();
    renderIdentity();
    const ready = !!st.state;
    toolbar.classList.toggle("hidden", !ready);
    wait.classList.toggle("hidden", ready);
    if (ready && st.focused !== S.tab.id && !el.classList.contains("hidden")) { st.focused = S.tab.id; find.focus(); }
    if (!ready) {
      const late = Date.now() - st.since > 3000;
      clear(wait, late ? [h("div", {}, "Page tools are not running on this tab."), h("button", { class: "btn reload", onclick: reload }, "Reload tab")] : "Waiting for the page...");
      if (!late) setTimeout(() => st.state || load(), 3100);
      return clear(cardEl), clear(guideBox);
    }
    renderCard(); renderGuide();
  }

  async function reload() {
    st.since = Date.now();
    await ext.tabs.reload(S.tab.id).catch(() => {});
    render();
  }

  async function load() {
    await refresh();
    if (st.tabId !== S.tab.id) { st.tabId = S.tab.id; st.picked = null; st.inspect = false; st.since = Date.now(); inspectBtn.setAttribute("aria-pressed", "false"); }
    if (st.url !== S.tab.url) { st.url = S.tab.url; setNote(); }
    if (st.envId !== (S.tab.env?.id ?? null)) { st.envId = S.tab.env?.id ?? null; st.since = Date.now(); } // just added: give the scripts time
    const key = "pageState:" + S.tab.id;
    const s = ((await ext.storage.session?.get(key)) || {})[key];
    st.state = s && s.envId === S.tab.env?.id ? s : null;
    if (st.picked && st.state?.form && st.picked.form && st.picked.form !== st.state.form) st.picked = null;
    render();
  }

  onMessage((msg, sender) => {
    if (sender?.tab?.id !== S.tab.id) return undefined;
    if (msg?.type === MSG.INSPECT_PICKED) { const { type, ...d } = msg; st.picked = d; st.inspect = false; inspectBtn.setAttribute("aria-pressed", "false"); renderCard(); }
    if (msg?.type === MSG.INSPECT_SET && !msg.on) { st.inspect = false; inspectBtn.setAttribute("aria-pressed", "false"); }
    return undefined;
  });
  ext.storage.onChanged.addListener((ch, area) => { if (area === "session" && Object.keys(ch).some((k) => k.startsWith("pageState:"))) load(); });
  ext.tabs.onActivated.addListener(load);
  ext.tabs.onUpdated.addListener((id, info) => { if (id === S.tab.id || info.url) load(); });
  load();
  return { update: load };
}
