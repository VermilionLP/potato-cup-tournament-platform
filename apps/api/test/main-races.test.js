import assert from "node:assert/strict";
import { test } from "node:test";

import { alternateRaces } from "../lib/main-races.js";

const ratings = [
  { race: "P", rating: 3065, games: 16 },
  { race: "T", rating: 3266, games: 27 },
  { race: "Z", rating: 3080, games: 7 },
];

test("an off-race counts when it has a real sample and close rating", () => {
  // Buqun: main P, but T is stronger and Z is within the gap.
  assert.deepEqual(alternateRaces("P", ratings), ["T", "Z"]);
});

test("a thin or weak off-race is not something a player can switch to", () => {
  const thin = [
    { race: "P", rating: 3100, games: 20 },
    { race: "T", rating: 3090, games: 1 },
  ];
  assert.deepEqual(alternateRaces("P", thin), [], "one game is not a race");

  const weak = [
    { race: "P", rating: 3100, games: 20 },
    { race: "Z", rating: 2900, games: 12 },
  ];
  assert.deepEqual(alternateRaces("P", weak), [], "200 points below is a handicap");

  assert.deepEqual(alternateRaces("P", []), []);
  assert.deepEqual(alternateRaces(null, ratings), []);
});

test("the gap and the minimum sample are configurable", () => {
  const aroundMain = [
    { race: "P", rating: 3100, games: 20 },
    { race: "T", rating: 3000, games: 10 },
    { race: "Z", rating: 3150, games: 10 },
  ];
  // gap 0 only accepts a race that is at least as strong as the main one.
  assert.deepEqual(alternateRaces("P", aroundMain, { gap: 0 }), ["Z"]);
  // the default 150 also accepts the 100-point-below Terran.
  assert.deepEqual(alternateRaces("P", aroundMain), ["T", "Z"]);
  assert.deepEqual(alternateRaces("P", aroundMain, { minGames: 30 }), []);
});
test("an uncertain off-race does not count, however high it looks", () => {
  // Buqun, real numbers: T 3266±127 (27 games), Z 3080±165 (7), P 3065±117 (16).
  const buqun = [
    { race: "P", rating: 3065, rd: 117, games: 16 },
    { race: "T", rating: 3266, rd: 127, games: 27 },
    { race: "Z", rating: 3080, rd: 165, games: 7 },
  ];
  assert.deepEqual(alternateRaces("P", buqun), ["T"], "Terran only: the Zerg rating is a seven-game guess");

  // Same numbers with a confident Zerg rating: then he really can switch.
  const confident = buqun.map((row) => (row.race === "Z" ? { ...row, rd: 110 } : row));
  assert.deepEqual(alternateRaces("P", confident), ["T", "Z"]);

  // The gate is configurable.
  assert.deepEqual(alternateRaces("P", buqun, { maxRd: 200 }), ["T", "Z"]);
});