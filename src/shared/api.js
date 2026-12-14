// One place that names the extension API object, so Chrome (`chrome`) and Firefox (`browser`) share code.
// MV3 `chrome.*` methods return promises, so callers just `await ext.x.y()`.
export const ext = globalThis.browser ?? globalThis.chrome;

export const isFirefox = typeof globalThis.browser?.runtime?.getBrowserInfo === "function";

/** Absolute extension URL for a path from the extension root, e.g. url("src/viewer/viewer.html#env=e1"). */
export const url = (path) => ext.runtime.getURL(path);

/** Send an internal message (constants in model.js MSG). */
export const send = (type, payload = {}) => ext.runtime.sendMessage({ type, ...payload });

/** Subscribe to internal messages; handler(msg, sender) may return a value or a promise. Returns unsubscribe. */
export function onMessage(handler) {
  const fn = (msg, sender, reply) => {
    const r = handler(msg, sender);
    if (r && typeof r.then === "function") { r.then(reply, (e) => reply({ error: String(e?.message || e) })); return true; }
    if (r !== undefined) reply(r);
    return false;
  };
  ext.runtime.onMessage.addListener(fn);
  return () => ext.runtime.onMessage.removeListener(fn);
}

/** Open a URL in the current tab (`newTab` false) or a new one. Used from background via `nav:open`. */
export async function openUrl(href, newTab = true) {
  if (newTab) return ext.tabs.create({ url: href });
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  return tab ? ext.tabs.update(tab.id, { url: href }) : ext.tabs.create({ url: href });
}
