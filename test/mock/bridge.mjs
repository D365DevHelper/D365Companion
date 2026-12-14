// Fake D365 Suite app bridge (plan section 5) on 127.0.0.1:4365 with a fixed token. No CORS headers, by design.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';

export const BRIDGE_PORT = Number(process.env.MOCK_BRIDGE_PORT) || 4365;
export const BRIDGE_TOKEN = 'MOCKTOKEN234567ABCDEFGHIJK'; // 26 base32 characters
export const PAIRING_CODE = `${BRIDGE_PORT}-${BRIDGE_TOKEN}`;

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Returns { port, token, code, calls, state, revoke(), stop() }. `state` is mutable: { workspace, aotIndexed, ai }.
export async function startBridge({ port = BRIDGE_PORT, token = BRIDGE_TOKEN, catalog, guides, entities = [] } = {}) {
  const h = { port, token, code: `${port}-${token}`, calls: [], pinned: null,
    state: { workspace: true, aotIndexed: true, ai: true } };
  const reply = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
  const fail = (res, code, c, message) => reply(res, code, { error: { code: c, message } });

  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const origin = req.headers.origin ?? req.headers['x-companion-origin'] ?? ''; // Chromium sends no Origin on GET from extension pages
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const extOrigin = /^(chrome|moz)-extension:\/\//.test(origin);
    if (!same(bearer, h.token) || req.headers.host !== `127.0.0.1:${h.port}` || !extOrigin || (h.pinned && h.pinned !== origin)) {
      return fail(res, 401, 'unauthorized', 'Pairing required');
    }
    h.pinned ??= origin;
    let body = '';
    for await (const c of req) body += c;
    let json = null;
    try { json = body ? JSON.parse(body) : null; } catch { return fail(res, 400, 'invalid', 'Bad JSON'); }
    h.calls.push({ method: req.method, path: path + (new URL(req.url, 'http://x').search), body: json });
    const s = h.state;
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && path === '/v1/status') {
      return reply(res, 200, { app: 'd365-suite', appVersion: '0.0.0-mock', bridge: 1, workspace: s.workspace, aotIndexed: s.aotIndexed, ai: s.ai,
        catalogStamp: catalog?.stamp ?? null, guidesStamp: guides?.stamp ?? null, connections: [{ name: 'UAT', profile: 'uat' }] });
    }
    if (req.method === 'GET' && path === '/v1/catalog') return s.aotIndexed ? reply(res, 200, catalog) : fail(res, 409, 'not_indexed', 'No AOT index');
    if (req.method === 'GET' && path === '/v1/guides') return reply(res, 200, guides);
    if (req.method === 'GET' && path === '/v1/entity-map') {
      const name = url.searchParams.get('name') ?? '';
      const e = entities.find((x) => x.name === name);
      if (!e) return fail(res, 404, 'not_found', 'Unknown entity ' + name);
      const table = catalog?.entities?.find((x) => x.name === name)?.rootTable ?? null;
      return reply(res, 200, { entity: name, fields: e.fields.map((f) => ({ name: f.name, table, field: f.name, kind: 'column' })) });
    }
    if (req.method === 'POST' && path === '/v1/open') {
      return json?.target?.kind && json?.target?.name ? reply(res, 200, { ok: true }) : fail(res, 400, 'invalid', 'target required');
    }
    if (req.method === 'POST' && path === '/v1/explain') {
      if (!s.ai) return fail(res, 409, 'ai_unavailable', 'AI is off');
      return json?.form ? reply(res, 200, { text: `**${json.control?.name ?? json.form}**: mock explanation.` }) : fail(res, 400, 'invalid', 'form required');
    }
    return fail(res, 404, 'not_found', path);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  h.revoke = (newToken = 'REVOKED' + token.slice(7)) => { h.token = newToken; h.code = `${h.port}-${newToken}`; h.pinned = null; };
  h.stop = () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
  return h;
}
