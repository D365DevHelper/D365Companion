import * as TB from './tablebrowser.mjs';
// F&O-shaped HTML pages for the mock server. The attribute names live ONLY here (mirrors plan 4.6:
// the extension keeps its own copy in content/dom-fno.js); change ATTR to simulate a platform change.
export const ATTR = { control: 'data-dyn-controlname', role: 'data-dyn-role', form: 'data-dyn-form-name' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const A = (control, role) => `${ATTR.control}="${esc(control)}" ${ATTR.role}="${esc(role)}"`;

// forms.json: array of forms, or object keyed by menu item name. A form:
// { mi, form?, title, controls?: [{ name, role?, label, value?, help? }], buttons?: [{ name, label }],
//   grid?: { name?, columns: [{ name, label }], rows: [ {col: v} | [v,...] ] } }
// Seed shape (forms.json): { pages: [{ mi, title, titleTemplate?, controls: [{ controlName, label, role: field|button, type }],
// tabs?: [name], grid?: { controlName, columns: [{ controlName, label, type }] } }] }
// Table-bound forms (mi is a table, not a list page) name fields <Table>_<Field> like real F&O data-source bindings.
const BOUND = new Set(['PurchTable', 'PurchReqTable', 'VendTable']);
const FIELD_ALIAS = { 'PurchTable.VendAccount': 'OrderAccount' }; // "Vendor account" is PurchTable.OrderAccount in the AOT (plan T4)
function fake(c, i) {
  const t = c.type ?? 'string';
  return t === 'real' ? (i + 1) * 12.5 : t === 'date' ? `2026-03-${String(i + 10)}` : t === 'enum' ? ['Draft', 'Open', 'Closed'][i % 3] : `${c.label} ${i + 1}`;
}
export function normalizeForms(raw) {
  const list = Array.isArray(raw) ? raw : raw?.pages ?? Object.entries(raw?.forms ?? raw ?? {}).map(([k, v]) => ({ mi: k, ...v }));
  const out = {};
  for (const f of list) {
    const mi = f.mi ?? f.menuItem ?? f.name;
    if (!mi) continue;
    const ds = BOUND.has(mi) ? mi : null;
    const name = (c) => (c.name ?? c.controlName);
    const all = (f.controls ?? []).map((c) => ({ ...c, name: name(c) }));
    const controls = all.filter((c) => c.role !== 'button').map((c) => ({ ...c, name: ds ? `${ds}_${FIELD_ALIAS[`${ds}.${c.name}`] ?? c.name}` : c.name, role: 'Input' }));
    const buttons = all.filter((c) => c.role === 'button');
    const g = f.grid && { name: name(f.grid), columns: (f.grid.columns ?? []).map((c) => ({ ...c, name: name(c) })) };
    if (g) g.rows = f.grid.rows ?? Array.from({ length: 3 }, (_, i) => g.columns.map((c) => fake(c, i)));
    out[mi.toLowerCase()] = { ...f, mi, form: f.form ?? f.formName ?? mi, controls, buttons, grid: g, tabs: f.tabs };
  }
  return out;
}

function field(c, i, formId) {
  const id = `${formId}-in-${i}`;
  return `<div class="fld" ${A(c.name, c.role ?? 'Input')}><label for="${id}">${esc(c.label)}</label>` +
    `<input id="${id}" type="text" value="${esc(c.value ?? '')}" title="${esc(c.help ?? '')}"></div>`;
}

function grid(g) {
  const cols = g.columns ?? [];
  const head = cols.map((c) => `<th${c.hidden ? ' style="display:none"' : ''} ${A(`${g.name ?? 'Grid'}_${c.name}_H`, 'ColumnHeader')} aria-label="${esc(c.label)}">${esc(c.label)}</th>`).join('');
  const body = (g.rows ?? []).map((r) => '<tr>' + cols.map((c, ci) => {
    const v = Array.isArray(r) ? r[ci] : r[c.name];
    return `<td${c.hidden ? ' style="display:none"' : ''} ${A(`${g.name ?? 'Grid'}_${c.name}`, 'Input')}>${esc(v)}</td>`;
  }).join('') + '</tr>').join('');
  return `<div class="grid" ${A(g.name ?? 'Grid', 'Grid')}><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

export function renderPage({ envName, envKind, company, mi, query, forms }) {
  let f = forms[(mi ?? '').toLowerCase()] ?? { mi: mi ?? 'DefaultDashboard', form: mi ?? 'DefaultDashboard', title: mi ?? 'Dashboard' };
  // Table browser (plan 3.6 mock): grid with a hidden column, column/filter controls, a data XHR on load. Row values are sentinels.
  if (f.mi === 'SysTableBrowser') f = { ...f, controls: [...(f.controls ?? []), TB.FILTER], buttons: [...(f.buttons ?? []), ...TB.BUTTONS], grid: TB.GRID };
  const controls = (f.controls ?? []).map((c) => (f.mi === 'SysTableBrowser' && c.name === 'tableName' ? { ...c, value: query.get('tableName') ?? '' } : c));
  const title = f.titleTemplate ? f.titleTemplate.replace('{tableName}', query.get('tableName') ?? '') : f.title;
  const body = controls.map((c, i) => field(c, i, f.form)).join('') +
    (f.buttons?.length ? `<div class="btns">${f.buttons.map((b) => `<button type="button" ${A(b.name, 'CommandButton')}>${esc(b.label)}</button>`).join('')}</div>` : '') +
    (f.grid ? grid(f.grid) : '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} - ${esc(envName)}</title>
<style>body{font:14px Segoe UI,sans-serif;margin:0}.top{background:#0b5cad;color:#fff;padding:8px 16px;display:flex;gap:16px}
main{padding:16px}.fld{margin:8px 0}.fld label{display:inline-block;width:180px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}
.btns{margin:12px 0}</style></head><body>
<div class="top" ${A('NavigationBar', 'TopBar')}><span>Finance and Operations</span><span ${A('CompanyPicker', 'Label')} id="company">${esc(company)}</span><span>${esc(envKind)}</span></div>
<main ${ATTR.form}="${esc(f.form)}"><h1 ${A('FormTitle', 'Caption')}>${esc(title)}</h1>${body}</main>
${f.mi === 'SysTableBrowser' ? TB.SCRIPT : ''}<script>/* F&O is a single-page app: simulate in-app navigation via history.pushState */window.__fnoNav=(u)=>history.pushState({},'',u);</script>
</body></html>`;
}
