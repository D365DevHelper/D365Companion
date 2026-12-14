// F&O DOM reader (plan 4.6). The ONLY file that knows attribute names: a platform change is fixed here. All [verify] (V1).
// Classic script (no modules in content scripts): shares the namespace globalThis.__d365c with strip / inspect / highlight.
(() => {
  const ns = (globalThis.__d365c ??= {});
  const ATTR = { control: "data-dyn-controlname", role: "data-dyn-role", form: "data-dyn-form-name" };
  const q = (a) => `[${a}]`;
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const param = (name) => { for (const [k, v] of new URLSearchParams(location.search)) if (k.toLowerCase() === name) return v; return null; };

  /** The control element at or above `el`. */
  const controlOf = (el) => (el instanceof Element ? el.closest(q(ATTR.control)) : null);

  /** Form name: closest form attribute, else the `f` / `mi` of the URL (menu item type prefix removed). */
  function formOf(el) {
    const f = el instanceof Element ? el.closest(q(ATTR.form)) : null;
    return f?.getAttribute(ATTR.form) || currentForm();
  }
  function currentForm() {
    const f = document.querySelector(q(ATTR.form));
    if (f) return f.getAttribute(ATTR.form);
    return param("f") || (param("mi") || "").replace(/^(action|output|display):/i, "") || null;
  }

  /** Label: <label for> of the control's input, else aria-label, else the column header of a grid cell. */
  function labelOf(el) {
    const input = el.matches("input, select, textarea") ? el : el.querySelector("input, select, textarea");
    if (input?.id) {
      const l = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (l && clean(l.textContent)) return clean(l.textContent);
    }
    const inner = el.querySelector("label");
    if (inner && clean(inner.textContent)) return clean(inner.textContent);
    const aria = el.getAttribute("aria-label") || input?.getAttribute("aria-label");
    if (aria) return clean(aria);
    const cell = el.closest("td, [role=gridcell]");
    if (cell) {
      const row = cell.parentElement, idx = [...row.children].indexOf(cell);
      const table = cell.closest("table");
      const th = table?.querySelectorAll("thead th")[idx];
      if (th) return clean(th.getAttribute("aria-label") || th.textContent);
    }
    if (el.matches("button, [role=button]")) return clean(el.textContent);
    return "";
  }

  /** { form, control, role, label, help } of the control at or above `el`, or null. Strings only; "" = unknown. */
  function describe(el) {
    const c = controlOf(el);
    if (!c) return null;
    const input = c.querySelector("input, select, textarea");
    return {
      form: formOf(c) || "", control: c.getAttribute(ATTR.control), role: c.getAttribute(ATTR.role) || "",
      label: labelOf(c), help: clean(c.getAttribute("title") || input?.getAttribute("title")),
    };
  }

  const all = () => [...document.querySelectorAll(q(ATTR.control))];
  /** The element to ring: the control, or its input when it has one. */
  const target = (c) => c.querySelector("input, select, textarea, button") || c;
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

  function findByControl(name) {
    const want = String(name).toLowerCase();
    const c = all().find((x) => x.getAttribute(ATTR.control).toLowerCase() === want && visible(x));
    return c ? target(c) : null;
  }
  /** Case-insensitive exact label match, then prefix; buttons by their text. */
  function findByLabel(text) {
    const want = clean(text).toLowerCase();
    if (!want) return null;
    const list = all().filter(visible).map((c) => ({ c, l: labelOf(c).toLowerCase() })).filter((x) => x.l);
    const hit = list.find((x) => x.l === want) || list.find((x) => x.l.startsWith(want));
    return hit ? target(hit.c) : null;
  }

  // ---- Diagnose this page (plan 3.6): structure only. Control names, header labels, counts. Never cell text or input values. ----
  const HDR = "[role=columnheader], th, [data-dyn-role=ColumnHeader]";
  const PERSONALISE = /personali[sz]|add.?column|choose.?column|column|layout|option/i;
  const FILTER = /filter|search/i;
  const lbl = (s) => clean(s).slice(0, 60);
  const idOk = (s) => /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(s || "");
  const brief = (c) => ({ control: c.getAttribute(ATTR.control), role: c.getAttribute(ATTR.role) || "", label: lbl(labelOf(c)) });

  function probeGrid(g) {
    const heads = [...new Set([...g.querySelectorAll(HDR)])].slice(0, 200).map((th) => {
      const c = th.matches(q(ATTR.control)) ? th : th.querySelector(q(ATTR.control));
      return { control: c?.getAttribute(ATTR.control) || "", label: lbl(th.getAttribute("aria-label") || th.textContent),
        visible: visible(th) && th.getAttribute("aria-hidden") !== "true" };
    });
    const rows = [...g.querySelectorAll("[role=row], tbody tr, [data-dyn-row]")].filter((r) => !r.matches(HDR) && !r.querySelector(HDR));
    return { control: g.getAttribute(ATTR.control), role: g.getAttribute(ATTR.role) || "", columns: heads.length,
      hidden: heads.filter((x) => !x.visible).length, rows: new Set(rows).size, headers: heads };
  }

  function probe() {
    const ctl = all();
    const inGrid = (c) => !!c.parentElement?.closest(q(ATTR.control) + "[data-dyn-role*=Grid i], [role=grid]");
    const grids = ctl.filter((c) => (/grid|list/i.test(c.getAttribute(ATTR.role) || "") || c.matches("[role=grid], [role=treegrid]")) && !inGrid(c)).slice(0, 5).map(probeGrid);
    const rest = ctl.filter((c) => !/grid|list/i.test(c.getAttribute(ATTR.role) || "")).slice(0, 400);
    const text = (c) => `${c.getAttribute(ATTR.control)} ${labelOf(c)}`;
    const filters = rest.filter((c) => FILTER.test(text(c)) || c.querySelector("input[type=search]")).slice(0, 40).map(brief);
    const personalise = rest.filter((c) => PERSONALISE.test(text(c)) && !FILTER.test(text(c)) && /button|menu|tool|action/i.test(c.getAttribute(ATTR.role) || c.tagName)).slice(0, 40).map(brief);
    const sp = new URLSearchParams(location.search), tn = param("tablename");
    return {
      form: currentForm() || "", mi: param("mi") || "", controls: ctl.length, grids, personalise, filters,
      params: { names: [...sp.keys()].slice(0, 20).map((k) => (/^[A-Za-z_][\w.-]{0,39}$/.test(k) ? k : "<name>")), hasQ: !!param("q"), hasCmp: !!param("cmp"),
        tableName: idOk(tn) ? tn : null, tableNameValid: idOk(tn) },
    };
  }

  const ext = globalThis.browser ?? globalThis.chrome;
  ext?.runtime?.onMessage?.addListener((msg, sender, reply) => {
    if (msg?.type !== "diag:dom" || sender.tab) return false;
    reply(probe());
    return false;
  });

  ns.dom = { ATTR, describe, controlOf, findByControl, findByLabel, currentForm, formOf, param, probe };
})();
