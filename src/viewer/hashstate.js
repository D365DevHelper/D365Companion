// Filters and sort in the viewer hash, so reload and a copied address keep them: f=<field>.<op>.<value>,... and s=<field>.<asc|desc>.
// The hash is untrusted: only known fields and operators with a value clauseText() accepts come back; types come from the entity, never
// from the hash. Raw $filter is not carried. Pure; unit-tested.
import { clauseText } from "../shared/odata.js";
import { opsFor, clauseType } from "./filters.js";

const MAX_FILTERS = 20, MAX_VALUE = 500;
const pairs = (hash) => String(hash).replace(/^#/, "").split("&").filter(Boolean);
const keyOf = (pair) => pair.slice(0, pair.indexOf("="));

/** The raw (still encoded) pairs of `keys` in the hash, joined with "&"; "" when there are none. */
export const hashPart = (hash, keys = ["f", "s"]) => pairs(hash).filter((x) => keys.includes(keyOf(x))).join("&");

/** The hash with the pairs of `keys` replaced by `part`. */
export const withPart = (hash, part, keys = ["f", "s"]) => "#" + [...pairs(hash).filter((x) => !keys.includes(keyOf(x))), part].filter(Boolean).join("&");

export function encodeState({ filters = [], sort = null }) {
  const f = filters.map((c) => `${c.field}.${c.op}.${encodeURIComponent(c.value)}`).join(",");
  return [f && `f=${f}`, sort && `s=${sort.field}.${sort.dir}`].filter(Boolean).join("&");
}

/** hash + the entity's fields -> { filters, sort }; anything not understood is left out. */
export function decodeState(hash, fields) {
  const get = (key) => hashPart(hash, [key]).split("&")[0].slice(key.length + 1);
  const field = (name) => fields.find((x) => x.name === name);
  const filters = [];
  for (const text of get("f").split(",")) {
    const m = /^([^.]+)\.([a-z]+)\.(.+)$/.exec(text), f = m && field(m[1]);
    if (!f || !opsFor(f).includes(m[2]) || filters.length >= MAX_FILTERS) continue;
    try {
      const clause = { field: f.name, op: m[2], value: decodeURIComponent(m[3]), type: clauseType(f) };
      if (clause.value.length > MAX_VALUE) continue;
      clauseText(clause);
      filters.push(clause);
    } catch { /* bad escape or bad value */ }
  }
  const [name, dir, more] = get("s").split(".");
  const sort = field(name) && (dir === "asc" || dir === "desc") && more === undefined ? { field: name, dir } : null;
  return { filters, sort };
}
