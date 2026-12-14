import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  analyzeBracketShape,
  bracketTree,
  canonicalBracketTree,
  describeBracket,
  findLateEntrySlot,
  getSeedingOrder,
  LIQUIPEDIA_BRACKET_TEMPLATES,
  liquipediaBracketId,
  liquipediaBracketTemplate,
  resolveBracketPlacement,
} from "../lib/bracket.js";

function digits(name) {
  return (name.match(/\d+/g) || []).reduce((sum, value) => sum + Number(value), 0);
}

// The catalog the export trusts; without it every bracket degrades to a
// by-count guess.
const bracketCatalog = JSON.parse(
  readFileSync(new URL("../lib/liquipedia-brackets.json", import.meta.url), "utf8")
);

function catalogEntry(name) {
  for (const entries of Object.values(bracketCatalog.players)) {
    const entry = entries.find((candidate) => candidate.name === name);
    if (entry) return entry;
  }
  return null;
}

// A field laid out the way the generator builds it: byes on the top seeds of the
// first round (highest DB round), every later round played out in full.
function standardBracket(players) {
  const shape = describeBracket(players);
  const seeds = getSeedingOrder(shape.size);
  const matches = [];
  let id = 0;
  // rounds count up from the first round; round 1 holds size / 2 matches
  for (let round = 1; round <= shape.totalRounds; round += 1) {
    for (let position = 1; position <= 2 ** (shape.totalRounds - round); position += 1) {
      if (round !== 1) {
        matches.push(playedMatch(++id, round, position, null, null));
        continue;
      }
      const upperSeed = seeds[position * 2 - 2];
      const lowerSeed = seeds[position * 2 - 1];
      const upper = upperSeed <= players ? "seed" + upperSeed : null;
      const lower = lowerSeed <= players ? "seed" + lowerSeed : null;
      if (upper && lower) matches.push(playedMatch(++id, round, position, upper, lower));
      else if (upper || lower) matches.push(byeMatch(++id, round, position, upper || lower));
    }
  }
  return matches;
}

test("describeBracket handles power-of-two fields", () => {
  const eight = describeBracket(8);
  assert.equal(eight.size, 8);
  assert.equal(eight.firstRoundMatches, 4);
  assert.equal(eight.byes, 0);
  assert.deepEqual(eight.rounds.map((round) => round.matches), [4, 2, 1]);
  assert.equal(eight.totalMatches, 7);

  const thirtyTwo = describeBracket(32);
  assert.equal(thirtyTwo.size, 32);
  assert.equal(thirtyTwo.firstRoundMatches, 16);
  assert.equal(thirtyTwo.byes, 0);
  assert.deepEqual(thirtyTwo.rounds.map((round) => round.matches), [16, 8, 4, 2, 1]);
});

test("describeBracket puts byes on the top seeds", () => {
  const seventeen = describeBracket(17);
  assert.equal(seventeen.size, 32);
  assert.equal(seventeen.firstRoundMatches, 1);
  assert.equal(seventeen.byes, 15);
  assert.deepEqual(seventeen.rounds.map((round) => round.matches), [1, 8, 4, 2, 1]);

  const thirtyOne = describeBracket(31);
  assert.equal(thirtyOne.size, 32);
  assert.equal(thirtyOne.firstRoundMatches, 15);
  assert.equal(thirtyOne.byes, 1);
  assert.deepEqual(thirtyOne.rounds.map((round) => round.matches), [15, 8, 4, 2, 1]);
});

test("describeBracket round counts add up to n - 1", () => {
  for (let n = 2; n <= 32; n += 1) {
    const bracket = describeBracket(n);
    const played = bracket.rounds.reduce((sum, round) => sum + round.matches, 0);
    assert.equal(played, n - 1, `n=${n}`);
    assert.equal(bracket.totalMatches, n - 1, `n=${n}`);
  }
});

test("Liquipedia templates cover 2..32 and digits sum to player count", () => {
  for (let n = 2; n <= 32; n += 1) {
    const name = liquipediaBracketTemplate(n);
    assert.ok(name, `missing template for ${n}`);
    assert.equal(digits(name), n, `${n}: ${name}`);
  }
});

