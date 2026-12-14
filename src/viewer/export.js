// CSV export (plan section 8): pages of up to 1,000 rows appended to Blob parts, rows are not kept; stops at 100,000 rows or 200 MB of text;
// cancelable. File name `<env short>-<collection>-<yyyymmdd-hhmm>.csv` (the env name is in it, so a PROD export is recognisable).
import { fetchPage } from "../shared/odata.js";
import { csvHeader, csvChunk, csvBlob, csvFileName } from "../shared/csv.js";
import { h } from "../ui/dom.js";

export const EXPORT_LIMITS = { rows: 100000, bytes: 200 * 1024 * 1024, page: 1000 };

/**
 * runExport({ env, query(top, skip) -> path, columns: [{name,label}], signal, onProgress({rows, bytes}), limits, pageFn })
 * -> { blob, rows, bytes, stopped: "done" | "rows" | "bytes" | "cancel" }. Cancel returns what was written so far (the caller discards it).
 */
export async function runExport({ env, query, columns, signal, onProgress, limits = EXPORT_LIMITS, pageFn = fetchPage }) {
  const parts = [csvHeader(columns)];
  let rows = 0, bytes = parts[0].length, stopped = "done";
  try {
    for (;;) {
      const top = Math.min(limits.page, limits.rows - rows);
      const page = await pageFn(env, query(top, rows), { signal });
      const chunk = csvChunk(page.rows, columns);
      parts.push(chunk); rows += page.rows.length; bytes += chunk.length;
      onProgress?.({ rows, bytes });
      if (!page.more || !page.rows.length) break;
      if (rows >= limits.rows) { stopped = "rows"; break; }
      if (bytes >= limits.bytes) { stopped = "bytes"; break; }
    }
  } catch (e) {
    if (e?.name !== "AbortError") throw e;
    stopped = "cancel";
  }
  return { blob: stopped === "cancel" ? null : csvBlob(parts), rows, bytes, stopped };
}

/** Save a Blob through a temporary link (no downloads permission). */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** UI: runs the export, shows progress and Cancel in `host` (the foot bar), then the result line. Returns when finished. */
export async function startExport({ env, collection, query, columns, totalColumns = columns.length, host, parentSignal, onFail, limitRows = EXPORT_LIMITS.rows }) {
  const ctl = new AbortController();
  parentSignal?.addEventListener("abort", () => ctl.abort(), { once: true });
  const count = h("span", { role: "status" }, "Exporting 0 rows");
  host.replaceChildren(h("div", { class: "foot-msg" }, count, h("button", { class: "btn", id: "export-cancel", onclick: () => ctl.abort() }, "Cancel")));
  let r;
  try {
    r = await runExport({ env, query, columns, signal: ctl.signal, limits: { ...EXPORT_LIMITS, rows: limitRows }, onProgress: ({ rows }) => { count.textContent = `Exporting ${rows.toLocaleString()} rows`; } });
  } catch (e) { return onFail(e); }
  if (parentSignal?.aborted) return;
  if (r.stopped === "cancel") return host.replaceChildren(h("div", { class: "foot-msg", role: "status", id: "export-result" }, `Export cancelled after ${r.rows.toLocaleString()} rows. Nothing was saved.`));
  const name = csvFileName(env.short, collection);
  saveBlob(r.blob, name);
  const why = { rows: ` Stopped at ${limitRows.toLocaleString()} rows${limitRows < EXPORT_LIMITS.rows ? ", as you asked" : ", the limit"}.`, bytes: " Stopped at the 200 million character limit.", done: "" }[r.stopped];
  const part = columns.length < totalColumns ? `, ${columns.length} of ${totalColumns} columns` : "";
  host.replaceChildren(h("div", { class: "foot-msg", role: "status", id: "export-result" }, `Saved ${r.rows.toLocaleString()} rows${part} to ${name}.${why}`));
}
