// D365 Suite app pairing block (plan 3.4) for #slot-pairing, and the "Catalog file" link for #slot-catalog.
// Nothing here talks to the app until the user pairs or presses Refresh; the page checks `status` once at load, only when paired.
import { ext } from "../shared/api.js";
import { pair, unpair, status, refresh, getPairing, parseCode, BridgeError } from "../shared/bridge.js";
import { catalogInfo, importCatalogText, getGuides } from "../shared/catalog.js";
import { h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";

const LOOPBACK = ["http://127.0.0.1/*"];
const day = (at) => (at ? new Date(at).toISOString().slice(0, 10) : "");
const SOURCE = { bridge: "from D365 Suite app", file: "from a file" };

/** "Catalog: 11,842 tables, 3,960 entities, read 2026-12-06." or null when nothing is cached. */
export const catalogLine = (i) => i && `Catalog: ${i.tables.toLocaleString("en-US")} tables, ${i.entities.toLocaleString("en-US")} entities, ${i.menuItems.toLocaleString("en-US")} menu items, read ${day(i.at)} (${SOURCE[i.source] ?? i.source}).`;

/** Guides line: where the process guidance comes from right now. */
export async function guidesLine() {
  const g = await getGuides();
  if (!g) return "Guides: none available.";
  return `Guides: ${g.processes.length} processes (${g.source === "bridge" ? `from D365 Suite app, ${day(g.at)}` : "bundled snapshot"}).`;
}

export function mountPairing(slot) {
  const summary = slot.parentElement?.querySelector("summary");
  const code = h("input", { type: "text", id: "pair-code", class: "grow", placeholder: "Pairing code from the D365 Suite app > Settings > Companion", "aria-label": "Pairing code", autocomplete: "off", spellcheck: false });
  const err = h("p", { class: "small bad", id: "pair-error", role: "alert" });
  const info = h("div", { id: "pair-info", class: "stack small", role: "status" });
  const form = h("div", { class: "row pair-form" }, code, h("button", { class: "btn primary", id: "pair-btn", onclick: () => doPair() }, "Pair"));
  const actions = h("div", { class: "row pair-actions" },
    h("button", { class: "btn", id: "pair-refresh", onclick: () => doRefresh() }, icon("refresh"), "Refresh"),
    h("button", { class: "btn ghost", id: "pair-unpair", onclick: () => doUnpair() }, "Unpair"));
  const state = h("p", { class: "small muted", id: "pair-note" }, "Pairing needs the D365 Suite desktop app; that part of the app is not released yet.");
  clear(slot, state, form, actions, err, info);
  code.addEventListener("keydown", (e) => { if (e.key === "Enter") doPair(); });

  const title = (t) => { if (summary) summary.textContent = `D365 Suite app: ${t}`; };
  const line = (t) => h("p", { class: "small" }, t);
  async function draw(live) {
    const p = await getPairing();
    state.classList.toggle("hidden", !!p); form.classList.toggle("hidden", !!p); actions.classList.toggle("hidden", !p);
    title(!p ? "not paired" : live === false ? "paired, not running" : "paired");
    clear(info, p ? line(live === false ? "The D365 Suite app is not running. The cached catalog and guides are still used." : `Paired on port ${p.port}.`) : null,
      line(catalogLine(await catalogInfo()) ?? "No catalog yet. Pair with the D365 Suite app, or load a catalog file."), line(await guidesLine()));
  }
  const fail = (e) => { err.textContent = e instanceof BridgeError ? e.message : "Something went wrong."; };

  async function doPair() {
    err.textContent = "";
    const parsed = parseCode(code.value);
    if (!parsed) return fail(new BridgeError("invalid", "That is not a pairing code. It looks like 43650-ABCDEFGHIJKLMNOPQRSTUVWXYZ."));
    const asking = ext.permissions.request({ origins: LOOPBACK }).catch(() => false); // inside the click
    try {
      if (!(await asking)) return fail(new BridgeError("denied", "The browser must allow talking to this computer (127.0.0.1) first."));
      await pair(code.value);
      code.value = "";
      await refresh().catch(fail);
    } catch (e) { return fail(e); }
    await draw();
  }
  async function doRefresh() {
    err.textContent = "";
    try { const r = await refresh(); if (r.notes.length) err.textContent = r.notes.join(" "); } catch (e) { fail(e); return draw(e.code === "closed" || e.code === "timeout" ? false : undefined); }
    await draw();
  }
  async function doUnpair() {
    err.textContent = "";
    await unpair();
    await ext.permissions.remove({ origins: LOOPBACK }).catch(() => {});
    await draw();
  }

  (async () => {
    const p = await getPairing();
    await draw(p ? (await status()) !== null : undefined);
  })();
  return () => draw();
}

/** "Catalog file" link for #slot-catalog; reports in `slot`'s own status line under the links. */
export function mountCatalogFile(slot, onChange = () => {}) {
  const host = slot.closest("#transfer") ?? slot.parentElement;
  const msg = h("p", { class: "small muted transfer-msg", id: "catalog-msg", role: "status" });
  const file = h("input", { type: "file", accept: ".json,application/json", class: "hidden", id: "catalog-file", "aria-label": "Catalog file" });
  host.append(msg);
  const say = (t, bad) => { msg.textContent = t || ""; msg.classList.toggle("bad", !!bad); };
  file.addEventListener("change", async () => {
    const f = file.files[0]; file.value = "";
    if (!f) return;
    say("Reading the catalog file");
    try { const info = await importCatalogText(await f.text()); say(catalogLine(info)); onChange(); } catch (e) { say(e.message, true); }
  });
  slot.append(h("button", { class: "btn ghost", id: "catalog-btn", onclick: () => file.click() }, icon("database"), "Catalog file"), file);
}