test("128-player brackets describe seven rounds and use Bracket/128", () => {
  const bracket = describeBracket(128);
  assert.equal(bracket.size, 128);
  assert.equal(bracket.firstRoundMatches, 64);
  assert.equal(bracket.byes, 0);
  assert.equal(bracket.totalRounds, 7);
  assert.equal(bracket.totalMatches, 127);
  assert.deepEqual(bracket.rounds.map((round) => round.matches), [64, 32, 16, 8, 4, 2, 1]);
  assert.equal(liquipediaBracketTemplate(128), "Bracket/128");
});

test("larger fields fall back to the next power-of-two template", () => {
  assert.equal(liquipediaBracketTemplate(33), "Bracket/64");
  assert.equal(liquipediaBracketTemplate(64), "Bracket/64");
  assert.equal(liquipediaBracketTemplate(128), "Bracket/128");
});

test("15 players no longer reuse the 14-player template", () => {
  assert.equal(liquipediaBracketTemplate(14), "Bracket/4L2DH8LS");
  assert.equal(liquipediaBracketTemplate(15), "Bracket/2L1DH4LH8L");
});

test("17/31/32 templates match the documented structures", () => {
  assert.equal(liquipediaBracketTemplate(17), "Bracket/2L1DH2LH4LH8L");
  assert.equal(liquipediaBracketTemplate(31), "Bracket/2L1DH4LH8LH16L");
  assert.equal(liquipediaBracketTemplate(32), "Bracket/32");
  assert.equal(Object.keys(LIQUIPEDIA_BRACKET_TEMPLATES).length, 31);
});

function fivePlayerBracket() {
  return [
    { id: 1, round: 3, position: 1, player1_id: "seed1", player2_id: null, score1: 0, score2: 0, winner_id: "seed1", status: "completed" },
    { id: 2, round: 3, position: 2, player1_id: "seed4", player2_id: "seed5", score1: 0, score2: 0, winner_id: null, status: "pending" },
    { id: 3, round: 3, position: 3, player1_id: "seed2", player2_id: null, score1: 0, score2: 0, winner_id: "seed2", status: "completed" },
    { id: 4, round: 3, position: 4, player1_id: "seed3", player2_id: null, score1: 0, score2: 0, winner_id: "seed3", status: "completed" },
    { id: 5, round: 2, position: 1, player1_id: "seed1", player2_id: null, score1: 0, score2: 0, winner_id: null, status: "pending" },
    { id: 6, round: 2, position: 2, player1_id: "seed2", player2_id: "seed3", score1: 0, score2: 0, winner_id: null, status: "pending" },
    { id: 7, round: 1, position: 1, player1_id: null, player2_id: null, score1: 0, score2: 0, winner_id: null, status: "pending" },
  ];
}

test("findLateEntrySlot only fills a bye whose pair mate is also a bye", () => {
  // fivePlayerBracket pairs are (bye, real match) and (bye, bye): the real
  // match vetoes position 1, while position 3 is still fillable.
  const slot = findLateEntrySlot(fivePlayerBracket());
  assert.equal(slot.match.id, 3);
  assert.equal(slot.nextMatch.id, 6);
  assert.equal(slot.slotKey, "player1_id");

  // A 3-player bracket keeps its only bye next to a real match: nothing to fill.
  const threePlayers = [
    byeMatch(1, 1, 1, "seed1"),
    playedMatch(2, 1, 2, "seed2", "seed3"),
    playedMatch(3, 2, 1, "seed1", null),
  ];
  assert.equal(findLateEntrySlot(threePlayers), null);

  // The standard 12-player shape holds exactly one bye per pair, so every bye
  // is already spoken for (this is why suck54 cannot take another late entry).
  assert.equal(findLateEntrySlot(standardTwelvePlayerBracket()), null);
});

function byeMatch(id, round, position, player) {
  return { id, round, position, player1_id: player, player2_id: null, score1: 0, score2: 0, winner_id: player, status: "completed" };
}

