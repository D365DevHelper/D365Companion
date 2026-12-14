// Inspector (plan 3.5): while on, outline + two-line label under the pointer; swallows exactly one click (the pick) and turns off.
// Listeners exist only while on. Escape turns it off. Messages: inspect:set (panel -> tab), inspect:picked / inspect:set (-> panel).
(() => {
  const ns = (globalThis.__d365c ??= {});
  const ext = globalThis.browser ?? globalThis.chrome;
  const SWALLOW = ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu"];
  let on = false, box, lbl;

  const place = (el) => {
    const c = ns.dom.controlOf(el), d = c && ns.dom.describe(c);
    if (!d) { box.style.display = lbl.style.display = "none"; return; }
    const r = ns.dom.controlOf(el).getBoundingClientRect();
    Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    lbl.textContent = d.control + "\n" + (d.role || "");
    lbl.style.display = "block";
    lbl.style.left = Math.max(0, r.left) + "px";
    lbl.style.top = (r.top > 40 ? r.top - 32 : r.bottom + 2) + "px";
  };
  const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const onMove = (e) => place(e.target);
  function onSwallow(e) {
    stop(e);
    if (e.type !== "click" || e.button !== 0) return;
    const d = ns.dom.describe(e.target);
    if (!d) return; // clicked empty page: keep waiting for a control
    ext.runtime.sendMessage({ type: "inspect:picked", ...d }).catch(() => {});
    set(false);
  }
  function onKey(e) {
    if (e.key !== "Escape") return;
    stop(e); set(false);
    ext.runtime.sendMessage({ type: "inspect:set", on: false }).catch(() => {});
  }
  function set(next) {
    if (next === on) return;
    on = next;
    const fn = on ? "addEventListener" : "removeEventListener";
    for (const t of SWALLOW) document[fn](t, onSwallow, true);
    document[fn]("mousemove", onMove, true);
    document[fn]("keydown", onKey, true);
    if (on) { box ??= ns.overlay.el("box"); lbl ??= ns.overlay.el("lbl"); }
    else if (box) box.style.display = lbl.style.display = "none";
  }

  ext.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== "inspect:set" || sender.tab || !ns.overlay) return false;
    set(!!msg.on);
    reply({ ok: true });
    return false;
  });
})();
