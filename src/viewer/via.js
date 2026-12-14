// Table data lands on rows: "X through <Entity>" with the ways back (the entity list, the F&O table browser). Hash: `from=X` on an
// entity address, `pick=1` on a table address (= show the list even when a usual entity is known). Names only ever used as names.
import { h } from "../ui/dom.js";
import { parseViewerHash } from "../shared/url.js";

const NAME = /^[\w.$-]{1,120}$/;
/** A table name from the address, or null when it is not one. */
export const cleanName = (s) => (NAME.test(s ?? "") ? s : null);
const sameName = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** The entity of `list` (the environment's entity list) that `name` names, or null. */
export const findEntity = (list, name) => list.find((e) => sameName(e.name, name) || sameName(e.publicEntityName, name) || sameName(e.publicCollectionName, name)) ?? null;

/** The one line under the title of an entity opened from a table. */
export function drawVia(ctx, table) {
  const { env, obj, regions: { sub } } = ctx, hs = parseViewerHash(location.hash), enc = encodeURIComponent;
  const other = `#env=${enc(env.id)}&table=${enc(table)}${hs.cmp ? "&cmp=" + enc(hs.cmp) : ""}&pick=1`;
  sub.classList.remove("hidden");
  sub.classList.add("via");
  sub.replaceChildren(h("span", { class: "ellipsis", id: "via-line" }, `${table} through ${obj.name}`),
    h("a", { href: other, id: "via-other" }, "Other entities"),
    h("a", { href: ctx.fnoUrl({ mi: "SysTableBrowser", tableName: table }), id: "via-browser", target: "_blank", rel: "noopener" }, `Table browser (${env.short})`));
}
