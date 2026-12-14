// WP4 pure parts: catalog search (40,000 names, prefix before substring), export limits, filter operators.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, searchIndex } from '../../src/viewer/catalog-view.js';
import { runExport, EXPORT_LIMITS } from '../../src/viewer/export.js';
import { opsFor, clauseType, chipText, keyClause } from '../../src/viewer/filters.js';
import { clauseText } from '../../src/shared/odata.js';
import { hashPart, withPart, encodeState, decodeState } from '../../src/viewer/hashstate.js';
import { dateTimeText, seenValues } from '../../src/viewer/columns.js';

test('search: prefix hits first, then substring; empty query lists the first 200', () => {
  const ix = buildIndex([
    { kind: 'entity', name: 'VendorsV2Entity', pub: 'VendorsV2', coll: 'VendorsV2' },
    { kind: 'table', name: 'PurchReqTable' }, { kind: 'entity', name: 'XPurchReq', pub: 'XPurchReq' }, { kind: 'table', name: 'PurchTable' },
  ]);
  const r = searchIndex(ix, 'PurchReq');
  assert.deepEqual(r.hits.map((x) => x.name), ['PurchReqTable', 'XPurchReq']);
  assert.equal(r.total, 2);
  assert.equal(searchIndex(ix, '').hits.length, 4);
  assert.equal(searchIndex(ix, 'nothing').total, 0);
});

test('search: 40,000 names answer in under 30 ms per keystroke', () => {
  const items = Array.from({ length: 40000 }, (_, i) => ({ kind: i % 3 ? 'table' : 'entity', name: `Name${i}Table${i % 97}`, pub: `Public${i}`, coll: `Coll${i}` }));
  const ix = buildIndex(items);
  searchIndex(ix, 'warm');
  const times = [];
  for (const q of ['n', 'na', 'name1', 'table9', 'zz']) { const t0 = performance.now(); searchIndex(ix, q); times.push(performance.now() - t0); }
  assert.ok(Math.max(...times) < 30, `slowest ${Math.max(...times).toFixed(1)} ms`);
});

const fakePages = (total, perPage) => async (_env, query) => {
  const top = Number(/\$top=(\d+)/.exec(query)[1]), skip = Number(/\$skip=(\d+)/.exec(query)?.[1] || 0);
  const n = Math.max(0, Math.min(top, perPage, total - skip));
  return { rows: Array.from({ length: n }, (_, i) => ({ A: skip + i })), more: n >= Math.min(top, perPage) };
};
const q = (top, skip) => `/data/X?$top=${top}&$skip=${skip}`;

test('export: stops at the row limit with the count written; never asks for more than the limit', async () => {
  const seen = [];
  const pageFn = async (e, query, o) => { seen.push(query); return fakePages(1e9, 1000)(e, query, o); };
  const r = await runExport({ env: {}, query: q, columns: [{ name: 'A' }], pageFn });
  assert.equal(r.stopped, 'rows');
  assert.equal(r.rows, EXPORT_LIMITS.rows);
  assert.equal(seen.length, 100);
  assert.ok(r.blob.size > 0);
});

test('export: stops at the byte limit; done when the data ends; cancel returns no file', async () => {
  const big = await runExport({ env: {}, query: q, columns: [{ name: 'A' }], pageFn: fakePages(1e6, 1000), limits: { rows: 1e6, bytes: 5000, page: 1000 } });
  assert.equal(big.stopped, 'bytes');
  assert.ok(big.bytes >= 5000 && big.rows < 1e6);
  const done = await runExport({ env: {}, query: q, columns: [{ name: 'A' }], pageFn: fakePages(2500, 1000) });
  assert.deepEqual([done.stopped, done.rows], ['done', 2500]);
  const ctl = new AbortController();
  const pageFn = async (e, query, o) => { ctl.abort(); const err = new Error('aborted'); err.name = 'AbortError'; throw err; };
  const c = await runExport({ env: {}, query: q, columns: [{ name: 'A' }], signal: ctl.signal, pageFn });
  assert.deepEqual([c.stopped, c.blob], ['cancel', null]);
});

test('filters: operators follow the field type; enums use their enum type name', () => {
  assert.deepEqual(opsFor({ type: 'Edm.String' }), ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'contains']);
  assert.deepEqual(opsFor({ type: 'Edm.Int32' }), ['eq', 'ne', 'gt', 'ge', 'lt', 'le']);
  assert.deepEqual(opsFor({ type: 'Microsoft.Dynamics.DataEntities.S', enumType: 'S' }), ['eq', 'ne']);
  assert.equal(clauseType({ type: 'Microsoft.Dynamics.DataEntities.S', enumType: 'S' }), 'S');
  assert.equal(chipText({ field: 'A', op: 'ge', value: '5' }), 'A >= 5');
});

