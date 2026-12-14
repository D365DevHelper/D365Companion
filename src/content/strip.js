// Env strip + tag (plan 3.5). Runs only where the extension registered it (env origins). Owns the one closed shadow root
// (ns.overlay) shared with inspect.js and highlight.js. Nothing here is interactive; the tag is pointer-events: none.
(() => {
  const ns = (globalThis.__d365c ??= {});
  if (ns.overlay) return;
  const ext = globalThis.browser ?? globalThis.chrome;
  const KIND = { prod: "#a81d1d", preprod: "#7f4800", uat: "#7f4800", test: "#1a50bb", dev: "#1f7a3d", other: "#55554f" };
  const CSS = `
    :host { all: initial; }
    .strip { position: fixed; top: 0; left: 0; right: 0; height: 4px; z-index: 2147483646; pointer-events: none; }
    .strip.prod { height: 6px; }
    .tag { position: fixed; left: 8px; bottom: 8px; z-index: 2147483646; pointer-events: none; font: 600 12px/16px "Segoe UI", sans-serif;
      padding: 0 8px; border-radius: 2px; color: #fff; opacity: 0.6; }
    .tag.prod { opacity: 1; }
    .tag.wrong { opacity: 1; font-size: 15px; line-height: 24px; padding: 0 12px; color: #1c1c1a; background: #ffc83d; border: 3px solid #a81d1d; box-shadow: 0 2px 8px rgba(0,0,0,.4); }
    .box { position: fixed; z-index: 2147483647; pointer-events: none; outline: 2px solid #1a50bb; outline-offset: 0; background: rgba(26,80,187,.08); display: none; }
    .box.ring { outline-width: 3px; background: none; }
    .lbl { position: fixed; z-index: 2147483647; pointer-events: none; font: 12px/14px "Segoe UI", sans-serif; background: #1c1c1a; color: #fff;
      padding: 2px 8px; border-radius: 2px; display: none; max-width: 360px; white-space: pre; overflow: hidden; text-overflow: ellipsis; }`;

  const host = document.createElement("d365c-overlay");
  const root = host.attachShadow({ mode: "closed" });
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet]; }
  catch { const st = document.createElement("style"); st.textContent = CSS; root.append(st); }
  const strip = document.createElement("div"), tag = document.createElement("div");
  tag.className = "tag";
  root.append(strip, tag);
  document.documentElement.append(host);
  ns.overlay = { root, host, el: (cls) => { const d = document.createElement("div"); d.className = cls; root.append(d); return d; } };

  let env = null;
  const cmp = () => ns.dom.param("cmp");
  function paint() {
    if (!env) { strip.style.display = tag.style.display = "none"; return; }
    const colour = KIND[env.kind] || KIND.other, prod = env.kind === "prod";
    const company = (cmp() || "").toUpperCase();
    let exp = (env.expectedCompanies || []).map((c) => c.toUpperCase());
    if (!exp.length && prod && env.defaultCompany) exp = [String(env.defaultCompany).toUpperCase()]; // same rule as companyCheck() in shared/model.js
    const wrong = !!(exp.length && company && !exp.includes(company));
    strip.style.display = tag.style.display = "";
    strip.className = "strip" + (prod ? " prod" : ""); strip.style.background = colour;
    tag.className = "tag" + (prod ? " prod" : "") + (wrong ? " wrong" : "");
    tag.style.background = wrong ? "" : colour;
    tag.textContent = (prod ? "PRODUCTION" : env.short || env.name) + (company ? " \u00b7 " + company : "") + (wrong ? ", expected " + exp.join(" or ") : "");
    tag.dataset.wrong = wrong ? "1" : "";
  }
  async function pickEnv() {
    const { doc } = await ext.storage.local.get("doc");
    const origin = location.origin.toLowerCase();
    env = (doc?.environments || []).find((e) => String(e.origin).replace(/\/+$/, "").toLowerCase() === origin) || null;
    paint();
    return env;
  }
  ns.env = () => env;
  ns.paint = paint;
  ext.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.doc) pickEnv(); });

  // F&O navigates without reloading: poll the URL (one 500 ms timer), report page:state on change.
  let last = "";
  const report = () => {
    if (!env || location.href === last) return;
    last = location.href;
    paint();
    const mi = ns.dom.param("mi");
    ext.runtime.sendMessage({ type: "page:state", envId: env.id, mi: mi ? mi.replace(/^(action|output|display):/i, "") : null,
      form: ns.dom.currentForm(), company: cmp(), title: document.title }).catch(() => {});
  };
  pickEnv().then(report);
  setInterval(report, 500);
})();
