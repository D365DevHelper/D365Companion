// Entity metadata (plan 1.2 decision 8, section 6). Fast path: /Metadata/DataEntities and /Metadata/PublicEntities('X').
// Guaranteed path: stream /data/$metadata through scanMetadata(), a tag scanner over a sliding buffer that keeps only
// EntityType, Key/PropertyRef, Property, EntitySet and EnumType/Member. The document is never held in memory.
import { ODataError, request, resolveUrl } from "./odata.js";

const ENTITIES = "/Metadata/DataEntities";
const entityPath = (name) => `/Metadata/PublicEntities('${encodeURIComponent(String(name).replace(/'/g, "''"))}')`;
const TAG = /<([?!]?)(\/?)([^\s>\/]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/y;
const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENT = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
const unesc = (s) => (s.includes("&") ? s.replace(/&(amp|lt|gt|quot|apos);/g, (m) => ENT[m]) : s);

function attrs(s) {
  const out = {};
  ATTR.lastIndex = 0;
  for (let m; (m = ATTR.exec(s)); ) out[m[1]] = unesc(m[2] ?? m[3]);
  return out;
}
const local = (n) => n.slice(n.lastIndexOf(".") + 1);
const enumOf = (type) => (type && !type.startsWith("Edm.") && !type.startsWith("Collection(") ? local(type) : "");
const field = (name, type, key, mandatory) => ({ name, type, enumType: enumOf(type), key: !!key, mandatory: !!mandatory });

/**
 * scanMetadata(reader, { wanted, onProgress, signal }) -> { entities: [{ publicEntityName, publicCollectionName, fields? }], enums: { Name: [members] } }.
 * reader: anything with read() -> {value: Uint8Array|string, done} (a ReadableStream reader). `wanted`: array of entity type
 * names whose Property elements are kept (lower-case compared); without it no properties are kept (listing only).
 */
export async function scanMetadata(reader, { wanted = null, onProgress, signal } = {}) {
  const want = wanted ? new Set(wanted.map((w) => String(w).toLowerCase())) : null;
  const dec = new TextDecoder("utf-8");
  const types = [], sets = new Map(), enums = {};
  let buf = "", cur = null, curEnum = null, inKey = false, bytes = 0;
  const open = (tag, raw, selfClose) => {
    if (tag === "EntityType") {
      const a = attrs(raw);
      cur = { name: a.Name, fields: want?.has(String(a.Name).toLowerCase()) ? [] : null, keys: new Set() };
      types.push(cur);
      if (selfClose) cur = null;
    } else if (cur && tag === "Key") inKey = !selfClose;
    else if (cur && inKey && tag === "PropertyRef") cur.keys.add(attrs(raw).Name);
    else if (cur?.fields && tag === "Property") { const a = attrs(raw); cur.fields.push(field(a.Name, a.Type, false, a.Nullable === "false")); }
    else if (tag === "EntitySet") { const a = attrs(raw); sets.set(local(a.EntityType ?? ""), a.Name); }
    else if (tag === "EnumType") { curEnum = (enums[attrs(raw).Name] = []); if (selfClose) curEnum = null; }
    else if (curEnum && tag === "Member") curEnum.push(attrs(raw).Name);
  };
  const close = (tag) => {
    if (tag === "EntityType") cur = null;
    else if (tag === "Key") inKey = false;
    else if (tag === "EnumType") curEnum = null;
  };
  for (;;) {
    if (signal?.aborted) { try { await reader.cancel?.(); } catch { /* already closed */ } throw new DOMException("Aborted", "AbortError"); }
    const { value, done } = await reader.read();
    if (value) { bytes += value.length ?? value.byteLength; buf += typeof value === "string" ? value : dec.decode(value, { stream: !done }); }
    let pos = 0;
    for (;;) {
      const lt = buf.indexOf("<", pos);
      if (lt < 0) { pos = buf.length; break; }
      if (buf.startsWith("<!--", lt)) { const e = buf.indexOf("-->", lt); if (e < 0) { pos = lt; break; } pos = e + 3; continue; }
      if (buf.startsWith("<![CDATA[", lt)) { const e = buf.indexOf("]]>", lt); if (e < 0) { pos = lt; break; } pos = e + 3; continue; }
      TAG.lastIndex = lt;
      const m = TAG.exec(buf);
      if (!m) { pos = lt; break; } // tag not complete yet: keep from here, read more
      pos = TAG.lastIndex;
      if (m[1] === "?" || m[1] === "!") continue;
      const tag = local(m[3]);
      if (m[2]) close(tag);
      else { open(tag, m[4], !!m[5]); if (m[5]) close(tag); }
    }
    buf = buf.slice(pos);
    if (buf.length > 4_000_000) buf = ""; // a single 4 MB "tag" is not metadata; do not let the buffer grow without bound
    onProgress?.(bytes);
    if (done) break;
  }
  const entities = types.map((t) => {
    const e = { publicEntityName: t.name, publicCollectionName: sets.get(t.name) ?? "" };
    if (t.fields) e.fields = t.fields.map((f) => ({ ...f, key: t.keys.has(f.name) }));
    return e;
  }).filter((e) => e.publicCollectionName);
  return { entities, enums };
}

async function scanUrl(env, wanted, { signal, onProgress, fetchImpl } = {}) {
  const url = resolveUrl(env, "/data/$metadata");
  const res = await request(env, url, { signal, fetchImpl, accept: "application/xml" });
  const reader = res.body.getReader();
  return scanMetadata(reader, { wanted, signal, onProgress });
}

/** listEntities(env, opts) -> [{ name, publicEntityName, publicCollectionName }], sorted by public collection name. */
export async function listEntities(env, opts = {}) {
  try {
    const body = await (await request(env, resolveUrl(env, ENTITIES), opts)).json();
    const list = (body.value ?? [])
      .filter((e) => e.PublicCollectionName)
      .map((e) => ({ name: e.Name, publicEntityName: e.PublicEntityName, publicCollectionName: e.PublicCollectionName }));
    if (list.length) return list.sort(byCollection);
  } catch (e) { if (isFatal(e)) throw e; }
  const { entities } = await scanUrl(env, null, opts);
  return entities.map((e) => ({ name: e.publicEntityName, publicEntityName: e.publicEntityName, publicCollectionName: e.publicCollectionName })).sort(byCollection);
}
const byCollection = (a, b) => a.publicCollectionName.localeCompare(b.publicCollectionName);
// signed out, offline and cancel cannot be cured by the other path
const isFatal = (e) => e?.name === "AbortError" || (e instanceof ODataError && (e.kind === "signed_out" || e.kind === "network"));

/**
 * entityFields(env, entity) -> { name, publicEntityName, publicCollectionName, fields: [{ name, type, enumType, key, mandatory }] }.
 * `entity`: a listEntities item or a public entity name.
 */
export async function entityFields(env, entity, opts = {}) {
  const item = typeof entity === "string" ? { name: entity, publicEntityName: entity, publicCollectionName: "" } : entity;
  try {
    const body = await (await request(env, resolveUrl(env, entityPath(item.publicEntityName)), opts)).json();
    const props = body.Properties ?? [];
    if (props.length) {
      return {
        name: item.name ?? body.Name, publicEntityName: body.Name ?? item.publicEntityName,
        publicCollectionName: body.EntitySetName ?? item.publicCollectionName,
        fields: props.map((p) => field(p.Name, p.TypeName ?? p.Type, p.IsKey, p.IsMandatory)),
      };
    }
  } catch (e) { if (isFatal(e)) throw e; }
  const { entities } = await scanUrl(env, [item.publicEntityName], opts);
  const hit = entities.find((e) => e.publicEntityName.toLowerCase() === String(item.publicEntityName).toLowerCase());
  if (!hit?.fields) throw new ODataError("server", `Entity ${item.publicEntityName} was not found in $metadata`);
  return { name: item.name ?? hit.publicEntityName, publicEntityName: hit.publicEntityName, publicCollectionName: hit.publicCollectionName, fields: hit.fields };
}
