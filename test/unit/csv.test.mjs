import { test } from "node:test";
import assert from "node:assert/strict";
import { toCsv, csvCell, csvHeader, csvChunk, csvBlob, copyTsv, csvFileName, BOM } from "../../src/shared/csv.js";

const cols = [{ name: "A", label: "Alpha" }, "B"];

test("RFC 4180: quoting, doubled quotes, embedded CR/LF, CRLF lines, BOM", () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("l1\nl2"), '"l1\nl2"');
  assert.equal(csvCell("l1\r\nl2"), '"l1\r\nl2"');
  assert.equal(csvCell("plain"), "plain");
  const out = toCsv([{ A: 1, B: "x,y" }, { A: null, B: undefined }], cols);
  assert.equal(out, `${BOM}Alpha,B\r\n1,"x,y"\r\n,\r\n`);
  assert.equal(out.charCodeAt(0), 0xfeff);
});

test("formula injection: string cells starting = + - @ get a leading quote", () => {
  for (const v of ["=1+1", "+1", "-1", "@SUM(A1)", "=cmd|' /C calc'!A0", "\t=1", "\r=1"]) assert.ok(csvCell(v).replace(/^"/, "").startsWith("'"), JSON.stringify(v));
  assert.equal(csvCell(-5), "-5", "real numbers are untouched");
  assert.equal(csvCell("a=b"), "a=b");
  assert.equal(csvCell("'=1"), "'=1");
  assert.equal(csvCell("=\"x\""), `"'=""x"""`);
  assert.equal(csvHeader(["=evil"]), "'=evil\r\n");
});

test("values: booleans, objects, dates", () => {
  assert.equal(csvCell(true), "true");
  assert.equal(csvCell({ a: 1 }), '"{""a"":1}"');
  assert.equal(csvCell(new Date("2026-02-28T00:00:00Z")), "2026-02-28T00:00:00.000Z");
});

test("streaming parts equal the one-shot text; Blob starts with the BOM", async () => {
  const rows = [{ A: "x", B: 1 }, { A: "y", B: 2 }];
  const whole = toCsv(rows, cols);
  const blob = csvBlob([csvHeader(cols), csvChunk(rows.slice(0, 1), cols), csvChunk(rows.slice(1), cols)]);
  assert.equal(await blob.text(), whole.slice(1)); // Blob.text() strips the BOM when decoding
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(blob.type, "text/csv;charset=utf-8");
});

test("copyTsv: tabs, header, tab/newline/quote cells quoted, injection guarded", () => {
  const rows = [{ A: "a\tb", B: 'q"t' }, { A: "=1", B: "multi\nline" }, { A: 5, B: null }];
  assert.equal(copyTsv(rows, cols), 'Alpha\tB\n"a\tb"\t"q""t"\n\'=1\t"multi\nline"\n5\t');
  assert.equal(copyTsv(rows.slice(2), cols, { header: false }), "5\t");
  assert.equal(copyTsv([], cols), "Alpha\tB");
});

test("csvFileName: env-collection-yyyymmdd-hhmm.csv, safe characters", () => {
  assert.equal(csvFileName("UAT", "PurchReqs", new Date(2026, 1, 8, 9, 5)), "UAT-PurchReqs-20260208-0905.csv");
  assert.equal(csvFileName("my env/1", "a:b", new Date(2026, 11, 31, 23, 59)), "my_env_1-a_b-20261231-2359.csv");
});