// A stored bye: one side empty, 0:0, the lone player advanced. Anything else with
// a row is a real match, including a later-round match still waiting.
function isByeRow(match) {
  const lone = match.player1_id || match.player2_id;
  return (
    Boolean(lone) &&
    (!match.player1_id || !match.player2_id) &&
    match.status === "completed" &&
    String(match.winner_id) === String(lone) &&
    Number(match.score1) === 0 &&
    Number(match.score2) === 0
  );
}

function playedMatch(id, round, position, p1, p2) {
  return { id, round, position, player1_id: p1, player2_id: p2, score1: 0, score2: 0, winner_id: null, status: "pending" };
}

// 12 players on a 16-slot field as describeBracket + the seeding order builds
// it: round-4 byes sit at positions 1, 3, 5, 7, so every pair feeds exactly one
// played match plus one bye into the next round.
function standardTwelvePlayerBracket() {
  return [
    byeMatch(101, 1, 1, "seed1"),
    playedMatch(102, 1, 2, "seed8", "seed9"),
    byeMatch(103, 1, 3, "seed4"),
    playedMatch(104, 1, 4, "seed5", "seed12"),
    byeMatch(105, 1, 5, "seed2"),
    playedMatch(106, 1, 6, "seed7", "seed10"),
    byeMatch(107, 1, 7, "seed3"),
    playedMatch(108, 1, 8, "seed6", "seed11"),
    playedMatch(201, 2, 1, "seed1", null),
    playedMatch(202, 2, 2, "seed4", null),
    playedMatch(203, 2, 3, "seed2", null),
    playedMatch(204, 2, 4, "seed3", null),
    playedMatch(301, 3, 1, null, null),
    playedMatch(302, 3, 2, null, null),
    playedMatch(401, 4, 1, null, null),
  ];
}

test("findLateEntrySlot pairs the new last seed with the last bye", () => {
  const seeds = new Map([
    ["seed1", 1],
    ["seed2", 2],
    ["seed3", 3],
  ]);
  const slot = findLateEntrySlot(fivePlayerBracket(), {
    playerSeeds: seeds,
    lastByeSeed: 3,
  });
  assert.equal(slot.match.id, 4);
  assert.equal(slot.nextMatch.id, 6);
  assert.equal(slot.slotKey, "player2_id");
});

test("findLateEntrySlot skips byes whose next match already has a result", () => {
  const matches = fivePlayerBracket().map((m) =>
    m.id === 5 ? { ...m, status: "completed", winner_id: "seed1" } : m
  );
  const slot = findLateEntrySlot(matches);
  assert.equal(slot.match.id, 3);
  assert.equal(slot.nextMatch.id, 6);
});

test("findLateEntrySlot skips the live match and full brackets", () => {
  const bracket = fivePlayerBracket();
  // Position 1 feeds the live match 5; position 3 still feeds the idle match 6.
  assert.equal(findLateEntrySlot(bracket, { activeMatchId: 5 }).match.id, 3);
  // Both fillable byes feed match 6, so a live match 6 leaves nothing open.
  assert.equal(findLateEntrySlot(bracket, { activeMatchId: 6 }), null);

  const full = [
    { id: 1, round: 2, position: 1, player1_id: "a", player2_id: "b", score1: 0, score2: 0, winner_id: null, status: "pending" },
    { id: 2, round: 2, position: 2, player1_id: "c", player2_id: "d", score1: 0, score2: 0, winner_id: null, status: "pending" },
    { id: 3, round: 1, position: 1, player1_id: null, player2_id: null, score1: 0, score2: 0, winner_id: null, status: "pending" },
  ];
  assert.equal(findLateEntrySlot(full), null);
});

