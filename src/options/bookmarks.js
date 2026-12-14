// Bookmark import (plan 4.3). Pure part first (unit-tested): folderChoices, planImport, applyPlan; then the UI for #slot-bookmarks.
// `bookmarks` is an optional permission: requested on the Import click, removed as soon as the tree is read. Nothing is stored
// until the preview is confirmed.
import { ext } from "../shared/api.js";
import { updateDoc, loadDoc } from "../shared/store.js";
import { guessEnv } from "../shared/model.js";
import { parseFnoUrl, looksLikeFno, isSafeUrl, envOf } from "../shared/url.js";
import { newFolder, newRoute, uid } from "../shared/routes.js";
import { h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { makeEnv, KIND_LABEL } from "./env-list.js";

const title = (n) => String(n.title ?? n.name ?? "").trim();
const isLeaf = (n) => typeof n.url === "string";
const lc = (s) => String(s ?? "").toLowerCase();

/** Chrome's `Bookmarks` profile file ({ roots: { bookmark_bar: {...} } }) -> the tree shape of `bookmarks.getTree()[0]`. */
const pl = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const fromChromeFile = (json) => ({ title: "", children: Object.values(json?.roots ?? {}).filter((r) => r && Array.isArray(r.children)) });

/** Folders that hold at least one bookmark: [{ node, label: "Bookmarks bar > DEV", count }]. */
export function folderChoices(root) {
  const out = [];
  const count = (n) => (isLeaf(n) ? 1 : (n.children || []).reduce((s, c) => s + count(c), 0));
  const visit = (n, path) => {
    for (const c of n.children || []) {
      if (isLeaf(c) || !Array.isArray(c.children)) continue;
      const p = [...path, title(c)], k = count(c);
      if (k) out.push({ node: c, label: p.join(" > "), count: k });
      visit(c, p);
    }
  };
  visit(root, []);
  return out;
}

function leaves(folder, path = [], out = []) {
  for (const c of folder.children || []) {
    if (isLeaf(c)) out.push({ title: title(c), url: c.url, path });
    else if (Array.isArray(c.children)) leaves(c, [...path, title(c)], out);
  }
  return out;
}

function targetOf(p) {
  if (p.mi === "SysTableBrowser" && p.tableName) return { kind: "table", name: p.tableName };
  if (p.mi === "SysClassRunner" && p.cls) return { kind: "class", name: p.cls };
  if (p.mi) return p.miType ? { kind: "mi", name: p.mi, miType: p.miType } : { kind: "mi", name: p.mi };
  return { kind: "form", name: p.form };
}

/**
 * Chosen folder + current environments -> { folderName, envs, rows, skipped }.
 * envs: [{ origin, id (existing) | null, guess: {name, short, kind}, defaultCompany }]
 * rows: [{ name, path, target, q, params, company, foundIn: [origin], other }]  one per distinct page (same mi|form|table|class + q
 * + folder path, on any host, folds into one row); a folder level named like an environment is dropped from the path.
 */
export function planImport(folder, environments = []) {
  const envs = new Map(), parsed = [];
  let skipped = 0;
  const envFor = (origin) => {
    const key = lc(origin);
    if (!envs.has(key)) {
      const ex = envOf(origin + "/", environments);
      envs.set(key, { origin: ex?.origin ?? origin, id: ex?.id ?? null, guess: ex ? { name: ex.name, short: ex.short, kind: ex.kind } : guessEnv(origin), companies: new Map(), defaultCompany: ex?.defaultCompany ?? null });
    }
    return envs.get(key);
  };
  for (const b of leaves(folder)) {
    if (!/^https?:\/\//i.test(b.url)) { skipped++; continue; }
    const fno = looksLikeFno(b.url) ? parseFnoUrl(b.url) : null;
    if (fno && (fno.mi || fno.form)) {
      const env = isSafeUrl(b.url) && envFor(fno.origin);
      if (!env?.guess) { skipped++; continue; }
      if (fno.company) env.companies.set(fno.company, (env.companies.get(fno.company) || 0) + 1);
      parsed.push({ b, fno, env });
    } else if (/^https:\/\//i.test(b.url)) {
      let u = null; try { u = new URL(b.url); } catch { /* skipped below */ }
      if (!u) { skipped++; continue; }
      const env = looksLikeFno(b.url) ? envFor(u.origin) : null;
      parsed.push({ b, other: env ? { kind: "url", path: u.pathname + u.search } : { kind: "url", path: u.href }, env });
    } else skipped++;
  }
  for (const e of envs.values()) {
    const top = [...e.companies].sort((a, c) => c[1] - a[1])[0];
    e.majority = top?.[0] ?? null;
    e.defaultCompany ??= e.majority;
  }
  const envWords = new Set([...environments, ...[...envs.values()].map((e) => e.guess)].flatMap((e) => [lc(e.name), lc(e.short), e.kind !== "other" && lc(KIND_LABEL[e.kind])]));
  const rows = new Map();
  for (const { b, fno, other, env } of parsed) {
    const path = b.path.filter((n) => !envWords.has(lc(n)));
    const target = fno ? targetOf(fno) : other;
    const params = fno ? Object.fromEntries(fno.extra) : {};
    const q = fno?.q ?? null;
    const key = JSON.stringify([path, target, q, Object.entries(params).sort()]);
    if (!rows.has(key)) {
      rows.set(key, { name: b.title || target.name || target.path, path, target, q, params, company: null, foundIn: [] });
    }
    const row = rows.get(key);
    if (env && !row.foundIn.includes(env.origin)) row.foundIn.push(env.origin);
    if (fno?.company && fno.company !== env.defaultCompany) row.company ??= fno.company;
  }
  return {
    folderName: title(folder) || "Imported bookmarks",
    envs: [...envs.values()].filter((e) => e.guess).map(({ origin, id, guess, defaultCompany }) => ({ origin, id, guess, defaultCompany })),
    rows: [...rows.values()], skipped,
  };
}

/** Mutates `doc`: adds the new environments and one folder (with sub-folders by path) holding the routes. */
export function applyPlan(doc, plan) {
  let addedEnvs = 0;
  for (const e of plan.envs) {
    if (e.id) continue;
    const env = makeEnv(e.guess, uid("e"), doc.environments.length + 1);
    env.defaultCompany = e.defaultCompany;
    doc.environments.push(env); addedEnvs++;
  }
  const root = newFolder(plan.folderName), made = new Map([["[]", root]]);
  const folderFor = (path) => {
    const key = JSON.stringify(path);
    if (!made.has(key)) { const f = newFolder(path.at(-1)); folderFor(path.slice(0, -1)).children.push(f); made.set(key, f); }
    return made.get(key);
  };
  for (const r of plan.rows) folderFor(r.path).children.push(newRoute(r.name, r.target, { company: r.company, q: r.q, params: r.params }));
  doc.routes.children.push(root);
  return { addedEnvs, addedRoutes: plan.rows.length };
}

// ---- UI -------------------------------------------------------------------------------------------------------------
const MAX_SHOWN = 200;
const becomes = (t) => ({ mi: "Page", form: "Page", table: "Table", class: "Class", url: "Link" }[t.kind] + " " + (t.name ?? t.path));

/** Fills the #slot-bookmarks span with the button; the preview panel goes under the links row. */
export function mountBookmarks(slot) {
  const host = slot.closest("#transfer") ?? slot.parentElement;
  const panel = h("div", { class: "import-panel hidden", id: "bm-panel" });
  const msg = h("p", { class: "small muted transfer-msg", id: "bm-msg", role: "status" });
  host.append(msg, panel);
  const say = (t, bad) => { msg.textContent = t || ""; msg.classList.toggle("bad", !!bad); };

  async function preview(choices) {
    const pick = h("select", { id: "bm-folder", "aria-label": "Bookmark folder" }, choices.map((c, i) => h("option", { value: i }, `${c.label} (${c.count})`)));
    const body = h("div", { id: "bm-body" });
    const draw = async () => {
      const doc = await loadDoc();
      const plan = planImport(choices[pick.value].node, doc.environments);
      const added = plan.envs.filter((e) => !e.id);
      const n = plan.rows.length;
      const go = () => {
        const asking = added.length ? ext.permissions.request({ origins: added.map((e) => e.origin + "/*") }).catch(() => false) : null; // inside the click
        return (async () => {
          await asking;
          const r = await updateDoc((d) => { applyPlan(d, plan); });
          panel.classList.add("hidden");
          say(`Imported ${pl(n, "page")} and ${pl(added.length, "new environment")} into the folder "${plan.folderName}".`);
          return r;
        })().catch((e) => say(e.message, true));
      };
      clear(body,
        added.length ? h("p", { class: "small", id: "bm-envs" }, `${pl(added.length, "new environment")}: ${added.map((e) => (e.guess.name === e.guess.short ? e.guess.name : `${e.guess.name} (${e.guess.short})`)).join(", ")}. The browser asks to allow each site.`) : null,
        n ? h("table", { class: "bm-table", id: "bm-table" },
          h("thead", {}, h("tr", {}, ["Page", "Found in", "Becomes"].map((t) => h("th", {}, t)))),
          h("tbody", {}, plan.rows.slice(0, MAX_SHOWN).map((r) => h("tr", {}, h("td", {}, [...r.path, r.name].join(" / ")),
            h("td", {}, r.foundIn.length ? r.foundIn.map((o) => (plan.envs.find((e) => e.origin === o)?.guess.short ?? o)).join(", ") : "Any"),
            h("td", { class: "muted" }, becomes(r.target))))))
          : h("p", { class: "muted" }, "No pages in this folder."),
        n > MAX_SHOWN ? h("p", { class: "small muted" }, `and ${n - MAX_SHOWN} more`) : null,
        plan.skipped ? h("p", { class: "small muted" }, `${pl(plan.skipped, "bookmark")} skipped (not https).`) : null,
        h("div", { class: "row transfer-actions" },
          h("button", { class: "btn primary", id: "bm-import", disabled: !n, onclick: go }, `Import ${pl(n, "page")}`),
          h("button", { class: "btn ghost", onclick: () => panel.classList.add("hidden") }, "Cancel")));
    };
    pick.addEventListener("change", draw);
    clear(panel, h("label", { class: "row" }, h("span", { class: "small muted" }, "Folder"), pick), body);
    await draw();
    panel.classList.remove("hidden");
  }

  slot.append(h("button", { class: "btn ghost", id: "bm-btn", onclick: async () => {
    const asking = ext.permissions.request({ permissions: ["bookmarks"] }).catch(() => false); // inside the click
    say("");
    if (!(await asking)) return say("Bookmarks access was not allowed.", true);
    try {
      const [root] = await ext.bookmarks.getTree();
      const choices = folderChoices(root);
      if (!choices.length) return say("There are no bookmarks to import.");
      await preview(choices);
    } catch { say("Could not read the bookmarks.", true); }
    finally { ext.permissions.remove({ permissions: ["bookmarks"] }).catch(() => {}); }
  } }, icon("folder"), "Import bookmarks"));
}
