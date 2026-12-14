// Filter chips and the "+ Filter" popover (plan 3.3). Clauses are { field, op, value, type } as shared/odata.js expects; every clause is
// validated through clauseText() before it is accepted, so a bad value is explained in place and nothing is sent.
import { h, clear } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { OPS, ENUM_OPS, clauseText } from "../shared/odata.js";

export const OP_LABEL = { eq: "=", ne: "!=", gt: ">", ge: ">=", lt: "<", le: "<=", contains: "contains" };

/** The type name odata.js wants: the enum type for enums, else the Edm type. */
export const clauseType = (f) => f.enumType || f.type || "Edm.String";

/** Operators that make sense for a field. */
export function opsFor(f) {
  if (f.enumType) return ENUM_OPS;
  if (f.type === "Edm.Boolean") return ENUM_OPS;
  if (!f.type || f.type === "Edm.String") return OPS;
  return OPS.filter((o) => o !== "contains" && !(o === "ne" && f.type === "Edm.DateTimeOffset")); // values there are whole days
}

export const isText = (f) => !f.type || f.type === "Edm.String";

/** The filter that finds `value` by the entity's key: the first text key, else the first other key the value is valid for (never the company). */
export function keyClause(fields, value) {
  const keys = fields.filter((f) => f.key && !f.enumType && !/^dataareaid$/i.test(f.name));
  for (const f of [...keys.filter(isText), ...keys.filter((x) => !isText(x))]) {
    const clause = { field: f.name, op: "eq", value: String(value).trim(), type: clauseType(f) };
    try { clauseText(clause); return clause; } catch { /* not a value of this key */ }
  }
  return null;
}

/** The chip reads as picked: a day of a date-time field stays a day (its UTC range is built in odata.js). */
export const chipText = (c) => `${c.field} ${OP_LABEL[c.op] || c.op} ${c.value}${c.type === "Edm.DateTimeOffset" ? " (UTC)" : ""}`;

/** extra: [{ text, onRemove }] for other things that narrow or widen the rows (All companies, raw $filter), shown after the filters. */
export function renderChips(host, filters, onRemove, extra = []) {
  const all = [...filters.map((c, i) => ({ text: chipText(c), onRemove: () => onRemove(i) })), ...extra];
  clear(host, all.map((c) => h("span", { class: "fchip", title: c.text },
    h("span", { class: "ellipsis" }, c.text),
    h("button", { class: "btn icon ghost", "aria-label": `Remove filter ${c.text}`, onclick: c.onRemove }, icon("x", 12)))));
}

const isDate = (f) => f?.type === "Edm.Date" || f?.type === "Edm.DateTimeOffset";

let closeCurrent = null;
/** Popover to add one filter. fields: [{name,type,enumType,members?}], preset: field name or null, onApply(clause), seen(name) -> values in the loaded rows. */
export function openFilter(anchor, fields, preset, onApply, seen = () => []) {
  closeCurrent?.();
  const pick = h("input", { type: "text", "aria-label": "Field", placeholder: "Field (type to search)", list: "fpop-fields", autocomplete: "off" });
  pick.value = preset || "";
  const names = h("datalist", { id: "fpop-fields" }, fields.map((f) => h("option", { value: f.name })));
  const op = h("select", { "aria-label": "Operator" });
  const value = h("input", { type: "text", "aria-label": "Value", placeholder: "Value", autocomplete: "off" });
  const members = h("datalist", { id: "fpop-values" });
  const hint = h("div", { class: "small muted" });
  const err = h("div", { class: "small problem-text", role: "alert" });
  const field = () => fields.find((f) => f.name.toLowerCase() === pick.value.trim().toLowerCase());
  let shownFor;
  const syncOps = () => {
    const f = field();
    if (f?.name === shownFor && op.options.length) return;
    shownFor = f?.name;
    clear(op, opsFor(f || {}).map((o) => h("option", { value: o }, OP_LABEL[o] || o)));
    if (f?.type === "Edm.DateTimeOffset") op.value = "ge"; // "from this day on" is the common question
    value.value = "";
    value.type = isDate(f) ? "date" : "text";
    value.placeholder = !f ? "Value" : f.enumType ? "Member name" : !f.type || f.type === "Edm.String" ? "Text; * is a wildcard" : f.type.replace("Edm.", "");
    clear(members, f?.enumType ? (f.members?.length ? f.members : seen(f.name)).map((m) => h("option", { value: m })) : []);
    if (f?.enumType) value.setAttribute("list", "fpop-values"); else value.removeAttribute("list");
    hint.textContent = f?.type === "Edm.DateTimeOffset" ? "Whole days, in UTC." : "";
  };
  const apply = () => {
    const f = field();
    if (!f) { err.textContent = "Pick a field from the list."; return; }
    const clause = { field: f.name, op: op.value, value: value.value.trim(), type: clauseType(f) };
    if (clause.value === "") { err.textContent = "Enter a value."; return; }
    try { clauseText(clause); } catch (e) { err.textContent = e.message; return; }
    close(); onApply(clause);
  };
  const pop = h("div", { class: "cg-pop fpop", role: "dialog", "aria-label": "Add filter" },
    h("div", { class: "fpop-row" }, pick, op), h("div", { class: "fpop-row" }, value), hint, names, members,
    err, h("div", { class: "fpop-row end" }, h("button", { class: "btn ghost", onclick: () => close() }, "Cancel"), h("button", { class: "btn primary", id: "filter-apply", onclick: apply }, "Apply")));
  const out = (e) => { if (!pop.contains(e.target)) close(); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); anchor.focus?.(); } else if (e.key === "Enter" && pop.contains(e.target) && e.target.tagName !== "BUTTON") apply(); };
  function close() { pop.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key, true); closeCurrent = null; }
  closeCurrent = close;
  pick.addEventListener("input", () => { syncOps(); err.textContent = ""; });
  syncOps();
  document.body.append(pop);
  const a = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(4, Math.min(a.left, innerWidth - pop.offsetWidth - 4))}px`;
  pop.style.top = `${a.bottom + 4}px`;
  setTimeout(() => document.addEventListener("pointerdown", out, true));
  document.addEventListener("keydown", key, true);
  (preset ? value : pick).focus();
}
