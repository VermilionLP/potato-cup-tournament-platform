import assert from "node:assert/strict";
import { test } from "node:test";
import { POINTS_PRESETS, cleanTable, currentSeason, placeColor, placeRangeLabel, pointsTableProblem } from "../src/lib/ranking/points.js";

test("presets and labels", () => {
  assert.deepEqual(POINTS_PRESETS[0].table.map((r) => r.points), [100, 60, 35, 10]);
  assert.deepEqual(POINTS_PRESETS.map((p) => p.id), ["weekly", "monthly"]);
  assert.equal(placeRangeLabel({ from: 3, to: 4 }), "第 3-4 名");
  assert.equal(placeRangeLabel({ from: 1, to: 1 }), "第 1 名");
  assert.equal(currentSeason(new Date("2026-12-31T17:00:00Z")), "2027", "Beijing time");
});

test("tables are checked before saving", () => {
  assert.equal(pointsTableProblem(POINTS_PRESETS[1].table, "2026"), "");
  assert.match(pointsTableProblem([], "2026"), /至少/);
  assert.match(pointsTableProblem(POINTS_PRESETS[0].table, "26"), /赛季/);
  assert.match(pointsTableProblem([{ from: "3", to: "2", points: 1 }], "2026"), /范围/);
  assert.match(pointsTableProblem([{ from: 1, to: 4, points: 1 }, { from: 3, to: 3, points: 1 }], "2026"), /重复/);
  assert.deepEqual(cleanTable([{ from: "5", to: "", points: "10" }, { from: "1", to: "1", points: "100" }]), [
    { from: 1, to: 1, points: 100 }, { from: 5, to: 5, points: 10 },
  ]);
});

test("placing colours follow Liquipedia", () => {
  assert.equal(placeColor({ from: 1, to: 1 }), "#c9a800");
  assert.equal(placeColor({ from: 3, to: 4 }), placeColor({ from: 3, to: 3 }));
  assert.notEqual(placeColor({ from: 4, to: 4 }), placeColor({ from: 3, to: 3 }));
  assert.equal(placeColor({ from: 5, to: 8 }), placeColor({ from: 7, to: 8 }));
  assert.equal(placeColor({ from: 9, to: 12 }), placeColor({ from: 13, to: 16 }));
  assert.equal(placeColor(null), "");
});

test("prizes in Golden Eagles sit in the points table", async () => {
  const { POINTS_PRESETS, cleanTable, placeName, pointsTableProblem, prizeRows, prizeTotal } = await import("../src/lib/ranking/points.js");
  const weekly = POINTS_PRESETS[0].table;
  assert.deepEqual(weekly.map((r) => [r.points, r.prize ?? 0]), [[100, 2500], [60, 1000], [35, 150], [10, 0]]);
  assert.equal(prizeTotal(weekly), 2500 + 1000 + 150 * 2);
  assert.deepEqual(prizeRows(weekly).map(placeName), ["冠军", "亚军", "第 3-4 名"]);
  assert.deepEqual(cleanTable([{ from: "1", to: "1", points: "100", prize: "2500" }, { from: 2, to: "", points: 60, prize: "" }]), [{ from: 1, to: 1, points: 100, prize: 2500 }, { from: 2, to: 2, points: 60 }]);
  assert.equal(pointsTableProblem([{ from: 1, to: 1, points: 10, prize: "abc" }], "2026"), "第 1 行的金鹰币不正确");
  assert.equal(pointsTableProblem([{ from: 1, to: 1, points: 10, prize: 2.5 }], "2026"), "第 1 行的金鹰币不正确");
  assert.equal(pointsTableProblem([{ from: 1, to: 1, points: 10, prize: "" }], "2026"), "");
});
