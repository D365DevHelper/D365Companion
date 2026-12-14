// Highlight (plan 3.5): ring + the control's label, scrolled into view; gone on click, Escape or after 8 s.
// Message `highlight` {by: "control" | "label", value} (panel -> tab) -> { found }.
(() => {
  const ns = (globalThis.__d365c ??= {});
  const ext = globalThis.browser ?? globalThis.chrome;
  let ring, lbl, timer, target = null;

  const track = () => {
    if (!target) return;
    const r = target.getBoundingClientRect();
    Object.assign(ring.style, { display: "block", left: r.left - 3 + "px", top: r.top - 3 + "px", width: r.width + 6 + "px", height: r.height + 6 + "px" });
    lbl.style.left = Math.max(0, r.left) + "px";
    lbl.style.top = (r.top > 40 ? r.top - 30 : r.bottom + 6) + "px";
  };
  const off = (e) => { if (e.type === "click" || e.key === "Escape") clear(); };
  function clear() {
    target = null; clearTimeout(timer);
    if (ring) ring.style.display = lbl.style.display = "none";
    for (const t of ["click", "keydown"]) document.removeEventListener(t, off, true);
    removeEventListener("scroll", track, true); removeEventListener("resize", track);
  }
  function show(el) {
    clear();
    ring ??= ns.overlay.el("box ring"); lbl ??= ns.overlay.el("lbl");
    el.scrollIntoView({ block: "center", inline: "nearest" });
    target = el;
    const d = ns.dom.describe(el);
    lbl.textContent = d ? d.label || d.control : "";
    lbl.style.display = d ? "block" : "none";
    track();
    // not swallowing: the click that removes the ring still reaches F&O. Escape is observed only.
    setTimeout(() => { if (target === el) for (const t of ["click", "keydown"]) document.addEventListener(t, off, true); }, 0);
    addEventListener("scroll", track, true); addEventListener("resize", track);
    timer = setTimeout(clear, 8000);
  }

  ext.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== "highlight" || sender.tab || !ns.overlay) return false;
    const el = msg.by === "control" ? ns.dom.findByControl(msg.value) : ns.dom.findByLabel(msg.value);
    if (el) show(el); else clear();
    reply({ found: !!el });
    return false;
  });
})();
