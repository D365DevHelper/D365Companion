// "Diagnose this page" disclosure (plan 3.6), last block of "This page". mountDiag(el, S) -> { update }.
// Run: inject the MAIN-world capture into the active env tab, record N seconds, finish (GET probes), ask the page for the DOM probe,
// show the report in a read-only box; Copy / Save write exactly that text. Nothing leaves the browser except by the user's click.
import { ext } from "../shared/api.js";
import { MSG } from "../shared/model.js";
import { tablesFor } from "../shared/catalog.js";
import { buildReport, scrub, reportName, DEFAULT_SECONDS, CAPTURE_FILE } from "../shared/diag.js";
import { h, clear, copyText } from "../ui/dom.js";

const seconds = () => { const n = Number(new URLSearchParams(location.search).get("diag")); return n >= 2 && n <= 120 ? n : DEFAULT_SECONDS; }; // ?diag=N is for tests

export function mountDiag(el, S) {
  const st = { phase: "idle", text: "", name: "", left: 0, count: 0, msg: "", tabId: null, copied: false };
  const status = h("p", { class: "small muted diag-line", role: "status", "aria-live": "polite" });
  const run = h("button", { class: "btn", id: "diag-run", onclick: () => go() }, "Run");
  const body = h("div", { class: "diag-body" });
  const root = h("details", { class: "diag", id: "diag" }, h("summary", {}, "Diagnose this page (for developers)"), body);
  el.append(root);

  const inject = (tabId, extra) => ext.scripting.executeScript({ target: { tabId }, world: "MAIN", ...extra });
  const first = async (p) => (await p)?.[0]?.result;

  async function go() {
    const tab = S.tab, secs = seconds();
    if (!tab?.env || st.phase === "running") return;
    Object.assign(st, { phase: "running", text: "", left: secs, count: 0, msg: "", tabId: tab.id }); draw();
    try {
      await inject(tab.id, { files: [CAPTURE_FILE] });
      await inject(tab.id, { func: (ms) => globalThis.__d365cDiag.start(ms), args: [secs * 1000] });
      for (let i = 0; i < secs; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        if (st.tabId !== S.tab.id) throw new Error("The tab changed while recording.");
        st.left = secs - i - 1;
        st.count = (await first(inject(tab.id, { func: () => globalThis.__d365cDiag?.count?.() ?? 0 }))) ?? st.count;
        draw();
      }
      const cap = await first(inject(tab.id, { func: () => globalThis.__d365cDiag.finish() }));
      if (!cap) throw new Error("The capture script gave no result.");
      const dom = await ext.tabs.sendMessage(tab.id, { type: MSG.DIAG_DOM }).catch(() => null);
      const t = dom?.params?.tableName, fields = t ? (await tablesFor(t).catch(() => [])).find((x) => x.name.toLowerCase() === t.toLowerCase())?.fields : null;
      const date = new Date().toISOString().slice(0, 10), u = new URL(tab.url);
      const report = buildReport({ ext: ext.runtime.getManifest().version, ua: navigator.userAgent, env: tab.env, date, dom, cap, tableFields: typeof fields === "number" ? fields : null, seconds: secs });
      st.text = scrub(JSON.stringify(report, null, 2), [u.host, u.hostname, u.origin]);
      st.name = reportName(tab.env.name, date);
      st.phase = "done"; st.count = cap.requests.length;
    } catch (e) {
      Object.assign(st, { phase: "failed", msg: /Cannot access|permission|host/i.test(String(e?.message)) ? "The page could not be read. Reload the tab and try again." : String(e?.message || e) });
    }
    draw();
  }

  async function copy() {
    if (await copyText(st.text)) { st.copied = true; draw(); setTimeout(() => { st.copied = false; draw(); }, 1500); }
  }
  function save() {
    const url = URL.createObjectURL(new Blob([st.text], { type: "application/json" }));
    const a = h("a", { href: url, download: st.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function draw() {
    const on = !!S.tab?.env;
    if (!on) return clear(body, h("p", { class: "small muted diag-line" }, "Open a page of an environment you added to run this."));
    const secs = seconds(), p = st.phase;
    status.textContent = p === "running" ? `Recording, ${st.left} s left, ${st.count} requests. Scroll the grid or change a filter once.`
      : p === "done" ? `Done. ${st.count} requests captured.` : p === "failed" ? st.msg : "";
    run.disabled = p === "running";
    const rep = p === "done" ? [
      h("p", { class: "small diag-line" }, "The report holds structure only, no row values. Read it here before you share it."),
      h("textarea", { class: "mono diag-report", id: "diag-report", readOnly: true, rows: 12, "aria-label": "Diagnosis report", value: st.text }),
      h("div", { class: "row diag-actions" }, h("button", { class: "btn", id: "diag-copy", onclick: copy }, st.copied ? "Copied" : "Copy report"),
        h("button", { class: "btn", id: "diag-save", onclick: save }, "Save report"))] : null;
    clear(body, p === "idle" ? h("p", { class: "small muted diag-line" }, `Records the shape of this page's requests for ${secs} s (no values), lists its controls and checks what the session cookie can reach. Everything is GET.`) : null,
      h("div", { class: "row diag-actions" }, run, status), rep);
  }

  /** Called by page.js on every render; a different tab starts over. */
  function update() {
    if (st.phase !== "running" && st.tabId !== S.tab?.id) Object.assign(st, { phase: "idle", text: "", tabId: S.tab?.id ?? null });
    draw();
  }
  update();
  return { update, root };
}
