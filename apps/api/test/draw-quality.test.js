import test from "node:test";
import assert from "node:assert/strict";

import {
  DRAW_GAP_THRESHOLD,
  analyzeDraw,
  drawCandidates,
  drawStrengthOf,
  bracketKeyOf,
  candidateAttemptsFor,
  firstRoundPairs,
  canonicalKey,
  isFullBracket,
  matchupProbability,
  optimizeDraw,
  roundWeights,
  sampleBudgetFor,
  seededRng,
  seedSlots,
} from "../lib/draw-quality.js";

function mulberry32(seed) {
  return function rng() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A settled ladder rating: enough games that the shrink towards base is mild.
const players = (pairs) => pairs.map(([id, rating, games = 40]) => ({ id, rating, games }));

function pairKey(a, b) {
  return String(a) < String(b) ? a + "|" + b : b + "|" + a;
}

test("drawStrengthOf shrinks a thin record towards the base MMR", () => {
  assert.equal(drawStrengthOf({ id: "new", rating: 3400, games: 0 }), 3000);
  assert.equal(drawStrengthOf({ id: "one", rating: 3085, games: 1 }), 3000 + 85 / 6);
  assert.equal(drawStrengthOf({ id: "five", rating: 3400, games: 5 }), 3200);
  assert.equal(drawStrengthOf({ id: "settled", rating: 3400, games: 95 }), 3380);
  // Unknown games is "no evidence", not "trust the number".
  assert.equal(drawStrengthOf({ id: "unknown", rating: 3400 }), 3000);
});

test("matchupProbability blends head-to-head in, capped and shrunk", () => {
  const even = [{ id: "a", rating: 3000, games: 40 }, { id: "b", rating: 3000, games: 40 }];
  assert.equal(matchupProbability(even[0], even[1], { loserAdvances: false }), 0.5);

  // 9-1 in 10 games: weight 10/14 capped at 0.35, share Laplace-smoothed to
  // 10/12 -> 0.5 * 0.65 + (10/12) * 0.35.
  const lopsided = new Map([[pairKey("a", "b"), { games: 10, wins: { a: 9, b: 1 } }]]);
  const win = matchupProbability(even[0], even[1], { loserAdvances: false, headToHead: lopsided });
  assert.ok(Math.abs(win - (0.5 * 0.65 + (10 / 12) * 0.35)) < 1e-9);
  // Loser advances flips who benefits.
  const advance = matchupProbability(even[0], even[1], { loserAdvances: true, headToHead: lopsided });
  assert.ok(Math.abs(advance - (1 - win)) < 1e-9);

  // One meeting is worth 1/5 of the cap, not the whole record.
  const single = new Map([[pairKey("a", "b"), { games: 1, wins: { a: 1, b: 0 } }]]);
  const thin = matchupProbability(even[0], even[1], { loserAdvances: false, headToHead: single });
  assert.ok(thin > 0.5 && thin < 0.6);
});

test("roundWeights puts the final first and sums to 1", () => {
  assert.deepEqual(roundWeights(1), [1]);
  assert.deepEqual(roundWeights(2), [0.15, 0.6]);
  for (const count of [3, 4, 5, 7]) {
    const weights = roundWeights(count);
    assert.equal(weights.length, count);
    assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    assert.equal(weights[count - 1], 0.6);
    assert.equal(weights[count - 2], 0.25);
    assert.ok(weights[0] < weights[count - 2]);
  }
});

test("seedSlots maps seeds onto the standard bracket and leaves byes empty", () => {
  const eight = seedSlots(players(Array.from({ length: 8 }, (_, i) => [`p${i + 1}`, 3000])));
  assert.deepEqual(eight.slotIndex, [0, 7, 3, 4, 1, 6, 2, 5]);

  // 6 players in an 8 slot bracket: seeds 7 and 8 are byes.
  const six = seedSlots(players(Array.from({ length: 6 }, (_, i) => [`p${i + 1}`, 3000])));
  assert.equal(six.shape.size, 8);
  assert.equal(six.shape.byes, 2);
  assert.deepEqual(six.slotIndex, [0, -1, 3, 4, 1, -1, 2, 5]);
});

test("analyzeDraw scores a single match as the final", () => {
  const close = analyzeDraw(players([["a", 3000], ["b", 3010]]));
  assert.equal(close.playerCount, 2);
  assert.equal(close.totalRounds, 1);
  assert.equal(close.rounds.length, 1);
  assert.equal(close.final.round, 1);
  assert.equal(close.final.expectedGap, 10);
  assert.deepEqual(close.firstRound, [["a", "b"]]);

  const flat = analyzeDraw(players([["a", 3000], ["b", 3000]]));
  assert.equal(flat.final.expectedGap, 0);
  assert.equal(flat.score, 100);

  const lopsided = analyzeDraw(players([["a", 3400], ["b", 2600]]));
  assert.equal(lopsided.final.blowoutProb, 1);
  assert.equal(lopsided.score, 0);
});

test("analyzeDraw skips byes as matches but lets them advance", () => {
  const draw = analyzeDraw(
    players([
      ["a", 3300],
      ["b", 3200],
      ["c", 3100],
      ["d", 3000],
      ["e", 2900],
      ["f", 2800],
    ])
  );
  assert.equal(draw.byes, 2);
  assert.equal(draw.totalRounds, 3);
  // First round: 2 played matches, the other two slots are byes.
  assert.equal(draw.rounds[0].matches, 2);
  assert.equal(draw.rounds[1].matches, 2);
  assert.equal(draw.final.matches, 1);
  assert.equal(draw.firstRound.length, 4);
  assert.equal(draw.firstRound.filter(([a, b]) => !a || !b).length, 2);
});

test("the two strongest are worth keeping apart, and the direction follows the format", () => {
  // Seed k sits in the slot getSeedingOrder gives it: for 4 players seeds 1+4
  // share a half and seeds 2+3 share the other, so "apart" means seeds 1 and 2.
  // Winner advances: the two highest MMR are the pair that must be split.
  const winnerApart = analyzeDraw(players([["top", 3400], ["weak", 2700], ["second", 3300], ["other", 2600]]), {
    loserAdvances: false,
  });
  const winnerTogether = analyzeDraw(players([["top", 3400], ["weak", 2700], ["other", 2600], ["second", 3300]]), {
    loserAdvances: false,
  });
  assert.ok(winnerApart.final.expectedGap < winnerTogether.final.expectedGap);
  assert.deepEqual(winnerApart.finalPairing.headToHead, null);
  assert.ok(winnerApart.score > winnerTogether.score);

  // Loser advances: the strongest advancers are the two lowest MMR, so they are
  // the pair that must be split.
  const loserApart = analyzeDraw(players([["other", 2600], ["top", 3400], ["weak", 2700], ["second", 3300]]), {
    loserAdvances: true,
  });
  const loserTogether = analyzeDraw(players([["other", 2600], ["top", 3400], ["second", 3300], ["weak", 2700]]), {
    loserAdvances: true,
  });
  assert.ok(loserApart.final.expectedGap < loserTogether.final.expectedGap);
  assert.ok(loserApart.score > loserTogether.score);
});

test("drawCandidates keeps the best distinct random draws", () => {
  const field = players([
    ["a", 3400],
    ["b", 3380],
    ["c", 3100],
    ["d", 3060],
    ["e", 3000],
    ["f", 2960],
    ["g", 2900],
    ["h", 2860],
  ]);
  const result = drawCandidates(field, {
    attempts: 120,
    keep: 5,
    loserAdvances: true,
    rng: mulberry32(2026),
  });
  assert.equal(result.attempts, 120);
  assert.equal(result.candidates.length, 5);
  assert.equal(result.gapThreshold, DRAW_GAP_THRESHOLD);

  const ids = field.map((p) => p.id).sort();
  const seen = new Set();
  for (let i = 0; i < result.candidates.length; i += 1) {
    const candidate = result.candidates[i];
    assert.deepEqual([...candidate.seedOrder].sort(), ids);
    const key = candidate.seedOrder.join("|");
    assert.ok(!seen.has(key), "candidates must be distinct draws");
    seen.add(key);
    if (i > 0) assert.ok(result.candidates[i - 1].score >= candidate.score);
  }

  const again = drawCandidates(field, {
    attempts: 120,
    keep: 5,
    loserAdvances: true,
    rng: mulberry32(2026),
  });
  assert.deepEqual(again.candidates, result.candidates);
});

test("drawCandidates favours a clearly better draw when the field has two giants", () => {
  const field = players([
    ["giant-a", 4000],
    ["giant-b", 3950],
    ["p3", 3000],
    ["p4", 2980],
    ["p5", 2960],
    ["p6", 2940],
    ["p7", 2920],
    ["p8", 2900],
  ]);
  // Splitting the giants is the draw every sampling run must end up preferring.
  const result = drawCandidates(field, { attempts: 200, keep: 1, loserAdvances: false, rng: mulberry32(9) });
  const best = result.candidates[0];
  const { order } = seedSlots(best.seedOrder);
  const slotOf = (id) => order.indexOf(best.seedOrder.indexOf(id) + 1);
  const sameHalf = slotOf("giant-a") < 4 === slotOf("giant-b") < 4;
  assert.equal(sameHalf, false);
  // They can still miss the final through their own halves, but almost never
  // in a way that produces a lopsided one.
  assert.ok(best.final.blowoutProb < 0.05);
});
test("bracket projects every round with match probabilities, not results", () => {
  const field = players([
    ["top", 3400],
    ["second", 3300],
    ["third", 3000],
    ["last", 2600],
  ]);
  const draw = analyzeDraw(field, { loserAdvances: false });
  assert.equal(draw.bracket.length, 2);
  const first = draw.bracket[0];
  // rounds count up from the first round, so the opener is R1 and the final R2
  assert.equal(first.round, 1);
  assert.equal(first.matches.length, 2);
  for (const match of first.matches) {
    assert.ok(match.a && match.b);
    assert.equal(match.bye, undefined);
    assert.ok(Math.abs(match.pA + match.pB - 1) < 1e-9);
    assert.equal(match.aReach, 1);
    assert.equal(match.bReach, 1);
  }
  const final = draw.bracket[1];
  assert.equal(final.round, 2);
  assert.equal(final.matches.length, 1);
  // The projected final is the one finalPairing names, with the same matchup odds.
  assert.equal(final.matches[0].a, draw.finalPairing.a);
  assert.equal(final.matches[0].b, draw.finalPairing.b);
  const top = field.find((player) => player.id === final.matches[0].a);
  const other = field.find((player) => player.id === final.matches[0].b);
  assert.ok(
    Math.abs(
      final.matches[0].pA - matchupProbability(top, other, { loserAdvances: false })
    ) < 1e-9
  );
});

test("bracket marks byes instead of inventing a match", () => {
  const field = players([
    ["a", 3300],
    ["b", 3200],
    ["c", 3100],
    ["d", 3000],
    ["e", 2900],
    ["f", 2800],
  ]);
  const draw = analyzeDraw(field, { loserAdvances: true });
  const byes = draw.bracket[0].matches.filter((match) => match.bye);
  assert.equal(byes.length, 2);
  for (const bye of byes) {
    assert.equal(bye.b, null);
    assert.equal(bye.pA, 1);
    assert.equal(bye.pB, 0);
  }
});

test("bracket probabilities follow the head-to-head blend", () => {
  const field = players([
    ["a", 3000],
    ["b", 3000],
  ]);
  const record = new Map([[pairKey("a", "b"), { games: 10, wins: { a: 9, b: 1 } }]]);
  const draw = analyzeDraw(field, { loserAdvances: false, headToHead: record });
  const final = draw.bracket[0].matches[0];
  assert.ok(final.pA > 0.6);
  assert.equal(draw.finalPairing.headToHead.games, 10);
});
test("seededRng repeats for the same key and differs across keys", () => {
  const a = seededRng("suck55|a|b|c");
  const b = seededRng("suck55|a|b|c");
  const c = seededRng("suck55|a|b|d");
  const aSeq = [a(), a(), a()];
  const bSeq = [b(), b(), b()];
  const cSeq = [c(), c(), c()];
  assert.deepEqual(aSeq, bSeq);
  assert.notDeepEqual(aSeq, cSeq);
  for (const value of aSeq) assert.ok(value >= 0 && value < 1);
});

test("drawCandidates with a fixed rng is reproducible", () => {
  const field = players([
    ["a", 3300],
    ["b", 3200],
    ["c", 3100],
    ["d", 3000],
    ["e", 2900],
    ["f", 2800],
  ]);
  const first = drawCandidates(field, { attempts: 40, keep: 1, rng: seededRng("k") });
  const second = drawCandidates(field, { attempts: 40, keep: 1, rng: seededRng("k") });
  assert.deepEqual(first.candidates[0].seedOrder, second.candidates[0].seedOrder);
});
test("optimizeDraw enumerates a small field outright", () => {
  const field = players([
    ["a", 3400],
    ["b", 3390],
    ["c", 3000],
    ["d", 2990],
    ["e", 2600],
    ["f", 2590],
  ]);
  const best = optimizeDraw(field, { loserAdvances: true });
  assert.equal(best.exhaustive, true);
  assert.equal(best.evaluations, 720, "6! arrangements, nothing sampled");
  assert.deepEqual([...best.order].sort(), field.map((p) => p.id).sort());
  // Nothing else in the space can beat it.
  for (let i = 0; i < 200; i += 1) {
    const order = [...field].sort(() => 0.5 - Math.random());
    const score = analyzeDraw(order, { loserAdvances: true }).score;
    assert.ok(score <= best.score + 1e-9);
  }
});

test("optimizeDraw samples then hill climbs a larger field, deterministically", () => {
  const field = players([
    ["a", 3340],
    ["b", 3240],
    ["c", 3180],
    ["d", 3116],
    ["e", 3000, 3],
    ["f", 3000, 2],
    ["g", 2908],
    ["h", 2852],
    ["i", 2800],
  ]);
  const first = optimizeDraw(field, { loserAdvances: true, rng: seededRng("k") });
  const second = optimizeDraw(field, { loserAdvances: true, rng: seededRng("k") });
  assert.equal(first.exhaustive, false);
  assert.deepEqual(first.order, second.order);
  assert.ok(first.evaluations > 200, "sampling plus swaps");
  // The result is a real seed order, and at least as good as the raw sample.
  assert.deepEqual([...first.order].sort(), field.map((p) => p.id).sort());
  const sampled = drawCandidates(field, { attempts: 50, keep: 1, loserAdvances: true, rng: seededRng("k") });
  assert.ok(first.score >= sampled.candidates[0].score - 1e-9);
});

test("sampleBudgetFor grows with the field", () => {
  assert.ok(sampleBudgetFor(10) > sampleBudgetFor(2));
  assert.equal(sampleBudgetFor(200), 2000);
  assert.equal(sampleBudgetFor(2), 480);
});
test("canonicalKey collapses the mirrors of one bracket", () => {
  // Same bracket, every match flipped left/right: the key must not change.
  assert.equal(canonicalKey(["a", "b", "c", "d"]), canonicalKey(["b", "a", "d", "c"]));
  assert.notEqual(canonicalKey(["a", "b", "c", "d"]), canonicalKey(["a", "c", "b", "d"]));
  // A bye keeps its seat empty and still compares.
  assert.equal(canonicalKey(["a", null, "c", "d"]), canonicalKey(["a", null, "d", "c"]));
});

test("a full field is walked one bracket per mirror class", () => {
  const four = players([["a", 3300], ["b", 3200], ["c", 3000], ["d", 2800]]);
  assert.equal(optimizeDraw(four, { loserAdvances: true }).evaluations, 3, "4! / 2^3");

  const eight = players([
    ["a", 3340], ["b", 3240], ["c", 3180], ["d", 3116],
    ["e", 3000], ["f", 2990], ["g", 2908], ["h", 2852],
  ]);
  const started = Date.now();
  const best = optimizeDraw(eight, { loserAdvances: true });
  assert.equal(best.exhaustive, true);
  assert.equal(best.evaluations, 315, "8! / 2^7");
  assert.ok(Date.now() - started < 2000);
  assert.deepEqual([...best.order].sort(), eight.map((p) => p.id).sort());
});

test("a field with byes still enumerates every seed order", () => {
  assert.equal(isFullBracket(8), true);
  assert.equal(isFullBracket(10), false);
  const six = players([["a", 3300], ["b", 3200], ["c", 3100], ["d", 3000], ["e", 2900], ["f", 2800]]);
  assert.equal(optimizeDraw(six, { loserAdvances: true }).evaluations, 720, "6!");
});

test("drawCandidates never offers the same bracket twice", () => {
  const field = players([
    ["a", 3320], ["b", 3300], ["c", 3010], ["d", 3000],
    ["e", 2700], ["f", 2680], ["g", 2650], ["h", 2600],
  ]);
  const drawn = drawCandidates(field, { attempts: 400, keep: 5, loserAdvances: true, rng: seededRng("mirror") });
  const keys = drawn.candidates.map((candidate) => bracketKeyOf(candidate.seedOrder));
  assert.equal(new Set(keys).size, keys.length);
  // The helper agrees with the long form it replaced.
  const long = canonicalKey(
    seedSlots(drawn.candidates[0].seedOrder).slotIndex.map((index) =>
      index >= 0 ? drawn.candidates[0].seedOrder[index] : null,
    ),
  );
  assert.equal(keys[0], long);
});
test("the sample budget follows the measured cost of a score", () => {
  const small = candidateAttemptsFor(10);
  const medium = candidateAttemptsFor(32);
  const large = candidateAttemptsFor(128);
  // 90 ms budget against measured per-attempt cost: 33us / 125us / 620us.
  assert.ok(small >= 2000, "small fields are cheap, so sample a lot: " + small);
  assert.ok(medium < small && medium >= 600, "32 players: " + medium);
  assert.ok(large >= 300 && large < medium, "128 players: " + large);
  // A bigger budget buys more samples, and the caps hold.
  assert.ok(candidateAttemptsFor(32, { budgetMs: 300 }) > medium);
  assert.equal(candidateAttemptsFor(2, { budgetMs: 100000 }), 2500);
  assert.equal(candidateAttemptsFor(128, { budgetMs: 1 }), 300);
});
test("tolerance trades a little score for a different bracket", () => {
  const field = players([
    ["a", 3320], ["b", 3300], ["c", 3010], ["d", 3000],
    ["e", 2700], ["f", 2680], ["g", 2650], ["h", 2600],
  ]);
  const strict = optimizeDraw(field, { loserAdvances: true, tolerance: 0 });
  assert.equal(strict.tolerance, 0);
  assert.equal(strict.bandSize, 0);
  assert.equal(strict.score, strict.bestScore);

  const order = [];
  for (const seed of ["one", "two", "three", "four", "five", "six"]) {
    const drawn = optimizeDraw(field, {
      loserAdvances: true,
      tolerance: 1,
      rng: seededRng(seed),
    });
    // Never worse than the band allows, never better than the optimum.
    assert.ok(drawn.score >= drawn.bestScore - 1 - 1e-9);
    assert.ok(drawn.score <= drawn.bestScore + 1e-9);
    assert.ok(drawn.bandSize > 0);
    order.push(drawn.order.join(','));
  }
  assert.ok(new Set(order).size > 1, "the same field must be able to draw differently");

  // Same seed, same bracket: the freedom is per-event, not per-refresh.
  const again = optimizeDraw(field, { loserAdvances: true, tolerance: 1, rng: seededRng("one") });
  assert.equal(again.order.join(','), order[0]);
});
test("a first-round rematch against a recent opponent is avoided", () => {
  const field = players([
    ["a", 3340], ["b", 3240], ["c", 3180], ["d", 3116],
    ["e", 3000], ["f", 2990], ["g", 2908], ["h", 2852],
  ]);
  const plain = optimizeDraw(field, { loserAdvances: true, tolerance: 0 });
  const [left, right] = firstRoundPairs(plain.order)[0];
  const key = String(left) < String(right) ? left + '|' + right : right + '|' + left;
  assert.ok(left && right, "the optimum has a real first-round pair");

  const recentPairs = new Set([key]);
  const avoiding = optimizeDraw(field, {
    loserAdvances: true,
    tolerance: 0,
    recentPairs,
    repeatPenalty: 1000,
  });
  assert.equal(avoiding.repeats, 0);
  const pairs = firstRoundPairs(avoiding.order).map((pair) =>
    String(pair[0]) < String(pair[1]) ? pair[0] + '|' + pair[1] : pair[1] + '|' + pair[0],
  );
  assert.ok(!pairs.includes(key), "the rematch is gone");
  assert.ok(avoiding.score <= plain.score + 1e-9, "avoiding it never scores better");
});
test("a same-race opening counts only when neither player can switch race", () => {
  const pair = players([["a", 3100], ["b", 3000]]);
  const bothProtoss = new Map([
    ["a", { main: "P", alternates: [] }],
    ["b", { main: "P", alternates: [] }],
  ]);
  const stuck = optimizeDraw(pair, { loserAdvances: true, races: bothProtoss, racePenalty: 1 });
  assert.equal(stuck.mirrors, 1, "two Protoss-only players cannot avoid it");

  const withOffRace = new Map([
    ["a", { main: "P", alternates: ["T"] }],
    ["b", { main: "P", alternates: [] }],
  ]);
  const switchable = optimizeDraw(pair, { loserAdvances: true, races: withOffRace, racePenalty: 1 });
  assert.equal(switchable.mirrors, 0, "a has a Terran off-race, so the series is not a mirror");

  const unknown = new Map([
    ["a", { main: "U", alternates: [] }],
    ["b", { main: "U", alternates: [] }],
  ]);
  assert.equal(optimizeDraw(pair, { loserAdvances: true, races: unknown, racePenalty: 1 }).mirrors, 0);
});

test("the run avoids same-race openings when an alternative exists", () => {
  const field = players([
    ["a", 3300], ["b", 3290], ["c", 3280], ["d", 3270],
    ["e", 3260], ["f", 3250], ["g", 3040], ["h", 3030],
  ]);
  const races = new Map([
    ["a", { main: "P", alternates: [] }],
    ["b", { main: "P", alternates: [] }],
    ["c", { main: "P", alternates: [] }],
    ["d", { main: "P", alternates: [] }],
    ["e", { main: "T", alternates: [] }],
    ["f", { main: "T", alternates: [] }],
    ["g", { main: "Z", alternates: [] }],
    ["h", { main: "Z", alternates: [] }],
  ]);
  const drawn = optimizeDraw(field, { loserAdvances: true, races, racePenalty: 0.75, tolerance: 0 });
  assert.equal(drawn.mirrors, 0);
  // Four Protoss, two Terran, two Zerg: every Protoss can be paired with a non-Protoss.
  const pairs = firstRoundPairs(drawn.order);
  assert.equal(pairs.filter((pair) => pair[0] && pair[1]).length, 4);
});