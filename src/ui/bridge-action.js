// A button that calls the D365 Suite app bridge and always ends in a designed state: done (onDone) or a one-line reason under the button.
// BridgeError messages are written for people (closed, unauthorized, timeout, not_indexed, unpaired); anything else is a generic line.
import { BridgeError, getPairing } from "../shared/bridge.js";
import { h } from "./dom.js";

export const bridgeReason = (e) => (e instanceof BridgeError ? e.message : "Something went wrong talking to the D365 Suite app.");

/** el = button + status line. `run()` may throw; `onDone(result)` runs after success. Returns null when not paired (nothing to offer). */
export async function bridgeAction({ label, run, onDone, id }) {
  if (!(await getPairing().catch(() => null))) return null;
  const msg = h("p", { class: "small bridge-msg", role: "status" });
  const btn = h("button", { class: "btn", id, onclick: async () => {
    btn.disabled = true; msg.className = "small bridge-msg"; msg.textContent = "Asking the D365 Suite app...";
    try { const r = await run(); msg.textContent = ""; await onDone?.(r); }
    catch (e) { msg.className = "small bridge-msg bad"; msg.setAttribute("role", "alert"); msg.textContent = bridgeReason(e); }
    finally { btn.disabled = false; }
  } }, label);
  return h("div", { class: "stack bridge-action" }, btn, msg);
}
