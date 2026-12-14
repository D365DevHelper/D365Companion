// "PurchTable PO-00123" in an entity: which field holds the value? The first text key is only a guess (SalesLine's is a lot id), so a few
// one-row reads ask, in order: the keys, other number / account / name fields, "contains" on the keys, then the keys in every company.
import { buildQuery, fetchPage, clauseText } from "../shared/odata.js";
import { clauseType, keyClause, isText } from "./filters.js";

const OTHER_MAX = 8, COMPANY = /^dataareaid$/i;
const RANK = [/(number|account|num|id)$/i, /(voucher|reference|code)$/i, /name$/i];
const rank = (f) => RANK.findIndex((r) => r.test(f.name));

/** -> { keys, others, loose }: clauses to try, in order of likelihood. Only clauses the value is valid for. */
export function findPlan(fields, value) {
  const v = String(value).trim(), usable = fields.filter((f) => !f.enumType && !COMPANY.test(f.name));
  const clause = (f, op) => ({ field: f.name, op, value: v, type: clauseType(f) });
  const valid = (c) => { try { clauseText(c); return true; } catch { return false; } };
  const list = (fs, op = "eq") => fs.map((f) => clause(f, op)).filter(valid);
  const keys = usable.filter((f) => f.key), textKeys = keys.filter(isText);
  const others = usable.filter((f) => !f.key && isText(f) && rank(f) >= 0).sort((a, b) => rank(a) - rank(b)).slice(0, OTHER_MAX);
  return { keys: list([...textKeys, ...keys.filter((f) => !isText(f))]), others: list(others), loose: v.length >= 3 && !v.includes("*") ? list(textKeys, "contains") : [] };
}

const isFatal = (e) => e?.name === "AbortError" || ["signed_out", "forbidden", "network"].includes(e?.kind);

/**
 * The first clause that has a row: { clause, all } or null. `probe(clause, all)` -> is there a row? A field F&O refuses to filter on
 * counts as "no"; signed out / no access / offline is thrown, and so is the last error when not one read worked.
 */
export async function runFind(plan, probe, companies) {
  let worked = false, last = null;
  const steps = [[plan.keys], [plan.others], [plan.loose], ...(companies ? [[plan.keys, true], [plan.loose, true]] : [])];
  for (const [clauses, all = false] of steps) {
    const hits = await Promise.all(clauses.map((c) => probe(c, all).then((r) => { worked = true; return r; }, (e) => { if (isFatal(e)) throw e; last = e; return false; })));
    const i = hits.indexOf(true);
    if (i >= 0) return { clause: clauses[i], all };
  }
  if (!worked && last) throw last;
  return null;
}

/** -> { clause | null, all, note } for the entity view. */
export async function locate({ env, item, fields, value, company, hasCompany, signal }) {
  const plan = findPlan(fields, value);
  const probe = async (c, all) => (await fetchPage(env, buildQuery({ collection: item.publicCollectionName, top: 1, select: [c.field], filter: [c], company, allCompanies: all, hasCompany }), { signal })).rows.length > 0;
  const hit = await runFind(plan, probe, hasCompany);
  if (hit) {
    const note = [hit.clause.op === "contains" && `No exact match for ${value}: showing values that contain it.`, hit.all && `Not in ${company || "your default company"}: showing all companies.`].filter(Boolean).join(" ");
    return { ...hit, note };
  }
  const looked = [...new Set([...plan.keys, ...plan.others].map((c) => c.field))];
  return { clause: keyClause(fields, value), all: false, note: looked.length
    ? `${value} was not found in ${item.name}${hasCompany ? ", in any company" : ""}. Looked in ${looked.join(", ")}.`
    : `No field of ${item.name} fits ${value}. Use Filter to pick a field.` };
}
