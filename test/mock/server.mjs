// Mock F&O server (plan section 7). node http, no dependencies. One port (4300), environment chosen by Host:
// dev.fno.localhost / uat.fno.localhost / prod.fno.localhost.  Run: node test/mock/server.mjs  (also starts the bridge).
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeForms, renderPage } from './pages.mjs';
import { startBridge } from './bridge.mjs';
import * as TB from './tablebrowser.mjs';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));
export const PORT = Number(process.env.MOCK_PORT) || 4300; // override: run specs beside a running `npm run mock`
export const ENVS = {
  dev: { key: 'dev', name: 'DEV', kind: 'dev', host: 'dev.fno.localhost', latency: 0 },
  uat: { key: 'uat', name: 'UAT', kind: 'uat', host: 'uat.fno.localhost', latency: 0 },
  prod: { key: 'prod', name: 'PROD', kind: 'prod', host: 'prod.fno.localhost', latency: 300 },
};
export const seen = []; // 'METHOD /path' of every request the mock saw (specs assert GET only)
const NS = 'Microsoft.Dynamics.DataEntities';
const SERVER_CAP = 1000, SESSION = 'fno_session';
const load = (f, d) => (existsSync(DATA + f) ? JSON.parse(readFileSync(DATA + f, 'utf8')) : d);

// ---- data (shapes: plan 7; entity = { name, publicEntityName, publicCollectionName, fields:[{name,type,enumType,key,mandatory}],
// rows:[{...}], forbidden?, rowsByEnv?: { prod: [...] } }) ----
function wideEntity() {
  const fields = [{ name: 'Id', type: 'Edm.Int32', key: true, mandatory: true }];
  const T = ['Edm.String', 'Edm.Int32', 'Edm.Decimal', 'Edm.Boolean', 'Edm.DateTimeOffset'];
  for (let j = 1; j <= 320; j++) fields.push({ name: 'C' + String(j).padStart(3, '0'), type: T[j % 5] });
  const val = (i, j) => [`r${i}c${j}`, i * j % 1000, (i + j) / 8, (i + j) % 2 === 0, new Date(Date.UTC(2026, 0, 1 + ((i + j) % 365))).toISOString()][j % 5];
  const row = (i) => { const r = { Id: i + 1 }; for (let j = 1; j <= 320; j++) r['C' + String(j).padStart(3, '0')] = val(i, j); return r; };
  return { name: 'WideDemoEntity', publicEntityName: 'WideDemo', publicCollectionName: 'WideDemoEntities', fields, count: 25000, row };
}
const rawEntities = load('entities.json', []);
export const entities = (Array.isArray(rawEntities) ? rawEntities : rawEntities.entities ?? []).concat([wideEntity()]);
const forms = normalizeForms(load('forms.json', []));
// Seed catalog.json -> section 5 Catalog (stamp, tables[].fields, menuItems[].type/object)
const toCatalog = (c) => ({ stamp: c.stamp ?? 'mock#1', tables: (c.tables ?? []).map((t) => ({ name: t.name, label: t.label ?? null, fields: t.fields ?? t.fieldCount ?? 0 })),
  entities: (c.entities ?? []).map((e) => ({ publicEntityName: null, publicCollectionName: null, label: null, rootTable: null, ...e, tables: (e.tables ?? []).map((t) => ({ name: t.name, mapped: t.mapped })) })),
  menuItems: (c.menuItems ?? []).map((m) => ({ name: m.name, type: m.type ?? m.kind ?? 'display', label: m.label ?? null, object: m.object ?? m.name })) });