test("analyzeBracketShape accepts the standard 12-player shape", () => {
  const shape = analyzeBracketShape(standardTwelvePlayerBracket());
  assert.equal(shape.standard, true);
  assert.equal(shape.template, "Bracket/8L4DSS");
  assert.equal(shape.players, 12);
  assert.equal(shape.totalMatches, 11);
  assert.equal(shape.firstRound, 4);
  assert.equal(shape.size, 16);
  assert.equal(shape.byes, 4);
  assert.deepEqual(shape.rounds, [
    { round: 4, matches: 4, byes: 4, slots: 8 },
    { round: 3, matches: 4, byes: 0, slots: 4 },
    { round: 2, matches: 2, byes: 0, slots: 2 },
    { round: 1, matches: 1, byes: 0, slots: 1 },
  ]);
  assert.deepEqual(shape.problems, []);
  assert.deepEqual(shape.miswired, []);
  // One bye + one played match per pair is exactly the template's tree.
  assert.equal(bracketTree(standardTwelvePlayerBracket()), canonicalBracketTree(12));

  // The round-0 third-place match never counts.
  const withThirdPlace = [...standardTwelvePlayerBracket(), playedMatch(999, 0, 1, "seed9", "seed12")];
  assert.deepEqual(analyzeBracketShape(withThirdPlace), shape);
});

test("the template catalog resolves a standard field by its wiring tree", () => {
  assert.equal(typeof bracketCatalog.generatedAt, "string");
  assert.ok(Object.keys(bracketCatalog.players).length >= 90);

  // layout[round - 1][index] lists the previous round's matches that draw a line
  // into R<round>M<index + 1>; R01 is the first round, so it has no feeds at all.
  const ten = catalogEntry("Bracket/4L2DH4LS");
  assert.deepEqual([ten.layout[0][0], ten.layout[0][1]], [[-1, -1], [-1, -1]]);

  const named = { 8: "Bracket/8", 10: "Bracket/4L2DH4LS", 12: "Bracket/8L4DSS", 16: "Bracket/16" };
  for (const [playerCount, template] of Object.entries(named)) {
    const players = Number(playerCount);
    const bracket = standardBracket(players);
    assert.equal(bracketTree(bracket), canonicalBracketTree(players), `tree of ${players}`);

    const resolved = resolveBracketPlacement(bracket);
    assert.equal(resolved.exact, true, `exact for ${players}`);
    assert.equal(resolved.template, template, `template for ${players}`);
    assert.equal(resolved.template, liquipediaBracketTemplate(players));
    assert.ok(Array.isArray(resolved.aliases));
    assert.equal(resolved.placement.size, players - 1, `placement size for ${players}`);
  }
});

test("a standard 12-player field keeps the old position-order export keys", () => {
  const { exact, placement } = resolveBracketPlacement(standardTwelvePlayerBracket());
  assert.equal(exact, true);

  // R1 is the first round and M1..Mn follow the stored position order inside a
  // round: the numbering the export wrote before the catalog existed.
  const expected = [
    "102:R1M1", "104:R1M2", "106:R1M3", "108:R1M4",
    "201:R2M1", "202:R2M2", "203:R2M3", "204:R2M4",
    "301:R3M1", "302:R3M2", "401:R4M1",
  ];
  const actual = [...placement.entries()]
    .map(([id, slot]) => `${id}:R${slot.r}M${slot.m}`)
    .sort();
  assert.deepEqual(actual, expected.sort());
});

// suck54 as stored: 12 players, but the byes landed on round-4 positions
// 1, 3, 4, 7, so pair (3, 4) holds two byes while pair (5, 6) keeps two played
// matches - the two sides of the same defect.
function suck54Bracket() {
  return [
    byeMatch(101, 1, 1, "seed1"),
    playedMatch(102, 1, 2, "Starry Sea", "照耀你的日光"),
    byeMatch(103, 1, 3, "seed4"),
    byeMatch(104, 1, 4, "seed5"),
    playedMatch(105, 1, 5, "EthanCheung", "hlq"),
    playedMatch(106, 1, 6, "Sonde", "wayne80"),
    byeMatch(107, 1, 7, "seed3"),
    playedMatch(108, 1, 8, "Vermilion", "十七者"),
    playedMatch(201, 2, 1, "seed1", null),
    playedMatch(202, 2, 2, "seed4", "seed5"),
    playedMatch(203, 2, 3, null, null),
    playedMatch(204, 2, 4, "seed3", null),
    playedMatch(301, 3, 1, null, null),
    playedMatch(302, 3, 2, null, null),
    playedMatch(401, 4, 1, null, null),
  ];
}

