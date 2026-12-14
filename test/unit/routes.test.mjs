import test from "node:test";
import assert from "node:assert/strict";
import { flatten, findNode, findParent, addNode, removeNode, moveNode, shiftNode, neighbour, newFolder, newRoute, applyOverride, isAvailable, envsFor, pruneEnv } from "../../src/shared/routes.js";
import { ENVS, sampleDoc } from "./fixtures.mjs";

test("flatten returns routes with folder paths (any depth)", () => {
  const f = flatten(sampleDoc().routes);
  assert.deepEqual(f.map((x) => [x.route.id, x.path.join("/")]),
    [["r1", "Procurement/Purchase requisitions"], ["r2", "Procurement/Purchase requisitions"], ["r3", "Procurement"]]);
});
test("find, add, remove", () => {
  const root = sampleDoc().routes;
  assert.equal(findNode(root, "r2").name, "PurchReqTable");
  assert.equal(findParent(root, "r2").parent.id, "f2");
  const n = addNode(root, "f1", newRoute("New", { kind: "form", name: "F" }), 0);
  assert.equal(findParent(root, n.id).index, 0);
  assert.equal(removeNode(root, n.id).id, n.id);
  assert.equal(findNode(root, n.id), null);
  assert.throws(() => addNode(root, "r1", newFolder("x")));
});
test("moveNode moves, and refuses to move a folder into its own subtree", () => {
  const root = sampleDoc().routes;
  assert.ok(moveNode(root, "r3", "f2"));
  assert.equal(findParent(root, "r3").parent.id, "f2");
  assert.ok(!moveNode(root, "f1", "f2"));
  assert.ok(!moveNode(root, "f1", "f1"));
  assert.ok(moveNode(root, "f2", null, 0));
  assert.equal(root.children[0].id, "f2");
});
test("overrides and availability: onlyEnvs, hidden", () => {
  const r = sampleDoc().routes.children[0].children[0].children[0];
  assert.equal(applyOverride(r, "e-prod").target.name, "PurchReqTableListPageV2");
  assert.equal(applyOverride(r, "e-uat"), r);
  assert.ok(!isAvailable(r, "e-dev") && isAvailable(r, "e-uat"));
  assert.deepEqual(envsFor(r, [...ENVS].reverse()).map((e) => e.id), ["e-uat", "e-prod"]);
  assert.deepEqual(envsFor({ onlyEnvs: ["e-dev"], overrides: {} }, ENVS).map((e) => e.id), ["e-dev"]);
});
test("pruneEnv removes env references", () => {
  const root = sampleDoc().routes;
  findNode(root, "r2").onlyEnvs = ["e-dev"];
  findNode(root, "r3").onlyEnvs = ["e-dev", "e-uat"];
  pruneEnv(root, "e-dev");
  assert.deepEqual(findNode(root, "r3").onlyEnvs, ["e-uat"]);
  const r2 = findNode(root, "r2");
  assert.deepEqual(envsFor(r2, ENVS.filter((e) => e.id !== "e-dev")), [], "a link limited to the removed env opens nowhere, not everywhere");
  assert.equal(findNode(root, "r1").overrides["e-dev"], undefined);
});

test("shiftNode swaps within the same kind of sibling and stops at the ends", () => {
  const root = newFolder("", [newRoute("a", {}), newFolder("X", [newRoute("x", {})]), newRoute("b", {}), newFolder("empty"), newFolder("Y", [newRoute("y", {})])]);
  const [a, x, b, , y] = root.children;
  const names = () => root.children.map((c) => c.name);
  assert.equal(neighbour(root, a.id, -1), -1);
  assert.equal(neighbour(root, b.id, 1), -1);
  assert.equal(shiftNode(root, b.id, -1), true);
  assert.deepEqual(names(), ["b", "X", "a", "empty", "Y"]);
  assert.equal(shiftNode(root, y.id, -1), true, "a folder with no links is skipped");
  assert.deepEqual(names(), ["b", "Y", "a", "empty", "X"]);
  assert.equal(shiftNode(root, x.id, 1), false);
});
