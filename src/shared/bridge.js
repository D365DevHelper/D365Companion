// Client of the D365 Suite app bridge (docs/BRIDGE.md). Off unless paired. Loopback only, always `127.0.0.1:<port>` (the Host the app pins).
// Called from Options (pair, refresh) and on an explicit "Open in D365 Suite app" / "Explain". The pairing token is the one
// stored secret (storage.local, never exported). Failures are BridgeError with a one-line message; `status` and `openInApp` never throw.
import { getPairing, setPairing, clearPairing } from "./store.js";
import { saveCatalog, saveGuides, catalogInfo } from "./catalog.js";

export class BridgeError extends Error {
  constructor(code, message, status) { super(message); this.code = code; this.status = status; }
}

/** "<port>-<token>" -> { port, token } or null. Case and spaces forgiven; token = 26 base32 characters. */
export function parseCode(code) {
  const m = /^(\d{4,5})-([A-Za-z2-7]{26})$/.exec(String(code ?? "").trim());
  if (!m) return null;
  const port = Number(m[1]);
  return port >= 1024 && port <= 65535 ? { port, token: m[2].toUpperCase() } : null;
}

export const baseUrl = (port) => `http://127.0.0.1:${port}`;

const MESSAGES = {
  closed: "The D365 Suite app is not running.",
  unauthorized: "The D365 Suite app refused this code. Copy a new one from Settings > Companion and pair again.",
  timeout: "The D365 Suite app did not answer.",
  not_indexed: "The D365 Suite app has no AOT index yet.",
};

/** One request. `fetchImpl` and `timeout` are injectable for tests. Throws BridgeError. */
export async function request(pairing, path, { method = "GET", body, timeout = 5000, fetchImpl = globalThis.fetch } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetchImpl(baseUrl(pairing.port) + "/v1" + path, {
      method, signal: ctl.signal, credentials: "omit", redirect: "error", cache: "no-store",
      // Chromium sends no Origin on GET from an extension page, so the extension also names itself (docs/BRIDGE.md, Pairing).
      headers: { Authorization: `Bearer ${pairing.token}`, ...(globalThis.location?.origin?.includes("-extension://") ? { "X-Companion-Origin": location.origin } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const timedOut = ctl.signal.aborted;
    throw new BridgeError(timedOut ? "timeout" : "closed", timedOut ? MESSAGES.timeout : MESSAGES.closed);
  } finally { clearTimeout(timer); }
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  if (res.ok) return json;
  const code = json?.error?.code ?? (res.status === 401 ? "unauthorized" : "internal");
  throw new BridgeError(code, MESSAGES[code] ?? json?.error?.message ?? `The D365 Suite app answered ${res.status}.`, res.status);
}

const paired = async () => (await getPairing()) ?? null;
const need = async () => { const p = await paired(); if (!p) throw new BridgeError("unpaired", "Not paired with the D365 Suite app."); return p; };
const fatal = (e) => e.code === "closed" || e.code === "unauthorized" || e.code === "timeout";

/** Pair with the code shown in D365 Suite app. The first request pins this extension in the app. Stores the pairing only on success. */
export async function pair(code, opts) {
  const p = parseCode(code);
  if (!p) throw new BridgeError("invalid", "That is not a pairing code. It looks like 43650-ABCDEFGHIJKLMNOPQRSTUVWXYZ.");
  const st = await request(p, "/status", opts);
  if (st?.app !== "d365-suite" || st.bridge !== 1) throw new BridgeError("invalid", "That is not the D365 Suite app's bridge, or a different version.");
  await setPairing({ ...p, pairedAt: Date.now() });
  return st;
}

export const unpair = clearPairing;
export { getPairing };

/** App status, or null when not paired or the app is closed (never throws). */
export async function status(opts) {
  const p = await paired();
  if (!p) return null;
  try { return await request(p, "/status", { timeout: 2000, ...opts }); } catch { return null; }
}

/** Fetch catalog and guides and cache them with their stamps. -> { status, catalog: info | null, guides: stamp | null, notes }. */
export async function refresh(opts) {
  const p = await need();
  const out = { status: await request(p, "/status", opts), catalog: await catalogInfo(), guides: null, notes: [] };
  try { out.catalog = await saveCatalog(await request(p, "/catalog", opts), "bridge"); } catch (e) { if (fatal(e)) throw e; out.notes.push(e.message); }
  try { const g = await request(p, "/guides", opts); await saveGuides(g, "bridge"); out.guides = g.stamp ?? ""; } catch (e) { if (fatal(e)) throw e; out.notes.push(e.message); }
  return out;
}

export async function fetchCatalog(opts) { return saveCatalog(await request(await need(), "/catalog", opts), "bridge"); }
export async function fetchGuides(opts) { const g = await request(await need(), "/guides", opts); await saveGuides(g, "bridge"); return g; }

/** Ask the app to show an object. true when the app accepted; false on any failure (app closed, not paired). */
export async function openInApp(target, env, opts) {
  const p = await paired();
  if (!p) return false;
  try { return (await request(p, "/open", { method: "POST", body: env ? { target, env } : { target }, ...opts }))?.ok === true; } catch { return false; }
}

/** Names and labels only, never field values (plan 9). Throws BridgeError (ai_unavailable, closed, ...). Returns the Markdown text. */
export async function explain(req, opts) {
  const { text } = await request(await need(), "/explain", { method: "POST", body: req, timeout: 60000, ...opts });
  return text;
}