test("analyzeBracketShape draws suck54 with the template that fits its wires", () => {
  const shape = analyzeBracketShape(suck54Bracket());
  assert.equal(shape.players, 12);
  assert.equal(shape.byes, 4);
  // Every round, slot and match count is right and a catalog template has this
  // exact wiring, so nothing is left to report - the bent bracket is drawable.
  assert.deepEqual(shape.problems, []);
  assert.deepEqual(shape.miswired, []);
  assert.equal(shape.standard, true);

  // The bent tree is not the canonical 12-player one, yet a template draws it.
  const bent = "(((-|L)|(L|L))|((-|L)|L))";
  assert.equal(bracketTree(suck54Bracket()), bent);
  assert.notEqual(bent, canonicalBracketTree(12));
  const isomorphic = [shape.template, ...shape.aliases];
  assert.ok(isomorphic.includes("Bracket/2L1DH2LH2L1DH4LL"), isomorphic.join(","));

  // All 11 played matches get a slot, and every slot's inbound lines equal the
  // match's own real child rows: the drawing now matches the stored bracket.
  const layout = catalogEntry("Bracket/2L1DH2LH2L1DH4LL").layout;
  const bracket = suck54Bracket();
  assert.equal(shape.placement.size, 11);
  for (const match of bracket) {
    const slot = shape.placement.get(match.id);
    if (!slot) continue;
    const feeds = layout[slot.r - 1][slot.m - 1].filter((feed) => feed !== -1).length;
    const children = [match.position * 2 - 1, match.position * 2].filter((position) => {
      const child = bracket.find(
        (other) => Number(other.round) === Number(match.round) - 1 && Number(other.position) === position
      );
      return Boolean(child) && !isByeRow(child);
    }).length;
    assert.equal(feeds, children, `R${slot.r}M${slot.m} of match ${match.id}`);
  }

  // The pair holding two byes (霜影 vs 伊洛 in the event) has no first-round line,
  // so it must land on the R02 slot that draws nothing above it ...
  assert.deepEqual(shape.placement.get(202), { r: 2, m: 1 });
  assert.deepEqual(layout[1][0], [-1, -1]);
  // ... while the pair holding two played matches must land on the R02 slot fed
  // by both of them.
  assert.deepEqual(shape.placement.get(203), { r: 2, m: 4 });
  assert.deepEqual(layout[1][3], [2, 3]);
  assert.deepEqual(shape.placement.get(105), { r: 1, m: 3 });
  assert.deepEqual(shape.placement.get(106), { r: 1, m: 4 });
});

// 10 players on a 16-slot field as describeBracket + the seeding order builds it:
// pairs (3, 4) and (7, 8) legitimately hold two byes each, so a normal 10-player
// event must never be reported as a bent bracket.
function standardTenPlayerBracket() {
  return [
    byeMatch(101, 1, 1, "seed1"),
    playedMatch(102, 1, 2, "seed8", "seed9"),
    byeMatch(103, 1, 3, "seed4"),
    byeMatch(104, 1, 4, "seed5"),
    byeMatch(105, 1, 5, "seed2"),
    playedMatch(106, 1, 6, "seed7", "seed10"),
    byeMatch(107, 1, 7, "seed3"),
    byeMatch(108, 1, 8, "seed6"),
    playedMatch(201, 2, 1, null, null),
    playedMatch(202, 2, 2, null, null),
    playedMatch(203, 2, 3, null, null),
    playedMatch(204, 2, 4, null, null),
    playedMatch(301, 3, 1, null, null),
    playedMatch(302, 3, 2, null, null),
    playedMatch(401, 4, 1, null, null),
  ];
}