const catalogFile = () => load('catalog.json', { stamp: 'none', tables: [], entities: [], menuItems: [] });
const findEntity = (n) => entities.find((e) => [e.publicCollectionName, e.publicEntityName, e.name].some((x) => x && x.toLowerCase() === n.toLowerCase()));
const hasCompany = (e) => e.dataAreaScoped ?? e.fields.some((f) => /^dataareaid$/i.test(f.name));
const fieldOf = (e, n) => e.fields.find((f) => f.name === n) ?? e.fields.find((f) => f.name.toLowerCase() === n.toLowerCase());
// prodChanges: [{ index, set: {field: value} }] applies on PROD only (seed: same rows on DEV and UAT)
const prodCache = new Map();
function rowsOf(e, env) {
  if (env.key !== 'prod' || !e.prodChanges?.length) return e.rows ?? [];
  if (!prodCache.has(e)) { const r = e.rows.slice(); for (const c of e.prodChanges) r[c.index] = { ...r[c.index], ...c.set }; prodCache.set(e, r); }
  return prodCache.get(e);
}
const rowAt = (e, env, i) => (e.row ? e.row(i) : rowsOf(e, env)[i]);
const total = (e, env) => e.count ?? rowsOf(e, env).length;

// ---- $filter ----
function splitAnd(s) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "'") q = !q;
    if (!q && /^ and /i.test(s.slice(i, i + 5))) { out.push(cur); cur = ''; i += 4; continue; }
    cur += s[i];
  }
  return out.concat(cur).map((x) => x.trim()).filter(Boolean);
}
function literal(t) {
  t = t.trim().replace(/^\((.*)\)$/, '$1');
  let m = /^(?:[\w.]+)?'((?:[^']|'')*)'$/.exec(t);
  if (m) return { s: m[1].replace(/''/g, "'"), enumLike: /^[\w.]+'/.test(t) };
  if (/^-?\d+(\.\d+)?$/.test(t)) return { n: Number(t) };
  if (/^(true|false)$/i.test(t)) return { b: t.toLowerCase() === 'true' };
  if (/^\d{4}-\d{2}-\d{2}/.test(t) && !Number.isNaN(Date.parse(t))) return { d: Date.parse(t) };
  throw new Error('bad literal: ' + t);
}
const rv = (r, f) => (f in r ? r[f] : r[Object.keys(r).find((k) => k.toLowerCase() === f.toLowerCase())]);
const likeRx = (p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');
function clause(c) {
  c = c.replace(/^\((.*)\)$/, '$1').trim();
  let m = /^(contains|startswith|endswith)\(\s*(\w+)\s*,\s*('(?:[^']|'')*')\s*\)$/i.exec(c);
  if (m) {
    const v = literal(m[3]).s, f = m[2];
    const rx = { contains: likeRx('*' + v + '*'), startswith: likeRx(v + '*'), endswith: likeRx('*' + v) }[m[1].toLowerCase()];
    return (r) => rx.test(String(rv(r, f) ?? ''));
  }
  m = /^(\w+)\s+(eq|ne|gt|ge|lt|le)\s+(.+)$/i.exec(c);
  if (!m) throw new Error('bad filter clause: ' + c);
  const [, f, op, rhs] = m, L = literal(rhs);
  return (r) => {
    const v = rv(r, f);
    let cmp;
    if (L.s !== undefined) {
      if ((op === 'eq' || op === 'ne') && L.s.includes('*') && !L.enumLike) { const ok = likeRx(L.s).test(String(v ?? '')); return op === 'eq' ? ok : !ok; }
      const a = String(v ?? '').toLowerCase(), b = L.s.toLowerCase(); cmp = a < b ? -1 : a > b ? 1 : 0;
    } else if (L.n !== undefined) cmp = Math.sign(Number(v) - L.n);
    else if (L.b !== undefined) cmp = Boolean(v) === L.b ? 0 : 1;
    else cmp = Math.sign(Date.parse(v) - L.d);
    return { eq: cmp === 0, ne: cmp !== 0, gt: cmp > 0, ge: cmp >= 0, lt: cmp < 0, le: cmp <= 0 }[op.toLowerCase()];
  };
}

// ---- metadata ----
const edmType = (f) => (f.enumType ? `${NS}.${f.enumType}` : f.type ?? 'Edm.String');
function metadataXml() {
  const enums = new Map();
  const types = entities.map((e) => {
    e.fields.forEach((f) => { if (f.enumType) enums.set(f.enumType, f.enumMembers ?? ['None', 'Yes', 'No']); });
    const key = e.fields.filter((f) => f.key).map((f) => `<PropertyRef Name="${f.name}"/>`).join('');
    const props = e.fields.map((f) => `<Property Name="${f.name}" Type="${edmType(f)}"${f.mandatory ? ' Nullable="false"' : ''}/>`).join('');
    return `<EntityType Name="${e.publicEntityName}"><Key>${key}</Key>${props}</EntityType>`;
  }).join('');
  const enumXml = [...enums].map(([n, ms]) => `<EnumType Name="${n}">${ms.map((m, i) => `<Member Name="${m}" Value="${i}"/>`).join('')}</EnumType>`).join('');
  const sets = entities.map((e) => `<EntitySet Name="${e.publicCollectionName}" EntityType="${NS}.${e.publicEntityName}"/>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?><edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx"><edmx:DataServices>` +
    `<Schema Namespace="${NS}" xmlns="http://docs.oasis-open.org/odata/ns/edm">${enumXml}${types}<EntityContainer Name="Container">${sets}</EntityContainer></Schema></edmx:DataServices></edmx:Edmx>`;
}
const props = (e) => e.fields.map((f) => ({ Name: f.name, TypeName: edmType(f), IsKey: !!f.key, IsMandatory: !!f.mandatory }));

// ---- handlers ----
const send = (res, code, body, type = 'application/json;odata.metadata=minimal', headers = {}) => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const err = (res, code, c, message) => send(res, code, { error: { code: c, message } });

function dataQuery(e, env, q, base) {
  const cross = q.get('cross-company') === 'true';
  const tests = splitAnd(q.get('$filter') ?? '').map(clause);
  if (!cross && hasCompany(e)) tests.push(clause("dataAreaId eq 'USMF'"));
  const n = total(e, env), hits = [];
  // generated entity without a filter or order: stay lazy (25,000 x 320 cells are never materialised)
  if (e.row && !tests.length && !q.get('$orderby')) return { length: n, slice: (a, b) => { const o = []; for (let i = a; i < Math.min(b, n); i++) o.push(e.row(i)); return o; } };
  for (let i = 0; i < n; i++) { const r = rowAt(e, env, i); if (tests.every((t) => t(r))) hits.push(r); }
  const ob = (q.get('$orderby') ?? '').split(',').map((s) => s.trim().split(/\s+/)).filter((p) => p[0]);
  if (ob.length) hits.sort((a, b) => { for (const [f, d] of ob) { const c = a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : 0; if (c) return d?.toLowerCase() === 'desc' ? -c : c; } return 0; });
  return hits;
}

function handleData(e, env, url, res, path) {
  const q = url.searchParams;
  let hits;
  try { hits = dataQuery(e, env, q); } catch (x) { return err(res, 400, 'BadRequest', x.message); }
  if (path.endsWith('/$count')) return send(res, 200, String(hits.length), 'text/plain');
  const skip = Number(q.get('$skip') ?? 0), want = q.has('$top') ? Number(q.get('$top')) : Infinity, take = Math.min(want, SERVER_CAP);
  let page = hits.slice(skip, skip + take);
  const sel = q.get('$select')?.split(',').map((s) => s.trim());
  if (sel) {
    const bad = sel.find((s) => !fieldOf(e, s));
    if (bad) return err(res, 400, 'BadRequest', `Could not find a property named '${bad}'`);
    page = page.map((r) => Object.fromEntries(sel.map((s) => [fieldOf(e, s).name, rv(r, s)])));
  }
  const out = { '@odata.context': `http://${env.host}:${PORT}/data/$metadata#${e.publicCollectionName}`, value: page };
  if (q.get('$count') === 'true') out['@odata.count'] = hits.length;
  if (want > take && skip + take < hits.length) {
    const nq = new URLSearchParams(q); nq.set('$skip', String(skip + take)); if (want !== Infinity) nq.set('$top', String(want - take));
    out['@odata.nextLink'] = `http://${env.host}:${PORT}/data/${e.publicCollectionName}?${nq}`;
  }
  send(res, 200, out);
}

function route(req, res) {
  const hostName = (req.headers.host ?? '').split(':')[0].toLowerCase();
  const env = Object.values(ENVS).find((x) => x.host === hostName);
  if (!env) return err(res, 404, 'unknown_host', 'Unknown host ' + hostName);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = decodeURIComponent(url.pathname);
  const authed = (req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith(SESSION + '='));
  if (path === '/signout') return send(res, 200, 'signed out', 'text/plain', { 'set-cookie': `${SESSION}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly` });
  if (path === '/') {
    const company = (url.searchParams.get('cmp') ?? 'USMF').toUpperCase();
    const mi = (url.searchParams.get('mi') ?? '').replace(/^\w+:/, '') || null;
    return send(res, 200, renderPage({ envName: env.name, envKind: env.kind, company, mi, query: url.searchParams, forms }), 'text/html; charset=utf-8',
      { 'set-cookie': `${SESSION}=${env.key}-session; Path=/; SameSite=Lax; HttpOnly` });
  }
  seen.push(req.method + ' ' + path);
  if (TB.route(path, authed, (c, b) => send(res, c, b), (c, k, m) => err(res, c, k, m), req.headers.host)) return;
  if (!/^\/(data|metadata)\b/i.test(path)) return err(res, 404, 'not_found', path);
  if (!authed) return err(res, 401, 'Unauthorized', 'Sign in required');
  const run = () => {
    if (path === '/data/$metadata') return send(res, 200, metadataXml(), 'application/xml');
    if (/^\/metadata\//i.test(path)) {
      if (env.key === 'dev' && url.searchParams.get('nometa') === '1') return err(res, 404, 'not_found', 'Metadata API disabled');
      if (/^\/Metadata\/DataEntities$/i.test(path)) {
        return send(res, 200, { value: entities.map((e) => ({ Name: e.name, PublicEntityName: e.publicEntityName, PublicCollectionName: e.publicCollectionName, EntitySetName: e.publicCollectionName })) });
      }
      const m = /^\/Metadata\/PublicEntities\('([^']+)'\)$/i.exec(path);
      const e = m && findEntity(m[1]);
      return e ? send(res, 200, { Name: e.publicEntityName, EntitySetName: e.publicCollectionName, Properties: props(e) }) : err(res, 404, 'not_found', path);
    }
    const m = /^\/data\/([^/]+?)(\/\$count)?$/i.exec(path);
    const e = m && entities.find((x) => x.publicCollectionName.toLowerCase() === m[1].toLowerCase());
    if (!e) return err(res, 404, 'not_found', 'Resource not found for the segment ' + (m?.[1] ?? path));
    if (e.forbidden) return err(res, 403, 'Forbidden', 'Access to the entity is denied');
    handleData(e, env, url, res, path);
  };
  env.latency ? setTimeout(run, env.latency) : run();
}

export async function startMock({ port = PORT, bridgePort, quiet = true } = {}) {
  const server = http.createServer((req, res) => { try { route(req, res); } catch (x) { err(res, 500, 'internal', String(x)); } });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const bridge = await startBridge({ port: bridgePort, catalog: toCatalog(catalogFile()), guides: load('guides.json', { stamp: 'none', processes: [] }), entities });
  if (!quiet) console.log(`mock F&O on :${port} (${Object.values(ENVS).map((e) => e.host).join(', ')}), bridge on :${bridge.port} token ${bridge.token}`);
  return { server, bridge, port, stop: () => Promise.all([new Promise((r) => { server.close(r); server.closeAllConnections?.(); }), bridge.stop()]) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await startMock({ quiet: false });
