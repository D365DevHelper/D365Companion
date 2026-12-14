// Viewer tab (plan screen 3.3), layout owner: bar, regions, hash routing, env switch, states shared by the three modes.
// Modes: catalog-view.js, entity-view.js, table-view.js. Hash: #env=<id>&entity=<name> | &table=<name> | (none = catalog); `cmp`, `cols`, `f`, `s` (hashstate.js) optional;
// `find` = a key value: the entity view turns it into a filter and drops it.
import { ext } from "../shared/api.js";
import { loadDoc, onDocChange, getUi, setUi } from "../shared/store.js";
import { parseViewerHash, buildFnoUrl } from "../shared/url.js";
import { openCache, cachedEntities } from "../shared/metacache.js";
import { listEntities } from "../shared/meta.js";
import * as catalogMod from "../shared/catalog.js";
import * as bridge from "../shared/bridge.js";
import { h, clear, copyText } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openMenu } from "../ui/grid-menu.js";
import { mountCatalog } from "./catalog-view.js";
import { mountEntity } from "./entity-view.js";
import { mountTable } from "./table-view.js";
import { hashPart } from "./hashstate.js";
import { drawVia, cleanName } from "./via.js";

// views: per object, columns / filters / sort / options while this tab is open. memo: the catalog search text.
const S = { envs: [], ctrl: null, view: { opts: {} }, views: new Map(), memo: { query: "" }, cache: null, destroy: null, escape: null, status: null };
const app = document.getElementById("app");
const R = {};
for (const id of ["bar", "sub", "tabs", "tool", "content", "foot"]) R[id] = h("div", { id, class: id === "content" ? "content" : `region s-bar ${id}` });
R.tabs.className = "region s-tabs tabs";
app.append(R.bar, R.sub, R.tabs, R.tool, R.content, R.foot);