test("analyzeBracketShape accepts the standard 10-player bye layout", () => {
  const shape = analyzeBracketShape(standardTenPlayerBracket());
  assert.equal(shape.standard, true);
  assert.equal(shape.players, 10);
  assert.equal(shape.byes, 6);
  assert.equal(shape.template, "Bracket/4L2DH4LS");
  assert.deepEqual(shape.problems, []);
  // Two pairs legitimately hold two byes each; that is the template's own tree.
  assert.deepEqual(shape.miswired, []);
  assert.equal(bracketTree(standardTenPlayerBracket()), canonicalBracketTree(10));
});

// The same 12-player field with each pair's bye moved to the pair's other slot.
// Liquipedia draws the pair identically (one bye + one match), so the wiring tree
// is unchanged and the bracket must stay accepted.
function swappedByeTwelvePlayerBracket() {
  return [
    playedMatch(101, 1, 1, "seed8", "seed9"),
    byeMatch(102, 1, 2, "seed1"),
    playedMatch(103, 1, 3, "seed5", "seed12"),
    byeMatch(104, 1, 4, "seed4"),
    playedMatch(105, 1, 5, "seed7", "seed10"),
    byeMatch(106, 1, 6, "seed2"),
    playedMatch(107, 1, 7, "seed6", "seed11"),
    byeMatch(108, 1, 8, "seed3"),
    playedMatch(201, 2, 1, "seed1", null),
    playedMatch(202, 2, 2, "seed4", null),
    playedMatch(203, 2, 3, "seed2", null),
    playedMatch(204, 2, 4, "seed3", null),
    playedMatch(301, 3, 1, null, null),
    playedMatch(302, 3, 2, null, null),
    playedMatch(401, 4, 1, null, null),
  ];
}

// 10 players with the two double-bye pairs moved from pairs (3, 4)/(7, 8) to
// pairs (1, 2)/(5, 6). The pair tally is [2, 1, 2, 1] instead of the canonical
// [1, 2, 1, 2], yet every next-round match still gets the same feed, so the tree -
// and therefore the template - is unchanged.
function reorderedTenPlayerBracket() {
  return [
    byeMatch(101, 1, 1, "seed1"),
    byeMatch(102, 1, 2, "seed4"),
    byeMatch(103, 1, 3, "seed8"),
    playedMatch(104, 1, 4, "seed5", "seed9"),
    byeMatch(105, 1, 5, "seed2"),
    byeMatch(106, 1, 6, "seed6"),
    byeMatch(107, 1, 7, "seed3"),
    playedMatch(108, 1, 8, "seed7", "seed10"),
    playedMatch(201, 2, 1, null, null),
    playedMatch(202, 2, 2, null, null),
    playedMatch(203, 2, 3, null, null),
    playedMatch(204, 2, 4, null, null),
    playedMatch(301, 3, 1, null, null),
    playedMatch(302, 3, 2, null, null),
    playedMatch(401, 4, 1, null, null),
  ];
}

test("analyzeBracketShape accepts isomorphic brackets that only move byes", () => {
  const swapped = analyzeBracketShape(swappedByeTwelvePlayerBracket());
  assert.equal(swapped.players, 12);
  assert.equal(swapped.byes, 4);
  assert.equal(swapped.standard, true);
  assert.deepEqual(swapped.miswired, []);
  assert.equal(bracketTree(swappedByeTwelvePlayerBracket()), canonicalBracketTree(12));

  const reordered = analyzeBracketShape(reorderedTenPlayerBracket());
  assert.equal(reordered.players, 10);
  assert.equal(reordered.byes, 6);
  assert.equal(reordered.standard, true);
  assert.deepEqual(reordered.problems, []);
  assert.deepEqual(reordered.miswired, []);
  assert.equal(bracketTree(reorderedTenPlayerBracket()), canonicalBracketTree(10));
});

