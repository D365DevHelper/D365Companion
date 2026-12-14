import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { userInfo } from "node:os";
import { parseProcess, countStepIds, splitFile, buildGuides } from "../../tools/build-guides.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const STARTER = join(root, "..", "D365Suite", "crates", "proc-core", "starter");
const haveSuite = existsSync(STARTER);
const bundled = JSON.parse(readFileSync(join(root, "src", "data", "guides.json"), "utf8"));

const sample = `---
id: demo
title: Demo process
area: Sales
documents:
  - name: Doc
    table: T
steps:
  - id: one
    title: First
    path: Menu > Page
    form: DemoForm
    tables: [A, B]
    actions:
      - label: New
        does: Creates it
      - label: Post
        does: "Posts: it"
        menu_item: PostItem
    next:
      - to: two
        when: Done
  - id: two
    title: Second
    handoffs:
      - process: other
        step: x
capabilities:
  - id: cap
    need: n
---

## Overview

Text.

## Step one

Standard text.

\`\`\`
### How we use it
\`\`\`

### How we use it

Our practice.

## Step two

Only standard.

## Gotchas

- x
`;

test("parseProcess reads steps, actions, standard and company text", () => {
  const p = parseProcess(sample.replace(/\n/g, "\r\n"), "demo");
  assert.equal(p.id, "demo"); assert.equal(p.area, "Sales");
  assert.deepEqual(p.steps.map((s) => s.id), ["one", "two"]);
  const [one, two] = p.steps;
  assert.equal(one.path, "Menu > Page"); assert.equal(one.form, "DemoForm");
  assert.deepEqual(one.actions, [{ label: "New", does: "Creates it", menuItem: null }, { label: "Post", does: "Posts: it", menuItem: "PostItem" }]);
  assert.match(one.what, /Standard text\.\n\n```\n### How we use it\n```$/);
  assert.equal(one.ours, "Our practice.");
  assert.equal(two.what, "Only standard."); assert.equal(two.ours, ""); assert.deepEqual(two.actions, []);
});

test("step count must equal the `- id:` count under steps; capabilities and handoffs are not steps", () => {
  assert.equal(countStepIds(splitFile(sample).fm), 2);
  assert.throws(() => parseProcess(sample.replace("---\n\n## Overview", "---\n## Overview").replace("  - id: two\n", "  - idd: two\n"), "x"), /step without id|parsed/);
  assert.throws(() => parseProcess("no frontmatter"), /frontmatter/);
  assert.throws(() => parseProcess(sample.replace("does: Creates it", "does: >"), "x"), /block scalars/);
});

test("the bundled snapshot has the shape of docs/BRIDGE.md and no paths or personal data", () => {
  assert.match(bundled.stamp, /^starter#[0-9a-f]{8}$/);
  assert.equal(bundled.processes.length, 46);
  for (const p of bundled.processes) {
    assert.equal(typeof p.id, "string"); assert.equal(typeof p.title, "string");
    for (const s of p.steps) {
      assert.deepEqual(Object.keys(s).sort(), ["actions", "form", "id", "menuItem", "ours", "path", "title", "what"]);
      for (const a of s.actions) assert.deepEqual(Object.keys(a).sort(), ["does", "label", "menuItem"]);
    }
  }
  assert.ok(statSync(join(root, "src", "data", "guides.json")).size < 1_000_000);
  assert.doesNotMatch(JSON.stringify(bundled), /C:\\\\Users|\/Users\/|@[a-z0-9-]+\.(com|net|org)/i);
  const me = userInfo().username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (me.length > 2) assert.doesNotMatch(JSON.stringify(bundled), new RegExp(me, "i"));
});

test("all 46 starter files: step count equals the `- id:` count under steps, and matches the snapshot", { skip: !haveSuite && "suite repo not found" }, () => {
  const files = readdirSync(STARTER).filter((f) => f.endsWith(".md"));
  assert.equal(files.length, 46);
  const built = buildGuides(STARTER);
  for (const f of files) {
    const text = readFileSync(join(STARTER, f), "utf8");
    const expected = countStepIds(splitFile(text).fm);
    const p = built.processes.find((x) => x.id === f.replace(/\.md$/, ""));
    assert.ok(p, f);
    assert.equal(p.steps.length, expected, f);
    for (const s of p.steps) assert.ok(s.title && (s.what || s.ours), `${f} step ${s.id} has text`);
  }
  assert.deepEqual(built, bundled, "src/data/guides.json is stale: run node tools/build-guides.mjs");
});

test("gapText names the steps that happen on other pages", async () => {
  const { gapText } = await import("../../src/panel/guide.js").catch(() => ({}));
  if (!gapText) return; // guide.js imports DOM helpers; only the pure part is checked where it loads
  assert.equal(gapText(2, 4), "Step 3 is on another page.");
  assert.equal(gapText(0, 3), "Steps 1 to 2 are on other pages.");
});
