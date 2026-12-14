// What the rows grid shows per field: width, alignment, readable date-times; and the values a filter can suggest.
const NUM = /^Edm\.(Int|Decimal|Double|Single|Byte|SByte)/;

/** "2026-01-05T00:00:00.000Z" -> "2026-01-05 00:00Z" (seconds stay when not zero). Anything else is returned unchanged. */
export function dateTimeText(v) {
  const m = typeof v === "string" && /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(:\d\d)?(\.\d+)?Z$/.exec(v);
  return m ? `${m[1]} ${m[2]}${m[3] && m[3] !== ":00" ? m[3] : ""}Z` : v;
}

export const gridColumns = (fields) => fields.map((f) => (f.type === "Edm.DateTimeOffset" ? { name: f.name, width: 180, format: dateTimeText }
  : { name: f.name, width: NUM.test(f.type) ? 110 : 150, align: NUM.test(f.type) ? "right" : undefined }));

/** Distinct values of one column among the loaded rows (enum suggestions when the metadata has no member list). */
export const seenValues = (rows, name) => [...new Set(rows.map((r) => r[name]).filter((v) => typeof v === "string" && v))].sort().slice(0, 100);
