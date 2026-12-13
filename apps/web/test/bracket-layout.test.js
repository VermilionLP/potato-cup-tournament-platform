import assert from "node:assert/strict";
import { test } from "node:test";

import { bracketPositions, bracketSpecsFor } from "../src/lib/bracket-layout.js";

function rounds(sizes) {
  // sizes: matches per round, first round first
  return sizes.map((count, index) => ({
    round: sizes.length - index,
    matches: Array.from({ length: count }, (_, i) => ({ id: `${sizes.length - index}:${i + 1}` })),
  }));
}

test("bracketSpecsFor widens the gaps on small brackets only", () => {
  assert.equal(bracketSpecsFor(8).G, 24);
  assert.equal(bracketSpecsFor(4).G, 40);
  // Two 24px rows plus their borders: the card lost its 12px header strip.
  assert.equal(bracketSpecsFor(8).H, 50);
});

test("bracketPositions stacks the first round in pairs and centres later rounds", () => {
  const specs = bracketSpecsFor(4);
  const layout = bracketPositions(rounds([4, 2, 1]), specs);
  const step = 2 * specs.H + specs.g + specs.G;
  // first round: two cards per pair, then the next pair below
  assert.deepEqual(layout.positions["3:1"], { top: 0, height: specs.H });
  assert.deepEqual(layout.positions["3:2"], { top: specs.H + specs.g, height: specs.H });
  assert.deepEqual(layout.positions["3:3"], { top: step, height: specs.H });
  assert.deepEqual(layout.positions["3:4"], { top: step + specs.H + specs.g, height: specs.H });
  // semis sit at the midpoint of their two feeders, the final at the midpoint of the semis
  assert.equal(layout.centers["2:1"], (layout.centers["3:1"] + layout.centers["3:2"]) / 2);
  assert.equal(layout.centers["1:1"], (layout.centers["2:1"] + layout.centers["2:2"]) / 2);
  assert.equal(layout.totalHeight, 2 * step - specs.G);
});

test("bracketPositions copes with an empty bracket", () => {
  assert.deepEqual(bracketPositions([], bracketSpecsFor(4)), {
    positions: {},
    centers: {},
    totalHeight: 600,
  });
});
test("bracketSpecsFor has a compact variant for phones", () => {
  const wide = bracketSpecsFor(4);
  const narrow = bracketSpecsFor(4, { compact: true });
  assert.equal(narrow.cardWidth, "w-32");
  assert.ok(narrow.G < wide.G);
  assert.equal(narrow.H, wide.H, "card height is content driven");
  // The compact geometry still stacks and centres correctly: the final sits
  // between the two first-round cards that feed it.
  const layout = bracketPositions(rounds([2, 1]), narrow);
  assert.equal(layout.centers["1:1"], (layout.centers["2:1"] + layout.centers["2:2"]) / 2);
});