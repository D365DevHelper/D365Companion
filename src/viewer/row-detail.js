// Row detail (right slot, every field of one row: name, value, type; click copies the value) and the Fields tab (a grid of metadata).
import { h, clear, copyText } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { createGrid } from "../ui/grid.js";
import { cellText } from "../shared/csv.js";

export const typeLabel = (f) => (f.enumType ? `enum ${f.enumType}` : String(f.type || "").replace(/^Edm\./, "") || "");

/** host: element; { row, fields, onClose, query, onQuery }. query/onQuery carry the field filter from row to row. Shows every field of the metadata, then any extra keys the row carries. */
export function renderDetail(host, { row, fields, onClose, query = "", onQuery }) {
  const known = new Set(fields.map((f) => f.name));
  const entries = [...fields.map((f) => ({ name: f.name, type: typeLabel(f), key: f.key })), ...Object.keys(row).filter((k) => !known.has(k) && !k.startsWith("@")).map((k) => ({ name: k, type: "" }))];
  const filter = h("input", { type: "search", placeholder: "Filter fields", "aria-label": "Filter fields" });
  filter.value = query;
  const list = h("div", { class: "rd-list" });
  const status = h("span", { class: "muted small", role: "status" });
  const draw = () => {
    const q = filter.value.trim().toLowerCase();
    const shown = entries.filter((e) => !q || e.name.toLowerCase().includes(q));
    status.textContent = `${shown.length} of ${entries.length} fields`;
    clear(list, shown.map((e) => {
      const v = row[e.name], text = cellText(v), has = v !== null && v !== undefined && text !== "";
      return h("button", { class: "rd-item", title: "Copy value", onclick: async () => { status.textContent = (await copyText(text)) ? `Copied ${e.name}` : "Copy was blocked"; } },
        h("span", { class: "rd-name mono" + (e.key ? " key" : "") }, e.name), h("span", { class: "rd-type muted small" }, e.type),
        h("span", { class: "rd-value" + (has ? "" : " muted") }, has ? text : "(empty)"));
    }));
  };
  filter.addEventListener("input", () => { onQuery?.(filter.value); draw(); });
  clear(host,
    h("div", { class: "rd-head s-head" }, h("strong", {}, "Row detail"), h("span", { class: "grow" }), status, h("button", { class: "btn icon ghost", "aria-label": "Close row detail", onclick: onClose }, icon("x"))),
    h("div", { class: "rd-filter" }, filter), list);
  draw();
}

/** Fields tab: Name | Type | Key | Mandatory, with a filter box. (A Table.field column needs entity-map data: not in the catalog contract.) */
export function renderFields(host, fields) {
  const filter = h("input", { type: "search", placeholder: "Filter fields", "aria-label": "Filter fields" });
  const count = h("span", { class: "muted small", role: "status" });
  const holder = h("div", { class: "fields-grid" });
  clear(host, h("div", { class: "row s-bar fields-bar" }, filter, count), holder);
  let shown = fields;
  const grid = createGrid(holder, {
    label: "Fields", columns: [{ name: "Name", width: 260 }, { name: "Type", width: 200 }, { name: "Key", width: 72 }, { name: "Mandatory", width: 96 }], pinned: ["Name"], rowCount: fields.length,
    cell: (r, c) => { const f = shown[r]; return c === "Name" ? f.name : c === "Type" ? typeLabel(f) : c === "Key" ? (f.key ? "Key" : "") : f.mandatory ? "Yes" : ""; },
  });
  const draw = () => {
    const q = filter.value.trim().toLowerCase();
    shown = fields.filter((f) => !q || f.name.toLowerCase().includes(q));
    count.textContent = `${shown.length} of ${fields.length} fields`;
    grid.setRows(shown.length);
  };
  filter.addEventListener("input", draw);
  draw();
  return grid;
}