const hashOf = (p) => "#" + [...[["env", p.env], [p.kind, p.name], ["cmp", p.cmp], ["from", p.from], ["pick", p.pick], ["find", p.find]].filter(([k, v]) => k && v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`), p.rest].filter(Boolean).join("&");
/** Columns, filters and sort of the current address; they travel with it while the object stays the same. */
const restOf = () => hashPart(location.hash, ["cols", "f", "s"]);
const hashObject = (hash) => (hash.entity ? { kind: "entity", name: hash.entity } : hash.table ? { kind: "table", name: hash.table } : { kind: "catalog", name: "" });
/** Navigate by hash (history entry); replace = no entry. */
function nav(patch, replace = false) {
  const cur = hashObject(parseViewerHash(location.hash)), hs = parseViewerHash(location.hash);
  // A company belongs to its environment: switching drops it, so the target's default company applies.
  const next = { env: hs.env, ...cur, cmp: patch.env && patch.env !== hs.env ? undefined : hs.cmp, ...patch };
  const same = next.kind === cur.kind && next.name === cur.name;
  const keep = same ? { from: hs.from, pick: hs.pick, find: hs.find } : {}; // where the entity was opened from / "show the list" belong to the object
  const url = hashOf({ ...keep, ...next, rest: same ? restOf() : "" });
  if (replace) { history.replaceState(null, "", url); render(); } else location.hash = url;
}

const cache = () => (S.cache ??= openCache());
const wait = (what, text, bytes) => clear(R.content, h("div", { class: "state", role: "status", "aria-live": "polite" }, h("p", {}, text, bytes != null && h("span", { class: "muted" }, ` ${(bytes / 1e6).toFixed(1)} MB read`))));

/** Build the per-render context handed to a mode. */
function makeCtx(env, obj, hash) {
  const signal = S.ctrl.signal, view = S.view;
  const ctx = {
    env, envs: S.envs, view, memo: S.memo, signal, regions: R, obj, nav,
    from: obj.kind === "entity" ? cleanName(hash.from) : null, pick: hash.pick === "1", // see via.js
    find: hash.find?.trim().slice(0, 100) || null, // a key value to filter on (untrusted text; only ever a quoted literal)
    dead: () => signal.aborted,
    cache,
    catalog: () => catalogMod,
    company: () => (view.company ?? env.defaultCompany ?? "").toUpperCase() || null,
    syncCompany: () => syncCompany(env),
    bridge, status: () => (S.status ??= bridge.status().catch(() => null)), // once per tab; null = app closed or not paired
    openInApp: (target) => openInApp(target, env),
    onDestroy: (fn) => { S.destroy = fn; },
    onEscape: (fn) => { S.escape = fn; },
    fnoUrl: (parts) => buildFnoUrl(env, { company: ctx.company(), ...parts }),
    wait,
    async entities(refresh = false) {
      const c = await cache();
      const first = refresh || !(await c.getEntities(env.id));
      if (first) wait("meta", `Reading the entity list of ${env.short} (one time, about 20 s).`, 0);
      return cachedEntities(c, env, (e) => listEntities(e, { signal, onProgress: (b) => ctx.dead() || wait("meta", `Reading the entity list of ${env.short} (one time, about 20 s).`, b) }), refresh);
    },
    /** A problem in the content region (or, with `inline`, in the foot bar while rows stay on screen). */
    fail(err, { retry, inline = false, what = "this entity", host: into } = {}) {
      if (err?.name === "AbortError" || ctx.dead()) return;
      const host = into || (inline ? R.foot : R.content), kind = err?.kind;
      const retryBtn = retry && h("button", { class: "btn ghost", onclick: retry }, "Retry");
      let body;
      if (kind === "signed_out") body = [h("p", {}, `Not signed in to ${env.short}.`), h("a", { class: "btn primary", href: env.origin.replace(/\/+$/, "") + "/", target: "_blank", rel: "noopener" }, `Open ${env.short}`), retryBtn];
      else if (kind === "forbidden") body = [h("p", {}, `Your user cannot read ${what} in ${env.short}.`), retryBtn];
      else if (kind === "network") body = [h("p", {}, `Cannot reach ${env.short}. Is it online and your VPN connected?`), retryBtn];
      else body = [h("p", {}, String(err?.message || err).slice(0, 300)), err?.url && h("details", {}, h("summary", {}, "Details"), h("code", { class: "url" }, err.url)), retryBtn];
      if (inline) clear(host, h("div", { class: "foot-msg problem", role: "alert" }, body));
      else clear(host, h("div", { class: "state problem", role: "alert" }, body));
      if (kind === "signed_out" && retry) retryOnReturn(host.firstChild, retry, signal);
    },
  };
  return ctx;
}

/** After signing in on the other tab: coming back retries once, as long as that message is still on screen. */
function retryOnReturn(shown, retry, signal) {
  const done = new AbortController();
  const back = () => { if (document.visibilityState !== "visible") return; done.abort(); if (!signal.aborted && shown.isConnected) retry(); };
  window.addEventListener("focus", back, { signal: done.signal });
  document.addEventListener("visibilitychange", back, { signal: done.signal });
  signal.addEventListener("abort", () => done.abort(), { signal: done.signal });
}

/** While "All companies" is on, the company box is off and reads "All". */
function syncCompany(env) {
  const box = R.bar.querySelector("input.company");
  if (!box) return;
  box.disabled = !!S.view.opts.all;
  box.value = box.disabled ? "All" : S.view.company ?? env.defaultCompany ?? "";
}

/** env is null when the hash names an environment that no longer exists: only the way out is drawn. */
function drawBar(env, obj) {
  const kinds = { entity: "Data entity", table: "Table" };
  const chips = S.envs.map((e) => h("button", { class: `envchip ${e.kind}`, "aria-pressed": String(e.id === env?.id), title: e.name, onclick: () => { setUi({ selectedEnv: e.id }); if (e.id !== env?.id) nav({ env: e.id }); } },
    h("span", { class: `dot ${e.kind}` }), h("span", { class: "short" }, e.short)));
  const company = env && h("input", { class: "company", type: "text", list: "companies", placeholder: "Company", "aria-label": "Company", size: 6,
    onchange: (e) => nav({ cmp: e.target.value.trim().toUpperCase() || null }, true) });
  const companies = env && h("datalist", { id: "companies" }, [...new Set([env.defaultCompany, ...(env.expectedCompanies || [])].filter(Boolean))].map((c) => h("option", { value: c })));
  const more = env && h("button", { class: "btn icon ghost", "aria-label": "More", title: "More", onclick: (e) => moreMenu(e.currentTarget, env, obj) }, icon("more"));
  clear(R.bar,
    obj.kind !== "catalog" && h("button", { class: "btn ghost", onclick: () => nav({ kind: null, name: "" }) }, icon("arrow-left"), "Catalog"),
    obj.kind !== "catalog" && h("div", { class: "title" }, h("strong", { class: "ellipsis", id: "obj-name" }, obj.name), h("span", { class: "kindtag", id: "obj-kind" }, kinds[obj.kind]), obj.pub && obj.pub !== obj.name && h("span", { class: "muted small ellipsis" }, obj.pub)),
    h("div", { class: "grow" }), h("div", { class: "envs", role: "group", "aria-label": "Environment" }, chips),
    env?.kind === "prod" && h("span", { id: "prod-mark", class: "prodmark" }, "PRODUCTION"),
    obj.kind !== "catalog" && company, obj.kind !== "catalog" && companies, more);
  app.classList.toggle("is-prod", env?.kind === "prod");
  document.title = [obj.name || "Catalog", env?.short, "D365 Companion"].filter(Boolean).join(" · ");
  if (env) syncCompany(env);
}

/** "Open in D365 Suite app": the bridge answers true/false; a refusal gets a line in the bar for a few seconds (never silent). */
async function openInApp(target, env) {
  const ok = await bridge.openInApp(target, { name: env.name, origin: env.origin, company: (S.view.company ?? env.defaultCompany ?? "").toUpperCase() || null });
  if (ok) return;
  const msg = h("span", { class: "problem-text small", role: "alert", id: "suite-error" }, "The D365 Suite app did not open it. Is it running and paired?");
  R.bar.querySelector("#suite-error")?.remove();
  R.bar.append(msg); setTimeout(() => msg.remove(), 8000);
}

async function moreMenu(anchor, env, obj) {
  const st = await (S.status ??= bridge.status().catch(() => null));
  const items = [{ label: "Refresh metadata", onClick: async () => { await (await cache()).clearEnv(env.id); render(true); } }];
  if (obj.kind === "entity" && obj.odataUrl) items.push({ label: "Copy OData URL", onClick: () => copyText(obj.odataUrl()) });
  if (st && obj.kind !== "catalog") items.push({ label: "Open in D365 Suite app", onClick: () => openInApp({ kind: obj.kind, name: obj.name }, env) });
  openMenu(anchor, items);
}

let seq = 0;
async function render(refresh = false) {
  const mine = ++seq;
  S.destroy?.(); S.destroy = null; S.escape = null; S.ctrl?.abort(); S.ctrl = new AbortController();
  const hash = parseViewerHash(location.hash), obj = hashObject(hash);
  for (const r of Object.values(R)) { clear(r); r.classList.remove("hidden"); }
  R.tabs.classList.add("hidden"); R.tool.classList.add("hidden"); R.sub.classList.add("hidden"); R.sub.classList.remove("via"); R.foot.classList.add("hidden");
  if (!S.envs.length) return clear(R.content, h("div", { class: "state" }, h("p", {}, "No environments yet."), h("a", { class: "btn primary", href: ext.runtime.getURL("src/options/options.html") }, "Add one in Options")));
  let env = S.envs.find((e) => e.id === hash.env);
  if (hash.env && !env) {
    drawBar(null, obj);
    return clear(R.content, h("div", { class: "state", role: "alert", id: "env-removed" }, h("p", {}, "This environment was removed. Pick one above.")));
  }
  if (!env) { // no env in the link: the panel's selection (same fallback as the panel)
    const { selectedEnv } = await getUi();
    if (mine !== seq) return;
    env = S.envs.find((e) => e.id === selectedEnv) ?? S.envs.find((e) => e.kind !== "prod") ?? S.envs[0];
    history.replaceState(null, "", hashOf({ env: env.id, ...obj, cmp: hash.cmp, from: hash.from, pick: hash.pick, find: hash.find, rest: restOf() }));
  }
  const key = `${obj.kind}:${obj.name.toLowerCase()}`;
  if (!S.views.has(key)) S.views.set(key, { filters: [], hidden: [], sort: null, opts: {}, tab: "rows" });
  S.view = S.views.get(key);
  if (hash.cols) S.view.cols = hash.cols.split(","); // every time the address names them, also for an object seen before
  S.view.company = (hash.cmp || "").toUpperCase() || null; // the hash holds the company, so reload keeps it
  const ctx = makeCtx(env, obj, hash);
  ctx.refresh = refresh;
  const mount = { catalog: mountCatalog, entity: mountEntity, table: mountTable }[obj.kind];
  const info = { obj };
  ctx.setObject = (extra) => { Object.assign(obj, extra); drawBar(env, obj); }; // views add the public name / odata url once known
  drawBar(env, obj);
  if (ctx.from) drawVia(ctx, ctx.from);
  try { await mount(ctx, info); } catch (e) { if (mine === seq) ctx.fail(e, { retry: () => render() }); }
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); const o = hashObject(parseViewerHash(location.hash)); if (o.kind === "catalog") document.getElementById("catalog-search")?.focus(); else nav({ kind: null, name: "" }); }
  else if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); history.back(); }
  else if (e.key === "Escape") S.escape?.(e);
});
window.addEventListener("hashchange", () => render());
async function boot() {
  const load = async (doc) => { S.envs = [...doc.environments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); };
  await load(await loadDoc());
  onDocChange(async (doc) => { const before = JSON.stringify(S.envs.map((e) => [e.id, e.short, e.kind, e.origin, e.defaultCompany])); await load(doc); if (before !== JSON.stringify(S.envs.map((e) => [e.id, e.short, e.kind, e.origin, e.defaultCompany]))) render(); });
  render();
}
boot();
