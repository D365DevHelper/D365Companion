// Export / import of the settings document (plan 4.1, 3.4). Pure helpers first (unit-tested), then the UI block.
import { h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { migrate, validate, mergeImport, hasLinks, forExport } from "../shared/model.js";
import { walk } from "../shared/routes.js";

const countRoutes = (root) => { let n = 0; walk(root, (x) => { if (x.type === "route") n++; }); return n; };
export const pl = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Nothing to lose: no environments and no links. */
export const isEmptyDoc = (d) => !d.environments.length && !countRoutes(d.routes);

/** Export file name; prod environments put their short name in it (plan decision 18). */
export function exportFileName(doc) {
  const prod = (doc.environments || []).filter((e) => e.kind === "prod").map((e) => String(e.short || e.name).replace(/[^\w-]+/g, "")).filter(Boolean);
  return `companion-settings${prod.length ? "-" + prod.join("-") : ""}.json`;
}

/** Parse a settings file. -> { ok, doc, summary: {envs, routes, newOrigins:[...]}, error } ; nothing is stored. */
export function parseImport(text, current) {
  let raw;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "This is not a JSON file." }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("companion" in raw)) return { ok: false, error: "This is not a Companion settings file." };
  let doc;
  try { doc = migrate(raw); } catch (e) { return { ok: false, error: e.message }; }
  const v = validate(doc);
  if (!v.ok) return { ok: false, error: `Invalid settings at ${v.errors[0].path}: ${v.errors[0].message}` };
  if (isEmptyDoc(doc)) return { ok: false, error: "This file has no environments and no links." };
  const known = new Set((current?.environments || []).map((e) => e.origin.toLowerCase()));
  const newOrigins = doc.environments.map((e) => e.origin).filter((o) => !known.has(o.toLowerCase()));
  return { ok: true, doc, summary: { envs: doc.environments.length, routes: countRoutes(doc.routes), newOrigins } };
}

/** Origins that no longer have an environment after an import: their host permission should go. */
export const droppedOrigins = (before, after) => {
  const keep = new Set(after.environments.map((e) => e.origin.toLowerCase()));
  return before.environments.map((e) => e.origin).filter((o) => !keep.has(o.toLowerCase()));
};

export { mergeImport };

/** The mode to apply to the document as stored at click time: "first" and "root" never overwrite what appeared since. */
export function importMode(mode, stored) {
  if (mode === "replace") return mode;
  if (mode === "first" && isEmptyDoc(stored)) return "replace";
  return hasLinks(stored) ? "folder" : "root";
}

/** download(fileName, text) is injectable for tests. */
export function download(fileName, text) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: fileName });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/**
 * Links under the list + the import panel. api = { getDoc(), apply(doc, mode), request(origins) }.
 * `slots` receives the { bookmarks } span for bookmarks.js to fill.
 */
export function renderTransfer(host, api) {
  const panel = h("div", { class: "import-panel hidden", id: "import-panel" });
  const msg = h("p", { class: "small muted transfer-msg", id: "transfer-msg", role: "status" });
  const file = h("input", { type: "file", accept: ".json,application/json", class: "hidden", id: "import-file", "aria-label": "Settings file" });
  const say = (t, bad) => { msg.textContent = t || ""; msg.classList.toggle("bad", !!bad); };
  const slots = { bookmarks: h("span", { id: "slot-bookmarks" }) };

  file.addEventListener("change", async () => {
    const f = file.files[0]; file.value = "";
    if (!f) return;
    const cur = await api.getDoc();
    const r = parseImport(await f.text(), cur);
    if (!r.ok) { panel.classList.add("hidden"); return say(r.error, true); }
    say("");
    const name = h("input", { value: "Imported", "aria-label": "Folder name", id: "import-folder" });
    const run = (mode) => {
      // permission request must start inside the click, before any await
      const asking = r.summary.newOrigins.length ? api.request(r.summary.newOrigins) : null;
      return api.apply(r.doc, mode, name.value.trim() || "Imported", asking)
        .then((res) => { panel.classList.add("hidden"); say(res); }, (e) => say(e.message, true));
    };
    const btn = (id, cls, text, onclick) => h("button", { class: `btn ${cls}`, id, onclick }, text);
    const cancel = () => btn("import-cancel", "ghost", "Cancel", () => panel.classList.add("hidden"));
    const head = h("p", {}, `${f.name}: ${pl(r.summary.envs, "environment")}, ${pl(r.summary.routes, "link")}.`);
    // No links yet: nothing to keep apart, so the file's links go in under their own headings.
    const folder = hasLinks(cur);
    const add = !folder && (r.summary.routes ? "Add links" : "Add environments");
    const choose = () => clear(panel, head,
      h("p", { class: "small muted" }, `Replace everything swaps your environments and links for the file. ${folder ? "Add as a folder keeps yours and puts the file's new links in a folder" : `${add} keeps your environments and adds what the file has`}; environments are matched by address.`),
      h("div", { class: "row transfer-actions" }, btn("import-replace", "", "Replace everything", confirmReplace),
        folder ? [h("label", { class: "row" }, h("span", { class: "small muted" }, "Folder"), name),
          btn("import-folder-btn", "primary", "Add as a folder", () => run("folder"))] : btn("import-add", "primary", add, () => run("root")),
        cancel()));
    const confirmReplace = async () => {
      const d = await api.getDoc();
      clear(panel, head,
        h("p", { id: "import-confirm" }, `Replace your ${pl(d.environments.length, "environment")} and ${pl(countRoutes(d.routes), "link")}?`),
        h("div", { class: "row transfer-actions" }, btn("import-keep", "", "Keep mine", choose), btn("import-replace-yes", "primary", "Replace", () => run("replace"))));
    };
    if (isEmptyDoc(cur)) clear(panel, head, h("div", { class: "row transfer-actions" }, btn("import-first", "primary", "Import", () => run("first")), cancel()));
    else choose();
    panel.classList.remove("hidden");
  });

  const link = (id, ic, text, fn) => h("button", { class: "btn ghost", id, onclick: fn }, icon(ic), text);
  clear(host,
    h("div", { class: "row links" },
      link("import-btn", "upload", "Import settings file", () => file.click()),
      link("export-btn", "download", "Export", async () => { const d = await api.getDoc(); download(exportFileName(d), JSON.stringify(forExport(d), null, 2)); say(""); }),
      slots.bookmarks, file),
    msg, panel);
  return slots;
}
