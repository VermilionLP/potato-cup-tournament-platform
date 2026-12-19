import assert from "node:assert/strict";
import { test } from "node:test";
import { areaStyle, boxOf, checkText, headingTo, linePath, paramRows, sizeChange, sizeFields, triggerKey } from "#lib/vehicles/mission-editor.js";

test("areas are coloured by team (spawns) or role", () => {
  assert.equal(areaStyle({ role: "spawn", team: 1 }).label, "A 队");
  assert.equal(areaStyle({ role: "spawn", team: null }).label, "出生点");
  assert.equal(areaStyle({ role: "border" }).label, "出界边界");
  assert.equal(areaStyle({ role: "nonsense" }).label, "其他区域");
});

test("size fields and changes keep spheres round and cylinders circular", () => {
  assert.deepEqual(sizeFields("Sphere").map(([k]) => k), ["rx"]);
  assert.deepEqual(sizeFields("Box").map(([k]) => k), ["rx", "rz", "ry"]);
  assert.deepEqual(sizeChange("Sphere", "rx", 50), { rx: 50, ry: 50, rz: 50 });
  assert.deepEqual(sizeChange("Cylinder", "rx", 50), { rx: 50, rz: 50 });
  assert.deepEqual(sizeChange("Cylinder", "ry", 900), { ry: 900 });
  assert.deepEqual(sizeChange("Box", "rz", 10), { rz: 10 });
});

test("the view box holds every object with a margin, square, at least `min` wide", () => {
  const [x0, z0, x1, z1] = boxOf([{ x: 0, z: 0, rx: 100, rz: 100 }, { x: 5000, z: 0, rx: 0, rz: 0 }], { margin: 0 });
  assert.deepEqual([x0, x1], [-100, 5000]);
  assert.equal(z1 - z0, 5100);
  assert.deepEqual(boxOf([], { min: 1000 }), [-500, -500, 500, 500]);
});

test("headings are compass degrees; lines become map paths (x, -z)", () => {
  assert.equal(headingTo({ x: 0, z: 0 }, { x: 0, z: 10 }), 0);
  assert.equal(headingTo({ x: 0, z: 0 }, { x: 10, z: 0 }), 90);
  assert.equal(headingTo({ x: 0, z: 0 }, { x: -10, z: 0 }), 270);
  assert.equal(linePath([[0, 1, 2, 0], [0, 3.4, -4, 0]]), "M1,-2L3,4");
});

test("checks are put in words; parameters group repeated keys", () => {
  assert.match(checkText({ code: "respawn-screen-wait", trigger: "round_01_end", seconds: 0 }), /round_01_end.*只等了 0 秒/);
  assert.match(checkText({ code: "missing-trigger", trigger: "a", name: "b" }), /「b」不存在/);
  const rows = paramRows([{ key: "target", value: "a" }, { key: "target", value: "b" }, { key: "team", value: "A" }]);
  assert.deepEqual(rows.map((r) => [r.key, r.values.length]), [["target", 2], ["team", 1]]);
  assert.equal(triggerKey({ path: ["x", "y"], name: "z" }), "x/y/z");
});
