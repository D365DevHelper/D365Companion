// "Diagnose this page" capture (plan 3.6). MAIN-world classic script, injected by the panel ONLY when the user presses Run, ONLY into a
// tab of an added environment, and removed again by finish(). Records STRUCTURE of the page's own requests: method, path with query
// parameter NAMES, status, duration, content-type, size, JSON shape. Never values, bodies, request headers, cookies or tokens.
// Probes are GET with the session cookie, status only. Pure helpers are exposed as __d365cDiag.redact for unit tests.
(() => {
  const root = globalThis;
  if (root.__d365cDiag?.started) return;

  const GUID = /[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i;
  const MAIL = /[^\s@]@[^\s@]+\.[^\s@]/;
  const NAME = /^[@$A-Za-z_][\w.@$:-]{0,39}$/;
  /** True for anything that could be data rather than a schema name. */
  const risky = (s) => GUID.test(s) || MAIL.test(s) || /.@/.test(s) || /\d{6,}/.test(s) || /^eyJ/.test(s) || s.length > 40 || /^(?=.*\d)(?=.*[a-z])[\w-]{24,}$/i.test(s);
  const safeName = (s, fallback = "<name>") => { s = String(s); return NAME.test(s) && !risky(s) ? s : fallback; };
  const bucket = (n) => (n === 0 ? "0" : n <= 8 ? "1-8" : n <= 32 ? "9-32" : n <= 128 ? "33-128" : n <= 1024 ? "129-1024" : ">1024");
  const MAX_DEPTH = 7, MAX_KEYS = 80, MAX_REQUESTS = 300, MAX_PARSE = 4_000_000;

  /** JSON value -> structure: scalar = type name (strings with a length bucket), array = { "[len]", "[of]" }, object = key -> structure. */
  function shape(v, depth = 0) {
    if (v === null) return "null";
    const t = typeof v;
    if (t === "string") return "string:" + bucket(v.length);
    if (t === "number" || t === "boolean") return t;
    if (t !== "object") return "other";
    if (depth >= MAX_DEPTH) return Array.isArray(v) ? "array" : "object";
    if (Array.isArray(v)) return { "[len]": v.length, "[of]": v.length ? shape(v[0], depth + 1) : null };
    const out = Object.create(null);
    let n = 0;
    for (const k of Object.keys(v)) {
      if (n >= MAX_KEYS) { out["[more]"] = Object.keys(v).length - n; break; }
      const name = safeName(k);
      if (name in out) continue;
      out[name] = shape(v[k], depth + 1);
      n++;
    }
    return out;
  }

  /** URL -> "/segment/segment?name=<v>&name=<v>". Key predicates `Name(...)` become `Name(<k>)`; odd segments `<s>`. */
  function safePath(u, base) {
    let url;
    try { url = new URL(String(u), base || "http://x.invalid/"); } catch { return "<unparsable>"; }
    const segs = url.pathname.split("/").map((raw) => {
      let s; try { s = decodeURIComponent(raw); } catch { s = raw; }
      if (s === "") return "";
      const i = s.indexOf("(");
      return i < 0 ? safeName(s, "<s>") : (i === 0 ? "<s>" : safeName(s.slice(0, i), "<s>")) + "(<k>)";
    });
    const names = [...url.searchParams.keys()].slice(0, 30).map((k) => safeName(k) + "=<v>");
    return segs.join("/") + (names.length ? "?" + names.join("&") : "");
  }
  const ctype = (c) => { const m = /^\s*([\w.+-]{1,40}\/[\w.+-]{1,60})/.exec(c || ""); return m ? m[1].toLowerCase() : c ? "other" : ""; };
  const redact = { shape, safePath, safeName, ctype, bucket, risky };

  let list = [], orig = null, timer = null, on = false;
  const record = (r) => { if (on && list.length < MAX_REQUESTS) list.push(r); };
  const sameOrigin = (u) => { try { return new URL(String(u), location.href).origin === location.origin; } catch { return false; } };
  const parseShape = (text) => { try { return shape(JSON.parse(text)); } catch { return "not json"; } };

  function patchFetch() {
    const f = root.fetch;
    orig.fetch = f;
    root.fetch = function (input, init) {
      const t0 = performance.now(), p = f.apply(this, arguments);
      let method = "GET", url = "";
      try { url = typeof input === "string" ? input : input?.url ?? String(input); method = String(init?.method || input?.method || "GET").toUpperCase(); } catch { /* keep defaults */ }
      const base = { method, path: safePath(url, location.href), sameOrigin: sameOrigin(url) };
      p.then(async (res) => {
        const r = { ...base, status: res.status, ms: Math.round(performance.now() - t0), contentType: ctype(res.headers.get("content-type")), size: null, json: null };
        const len = Number(res.headers.get("content-length"));
        if (Number.isFinite(len) && len > 0) r.size = len;
        if (/json|text/i.test(r.contentType) && !(len > MAX_PARSE)) {
          const text = await res.clone().text();
          r.size = text.length;
          if (/json/i.test(r.contentType)) r.json = parseShape(text);
        }
        record(r);
      }, () => record({ ...base, status: 0, ms: Math.round(performance.now() - t0), contentType: "", size: null, json: null })).catch(() => {});
      return p;
    };
  }

  function patchXhr() {
    const X = root.XMLHttpRequest.prototype, open = X.open, send = X.send, meta = new WeakMap();
    orig.xhr = { open, send };
    X.open = function (method, url) { meta.set(this, { method: String(method).toUpperCase(), url }); return open.apply(this, arguments); };
    X.send = function () {
      const m = meta.get(this), t0 = performance.now();
      if (m) {
        this.addEventListener("loadend", () => {
          try {
            const r = { method: m.method, path: safePath(m.url, location.href), sameOrigin: sameOrigin(m.url), status: this.status, ms: Math.round(performance.now() - t0),
              contentType: ctype(this.getResponseHeader("content-type")), size: null, json: null };
            const rt = this.responseType;
            if (rt === "" || rt === "text") { r.size = this.responseText.length; if (/json/i.test(r.contentType) && r.size <= MAX_PARSE) r.json = parseShape(this.responseText); }
            else if (rt === "json") r.json = this.response === null ? "null" : shape(this.response);
            else if (rt === "arraybuffer") r.size = this.response?.byteLength ?? null;
            else if (rt === "blob") r.size = this.response?.size ?? null;
            record(r);
          } catch { /* a response we cannot read is simply not recorded */ }
        });
      }
      return send.apply(this, arguments);
    };
  }

  function restore() {
    on = false; clearTimeout(timer);
    if (orig?.fetch && root.fetch !== orig.fetch) root.fetch = orig.fetch;
    if (orig?.xhr) { root.XMLHttpRequest.prototype.open = orig.xhr.open; root.XMLHttpRequest.prototype.send = orig.xhr.send; }
    orig = null;
  }

  /** One GET with the page session only (no auth header), redirects not followed. Status only; the response is dropped unread. */
  async function probe(f, path) {
    try {
      const r = await f(path, { method: "GET", credentials: "same-origin", redirect: "manual", cache: "no-store", headers: { accept: "application/json" } });
      try { r.body?.cancel(); } catch { /* ignore */ }
      return { status: r.status, type: r.type };
    } catch { return { status: 0, type: "error" }; }
  }

  root.__d365cDiag = {
    started: false, redact,
    start(ms = 20000) {
      if (orig) restore();
      this.started = true; list = []; orig = {}; on = true;
      patchFetch(); patchXhr();
      timer = setTimeout(restore, ms + 60000); // safety net if the panel never calls finish()
      return true;
    },
    count: () => list.length,
    async finish() {
      const f = orig?.fetch || root.fetch, requests = list;
      restore();
      const probes = {
        odata: await probe(f, "/data/Companies?$top=1&$select=DataArea"),
        services: await probe(f, "/api/services"),
        servicesSlash: await probe(f, "/api/services/"),
      };
      this.started = false; list = []; delete root.__d365cDiag;
      return { requests, probes, truncated: requests.length >= MAX_REQUESTS };
    },
  };
})();