test("analyzeBracketShape names other shape defects", () => {
  const noMatches = analyzeBracketShape([]);
  assert.equal(noMatches.standard, false);
  assert.equal(noMatches.players, 1);
  assert.equal(noMatches.problems.length, 1);

  // A round in the middle of the bracket is missing.
  const gap = [
    playedMatch(1, 1, 1, "a", "b"),
    playedMatch(2, 3, 1, null, null),
  ];
  const missingRound = analyzeBracketShape(gap);
  assert.equal(missingRound.standard, false);
  assert.match(missingRound.problems.join("；"), /缺少第 2 轮/);

  // A bye outside the first round cannot be drawn by the template.
  const midBye = [
    playedMatch(1, 1, 1, "a", "b"),
    playedMatch(2, 1, 2, "c", "d"),
    byeMatch(3, 2, 1, "a"),
    playedMatch(4, 3, 1, null, null),
  ];
  const midByeShape = analyzeBracketShape(midBye);
  assert.match(midByeShape.problems.join("；"), /第 2 轮有 1 个轮空：轮空只允许出现在第一轮/);
  // A template with this wiring exists, but the defects still veto the export.
  assert.equal(midByeShape.standard, false);
});

test("resolveBracketPlacement falls back when no template draws the wiring", () => {
  // Two players: the catalog has no such entry, so the export keeps the
  // documented name and the position-order slot.
  const twoPlayers = [playedMatch(1, 1, 1, "a", "b")];
  const resolved = resolveBracketPlacement(twoPlayers);
  assert.equal(resolved.exact, false);
  assert.equal(resolved.template, "Bracket/2");
  assert.deepEqual(resolved.aliases, []);
  assert.deepEqual([...resolved.placement.entries()], [[1, { r: 1, m: 1 }]]);

  const fallbackShape = analyzeBracketShape(twoPlayers);
  assert.equal(fallbackShape.standard, false);
  assert.deepEqual(fallbackShape.problems, []);
  // Something must reach the export comment, or the guess would ship silently.
  assert.equal(fallbackShape.miswired.length, 1);
  assert.match(fallbackShape.miswired.join("；"), /模板库里没有 2 人对阵的连线/);

  // A shape no template draws: the second round keeps only one of its two
  // feeders, so the tree is missing from the 7-player entries.
  const missingFeeder = [
    playedMatch(1, 1, 1, "a", "b"),
    playedMatch(2, 1, 2, "c", "d"),
    playedMatch(3, 1, 3, "e", "f"),
    playedMatch(4, 1, 4, "g", "h"),
    playedMatch(5, 2, 1, "a", "b"),
    playedMatch(6, 3, 1, null, null),
  ];
  assert.equal(bracketTree(missingFeeder), "((L|L)|-)");
  const unmatched = resolveBracketPlacement(missingFeeder);
  assert.equal(unmatched.exact, false);
  assert.equal(unmatched.template, liquipediaBracketTemplate(7));
  assert.deepEqual(unmatched.aliases, []);
  assert.equal(unmatched.placement.size, 6);

  const unmatchedShape = analyzeBracketShape(missingFeeder);
  assert.equal(unmatchedShape.standard, false);
  assert.ok(unmatchedShape.miswired.length > 0);
  assert.match(unmatchedShape.miswired.join("；"), /第 2 轮 R02M1 有 2 条入线/);
});

test("SUCK ST bracket ids use their own prefix and a four-digit event number", () => {
  assert.equal(liquipediaBracketId("suckst7", "SUCK ST #7"), "suckst0007");
  assert.equal(liquipediaBracketId("suckst12", "SUCK ST #12"), "suckst0012");
  // The #number wins even when a year follows it.
  assert.equal(liquipediaBracketId("suckst72026", "SUCK ST #7 (2026)"), "suckst0007");
  // Older SUCK events keep the AXsuck prefix.
  assert.equal(liquipediaBracketId("axsuck7", "SUCK #7"), "AXsuck0007");
  // The event number falls back to the id when the name has no trailing digits.
  assert.equal(liquipediaBracketId("suckst7", "SUCK ST"), "suckst0007");

  // Liquipedia ids are a fixed ten characters: 6-letter prefix + 4 digits.
  for (const id of [
    liquipediaBracketId("suckst7", "SUCK ST #7"),
    liquipediaBracketId("axsuck7", "SUCK #7"),
  ]) {
    assert.equal(id.length, 10);
    assert.match(id, /^[A-Za-z]{6}\d{4}$/);
  }
});
