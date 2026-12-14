// CSV and TSV output (plan section 6). RFC 4180, UTF-8 with BOM, CRLF. A string cell starting with = + - @ gets a leading '
// (spreadsheet formula injection). Streaming friendly: write csvHeader() once, then csvChunk() per page into Blob parts.
export const BOM = "﻿";
const EOL = "\r\n";

const colName = (c) => (typeof c === "string" ? c : c.name);
const colLabel = (c) => (typeof c === "string" ? c : c.label ?? c.name);

/** Cell value -> text. null/undefined -> "", objects -> JSON. */
export function cellText(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Neutralise formula starters in string cells (leading tab / CR also trigger Excel). */
export function guard(v) {
  return typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

export function csvCell(v) {
  const s = cellText(guard(v));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvLine = (values) => values.map(csvCell).join(",") + EOL;
export const csvHeader = (columns) => csvLine(columns.map(colLabel));
export const csvChunk = (rows, columns) => rows.map((r) => csvLine(columns.map((c) => r[colName(c)]))).join("");

/** Whole file as one string, with BOM. */
export const toCsv = (rows, columns) => BOM + csvHeader(columns) + csvChunk(rows, columns);

/** Blob (text/csv) from parts already produced by csvHeader / csvChunk; BOM first. */
export const csvBlob = (parts) => new Blob([BOM, ...parts], { type: "text/csv;charset=utf-8" });

function tsvCell(v) {
  const s = cellText(guard(v));
  return /[\t\r\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Clipboard text, tab separated, LF line ends (what spreadsheets paste cleanly). Header row unless header:false. */
export function copyTsv(rows, columns, { header = true } = {}) {
  const lines = rows.map((r) => columns.map((c) => tsvCell(r[colName(c)])).join("\t"));
  if (header) lines.unshift(columns.map((c) => tsvCell(colLabel(c))).join("\t"));
  return lines.join("\n");
}

/** `<env short>-<collection>-<yyyymmdd-hhmm>.csv`, local time, file-name safe. */
export function csvFileName(envShort, collection, date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
  const safe = (s) => String(s).replace(/[^\w.-]+/g, "_");
  return `${safe(envShort)}-${safe(collection)}-${stamp}.csv`;
}