test('search: every typed word counts, plurals and labels too; an entity is found by its main table', () => {
  const e = (name, coll, extra = {}) => ({ kind: 'entity', name, pub: name, coll, ...extra });
  const ix = buildIndex([
    e('PurchaseRequisitionLineV2Entity', 'PurchaseRequisitionLinesV2', { table: 'PurchReqLine' }),
    e('PurchaseRequisitionHeaderV2Entity', 'PurchaseRequisitionHeadersV2'),
    e('ReleasedProductsV2Entity', 'ReleasedProductsV2', { label: 'Item master', table: 'InventTable' }),
  ]);
  const names = (q) => searchIndex(ix, q).hits.map((x) => x.name);
  for (const q of ['purchase requisition lines', 'requisition line', 'PurchReqLine']) assert.deepEqual(names(q), ['PurchaseRequisitionLineV2Entity'], q);
  for (const q of ['released product', 'item master', 'inventtable']) assert.deepEqual(names(q), ['ReleasedProductsV2Entity'], q);
  assert.deepEqual(names('VendTable'), []);
});

test('columns: date-times read short without losing seconds', () => {
  assert.equal(dateTimeText('2026-01-05T00:00:00.000Z'), '2026-01-05 00:00Z');
  assert.equal(dateTimeText('2026-01-05T06:13:45Z'), '2026-01-05 06:13:45Z');
  assert.equal(dateTimeText(null), null);
  assert.deepEqual(seenValues([{ S: 'B' }, { S: 'A' }, { S: 'B' }, { S: null }], 'S'), ['A', 'B']);
});

test('filters: a picked day on a date-time field is the whole UTC day, across month and year ends', () => {
  const t = (op, value, type = 'Edm.DateTimeOffset') => clauseText({ field: 'D', op, value, type });
  assert.equal(t('ge', '2026-03-01'), 'D ge 2026-03-01T00:00:00Z');
  assert.equal(t('lt', '2026-03-01'), 'D lt 2026-03-01T00:00:00Z');
  assert.equal(t('le', '2026-02-28'), 'D lt 2026-03-01T00:00:00Z');
  assert.equal(t('gt', '2026-12-31'), 'D ge 2027-01-01T00:00:00Z');
  assert.equal(t('le', '2028-02-28'), 'D lt 2028-02-29T00:00:00Z');
  assert.equal(t('eq', '2026-04-30'), 'D ge 2026-04-30T00:00:00Z and D lt 2026-05-01T00:00:00Z');
  assert.throws(() => t('ne', '2026-04-30'));
  assert.throws(() => t('le', '2026-02-30'));
  assert.equal(t('le', '2026-03-01', 'Edm.Date'), 'D le 2026-03-01');
  assert.ok(!opsFor({ type: 'Edm.DateTimeOffset' }).includes('ne'));
  assert.equal(chipText({ field: 'D', op: 'le', value: '2026-03-01', type: 'Edm.DateTimeOffset' }), 'D <= 2026-03-01 (UTC)');
});

test('hash: filters and sort round-trip; unknown fields, operators and values are ignored', () => {
  const fields = [{ name: 'Name', type: 'Edm.String' }, { name: 'D', type: 'Edm.DateTimeOffset' }, { name: 'N', type: 'Edm.Int32' }];
  const state = { filters: [{ field: 'Name', op: 'contains', value: "a,b&c=d.e'#% f", type: 'Edm.String' }, { field: 'D', op: 'le', value: '2026-03-01', type: 'Edm.DateTimeOffset' }], sort: { field: 'N', dir: 'desc' } };
  const hash = withPart('#env=e&entity=X&f=old&cols=A', encodeState(state));
  assert.match(hash, /^#env=e&entity=X&cols=A&f=[^&]+&s=N\.desc$/);
  assert.deepEqual(decodeState(hash, fields), state);
  assert.equal(hashPart(hash, ['cols']), 'cols=A');
  const bad = '#f=Nope.eq.1,N.eq.1%20or%201,N.contains.1,N.xx.1,D.ne.2026-01-01,Name.eq.%E0%A4%A,Name.eq.,N.ge.5&s=Nope.asc';
  assert.deepEqual(decodeState(bad, fields), { filters: [{ field: 'N', op: 'ge', value: '5', type: 'Edm.Int32' }], sort: null });
  assert.equal(decodeState('#s=N.asc.x', fields).sort, null);
});

test('keyClause: text key first, then a key the value is valid for; never the company', () => {
  const co = { name: 'dataAreaId', type: 'Edm.String', key: true }, line = { name: 'LineNumber', type: 'Edm.Int32', key: true }, po = { name: 'PO', type: 'Edm.String', key: true };
  assert.deepEqual(keyClause([co, line, po], '12'), { field: 'PO', op: 'eq', value: '12', type: 'Edm.String' });
  assert.equal(keyClause([co, line], '12').field, 'LineNumber');
  assert.equal(keyClause([co, line], 'abc'), null);
  assert.equal(keyClause([co], 'USMF'), null);
  assert.equal(clauseText(keyClause([po], "O'Neil")), "PO eq 'O''Neil'");
});
