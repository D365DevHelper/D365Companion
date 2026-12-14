// node tools/build-guides.mjs [<starter dir>] [<out file>]
// Reads the suite's starter process files (read-only) and writes src/data/guides.json in the `Guides` shape of docs/BRIDGE.md.
// Default input: ../D365Suite/crates/proc-core/starter. Nothing is written outside <out file>; paths and dates are not stored.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const scalar = (raw, where) => {
  const v = raw.trim();
  if (/^[>|][+-]?$/.test(v)) throw new Error(`${where}: block scalars are not supported`);
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) return v.slice(1, -1);
  return v;
};
const kv = (line) => { const m = /^(\s*)(?:- )?([A-Za-z_]+):(?:\s+(.*))?$/.exec(line); return m ? { key: m[2], value: m[3] ?? "" } : null; };

/** Split "---\nfrontmatter\n---\nbody" (CRLF tolerated) -> { fm: string[], body: string[] }. */
export function splitFile(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0].trim() !== "---") throw new Error("no frontmatter");
  const end = lines.indexOf("---", 1);
  if (end < 0) throw new Error("frontmatter is not closed");
  return { fm: lines.slice(1, end), body: lines.slice(end + 1) };
}

/** Number of `- id:` entries directly under the top-level `steps:` key (independent of the parser below). */
export function countStepIds(fm) {
  let inSteps = false, n = 0;
  for (const l of fm) {
    if (/^[A-Za-z_]+:/.test(l)) inSteps = l.startsWith("steps:");
    else if (inSteps && /^ {2}- id:/.test(l)) n++;
  }
  return n;
}

function parseFrontmatter(fm, where) {
  const top = {}, steps = [];
  let inSteps = false, step = null, sub = null, action = null;
  for (const l of fm) {
    if (!l.trim() || l.trim().startsWith("#")) continue;
    if (/^[A-Za-z_]+:/.test(l)) {
      inSteps = l.startsWith("steps:"); step = sub = action = null;
      const p = kv(l); if (p && p.value) top[p.key] = scalar(p.value, where);
      continue;
    }
    if (!inSteps) continue;
    if (/^ {2}- /.test(l)) {
      const p = kv(l); if (p?.key !== "id") throw new Error(`${where}: step without id: ${l}`);
      step = { id: scalar(p.value, where), title: "", path: null, form: null, menuItem: null, what: "", ours: "", actions: [] };
      steps.push(step); sub = action = null; continue;
    }
    if (!step) continue;
    const p = kv(l);
    if (/^ {4}[A-Za-z_]/.test(l)) {
      sub = p?.key ?? null; action = null;
      if (!p || !p.value) continue;
      if (p.key === "title") step.title = scalar(p.value, where);
      else if (p.key === "path") step.path = scalar(p.value, where);
      else if (p.key === "form") step.form = scalar(p.value, where);
      else if (p.key === "menu_item") step.menuItem = scalar(p.value, where);
    } else if (sub === "actions" && p) {
      if (/^ {6}- /.test(l)) { action = { label: "", does: "", menuItem: null }; step.actions.push(action); }
      if (!action) continue;
      if (p.key === "label") action.label = scalar(p.value, where);
      else if (p.key === "does") action.does = scalar(p.value, where);
      else if (p.key === "menu_item") action.menuItem = scalar(p.value, where);
    }
  }
  return { top, steps };
}

/** "## Step <id>" sections of the body -> Map id -> { what, ours } (company note starts at "### How we use it"). */
function sections(body) {
  const out = new Map();
  let cur = null, fence = false;
  for (const l of body) {
    if (/^```/.test(l)) fence = !fence;
    const h = !fence && /^## (.+?)\s*$/.exec(l);
    if (h) { cur = /^Step (.+)$/.exec(h[1]) ? { id: /^Step (.+)$/.exec(h[1])[1].trim(), lines: [] } : null; if (cur) out.set(cur.id, cur.lines); continue; }
    cur?.lines.push(l);
  }
  const split = (lines) => {
    let f = false, at = -1;
    lines.forEach((l, i) => { if (/^```/.test(l)) f = !f; if (!f && at < 0 && /^### How we use it\s*$/.test(l)) at = i; });
    const join2 = (a) => a.join("\n").trim();
    return at < 0 ? { what: join2(lines), ours: "" } : { what: join2(lines.slice(0, at)), ours: join2(lines.slice(at + 1)) };
  };
  return new Map([...out].map(([id, lines]) => [id, split(lines)]));
}

/** One starter file -> { id, title, area, steps }. Throws when the step count does not match the `- id:` count. */
export function parseProcess(text, where = "file") {
  const { fm, body } = splitFile(text);
  const { top, steps } = parseFrontmatter(fm, where);
  if (!top.id) throw new Error(`${where}: no id`);
  const expected = countStepIds(fm);
  if (steps.length !== expected) throw new Error(`${where}: parsed ${steps.length} steps, file has ${expected}`);
  const secs = sections(body);
  for (const s of steps) Object.assign(s, secs.get(s.id) ?? {});
  return { id: top.id, title: top.title || top.id, area: top.area || null, steps };
}

export function buildGuides(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  const processes = files.map((f) => parseProcess(readFileSync(join(dir, f), "utf8"), f));
  const hash = createHash("sha256").update(JSON.stringify(processes)).digest("hex").slice(0, 8);
  return { stamp: `starter#${hash}`, processes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = resolve(process.argv[2] ?? join(root, "..", "D365Suite", "crates", "proc-core", "starter"));
  const out = resolve(process.argv[3] ?? join(root, "src", "data", "guides.json"));
  const g = buildGuides(dir);
  writeFileSync(out, JSON.stringify(g) + "\n");
  console.log(`${g.processes.length} processes, ${g.processes.reduce((n, p) => n + p.steps.length, 0)} steps -> ${out}`);
}
