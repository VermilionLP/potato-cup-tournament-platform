import { readFileSync } from 'node:fs';

// Liquipedia SE bracket templates for 2..32 players.
// The digits in every name sum to the player count; 15 was previously
// duplicated with the 14-player template.
export const LIQUIPEDIA_BRACKET_TEMPLATES = {
  2: "Bracket/2",
  3: "Bracket/2L1D",
  4: "Bracket/4",
  5: "Bracket/2L1DH2L",
  6: "Bracket/4L2DS",
  7: "Bracket/2L1DH4L",
  8: "Bracket/8",
  9: "Bracket/2L1DH2LH4L",
  10: "Bracket/4L2DH4LS",
  11: "Bracket/2L1DH2LH4L2DSL",
  12: "Bracket/8L4DSS",
  13: "Bracket/2L1DH4LH4L2DSL",
  14: "Bracket/4L2DH8LS",
  15: "Bracket/2L1DH4LH8L",
  16: "Bracket/16",
  17: "Bracket/2L1DH2LH4LH8L",
  18: "Bracket/4L2DH4LH8LS",
  19: "Bracket/2L1DH2LH4LH4L2DH4LSL",
  20: "Bracket/8L4DH8LSS",
  21: "Bracket/2L1DH2LH4L2DSLH4L2DH4LSL",
  22: "Bracket/4L2DH4LH8L4DSLS",
  23: "Bracket/2L1DH2LH4L2DSLH8L4DSSL",
  24: "Bracket/16L8DSSS",
  25: "Bracket/2L1DH4LH4L2DSLH8L4DSSL",
  26: "Bracket/4L2DH8LH8L4DSLS",
  27: "Bracket/2L1DH4LH4L2DSLH4L2DH8LSL",
  28: "Bracket/8L4DH16LSS",
  29: "Bracket/2L1DH4LH8LH4L2DH8LSL",
  30: "Bracket/4L2DH8LH16LS",
  31: "Bracket/2L1DH4LH8LH16L",
  32: "Bracket/32",
};

export function liquipediaBracketTemplate(playerCount) {
  const n = Math.max(2, Math.floor(Number(playerCount) || 2));
  const exact = LIQUIPEDIA_BRACKET_TEMPLATES[n];
  if (exact) return exact;
  // Exact names for 33+ are not in the table yet; use the next power-of-two
  // template (the bracket itself still has byes for the empty slots).
  return `Bracket/${1 << Math.ceil(Math.log2(n))}`;
}

/**
 * Unique Liquipedia bracket id for an event. These ids have a fixed length:
 * a six-letter series prefix plus a four-digit event number, e.g. SUCK ST #7
 * -> suckst0007 and SUCK #7 -> AXsuck0007. The ST series must not reuse the
 * older AXsuck prefix.
 */
export function liquipediaBracketId(tournamentId, tournamentName) {
  const id = String(tournamentId || "");
  // Prefer the number written at the end of the event name (#7), then the
  // tournament id's trailing digits. The suffix is always four numeric digits.
  const name = String(tournamentName || "");
  const number =
    name.match(/#\s*(\d+)/)?.[1] ||
    name.match(/(\d+)\s*$/)?.[1] ||
    id.match(/(\d+)\s*$/)?.[1] ||
    "";
  const suffix = number ? number.slice(-4).padStart(4, "0") : "0000";
  const prefix = id.toLowerCase().startsWith("suckst") ? "suckst" : "AXsuck";
  return `${prefix}${suffix}`;
}

/**
 * Describe the single-elimination bracket for n players.
 *
 * P = next power of two; the bracket's second round has P/2 slots.
 * Seeds 1..P-n get byes; the remaining N-P/2 first-round matches fill
 * the other slots. Round numbers match the DB convention: max round is
 * the first round, round 1 is the final.
 */
export function describeBracket(playerCount) {
  const n = Math.max(2, Math.floor(Number(playerCount) || 2));
  const size = 1 << Math.ceil(Math.log2(n));
  const firstRoundMatches = n - size / 2;
  const byes = size - n;
  const totalRounds = Math.log2(size);
  const rounds = [];
  let matches = size / 2;

  for (let round = totalRounds; round >= 1; round -= 1, matches /= 2) {
    const isFirst = round === totalRounds;
    rounds.push({
      round,
      matches: isFirst ? firstRoundMatches : matches,
      byes: isFirst ? byes : 0,
    });
  }

  return {
    players: n,
    size,
    firstRoundMatches,
    byes,
    totalRounds,
    totalMatches: n - 1,
    rounds,
  };
}

/**
 * Standard bracket seeding order for `size` slots: 1, size, 2, size-1, ...
 */
export function getSeedingOrder(size) {
  if (size <= 2) return [1, 2];
  const half = getSeedingOrder(size / 2);
  const result = [];
  for (let i = 0; i < half.length; i++) {
    result.push(half[i]);
    result.push(size + 1 - half[i]);
  }
  return result;
}

/**
 * A bye is stored as an auto-completed single-player match: one side is empty,
 * the lone player scored 0:0 and won. Anything else - including a later-round
 * match that is still waiting for its feeder - counts as a real match.
 */
export function isByeMatch(match) {
  const p1 = match.player1_id || null;
  const p2 = match.player2_id || null;
  const lone = p1 || p2;
  if (!lone || (p1 && p2)) return false;
  return (
    String(match.status) === 'completed' &&
    String(match.winner_id) === String(lone) &&
    Number(match.score1) === 0 &&
    Number(match.score2) === 0
  );
}

// Wiring trees. A bracket is compared as a binary tree of real matches, not as
// a per-pair bye tally: the root is the final (DB round 1, key R01M1), a node is
// one real match, and its two child slots are (round + 1, 2p - 1) and
// (round + 1, 2p). A child slot that does not exist or that is a bye is empty.
const EMPTY_SLOT = '-';
const LEAF_NODE = 'L';

/**
 * Encode the slot tree below (round, position) from a `hasMatch(round, position)`
 * predicate. Empty slot = `-`; a node whose two child slots are both empty = `L`;
 * anything else = `(child|child)` with the two child codes sorted first, so the
 * left/right order of a feeder pair never changes the code.
 *
 * Two players who both arrive without a first-round match (both child slots
 * empty) draw exactly like a first-round match on Liquipedia - neither has an
 * inbound line - so both encode as `L`, at any round.
 */
function encodeBracketTree(hasMatch) {
  const encode = (round, position) => {
    if (!hasMatch(round, position)) return EMPTY_SLOT;
    const left = encode(round + 1, position * 2 - 1);
    const right = encode(round + 1, position * 2);
    if (left === EMPTY_SLOT && right === EMPTY_SLOT) return LEAF_NODE;
    return `(${[left, right].sort().join('|')})`;
  };
  return encode(1, 1);
}

/** Wiring tree of the stored bracket; round 0 (third place) is ignored. */

/**
 * The stored bracket counts rounds up from the first round (Liquipedia's R1).
 * The wiring/template helpers below were written when the count ran the other
 * way, and the catalog of Liquipedia templates is keyed that way too, so the
 * boundary converts instead of teaching every helper a second direction.
 */
function toLegacyRounds(matches = []) {
  let total = 0;
  for (const match of matches) {
    const round = Number(match?.round);
    if (round > total) total = round;
  }
  return matches.map((match) => {
    const round = Number(match?.round);
    return round >= 1 ? { ...match, round: total + 1 - round } : match;
  });
}

/** Wiring tree of rows that already use the legacy (final = round 1) numbering. */
function bracketTreeLegacy(matches = []) {
  const bySlot = new Map();
  for (const match of matches || []) {
    const round = Number(match.round);
    if (round >= 1) bySlot.set(`${round}:${Number(match.position)}`, match);
  }
  return encodeBracketTree((round, position) => {
    const match = bySlot.get(`${round}:${position}`);
    return Boolean(match) && !isByeMatch(match);
  });
}

export function bracketTree(rawMatches = []) {
  return bracketTreeLegacy(toLegacyRounds(rawMatches));
}

/**
 * The wiring tree the generator builds for `players` players: byes sit on the
 * top seeds (`getSeedingOrder`), so a first-round match is real only when both
 * of its seeding slots are filled, and every later round is played.
 */
function canonicalWiring(players) {
  const shape = describeBracket(players);
  const firstRound = shape.totalRounds;
  const filled = getSeedingOrder(shape.size).map((seed) => seed <= shape.players);
  const hasMatch = (round, position) => {
    if (round < 1 || round > firstRound || position < 1) return false;
    // Round r holds 2^(r-1) matches; the first round holds size / 2.
    if (position > 2 ** (round - 1)) return false;
    if (round < firstRound) return true;
    return filled[position * 2 - 2] === true && filled[position * 2 - 1] === true;
  };
  return { firstRound, hasMatch };
}

/** Wiring tree of the standard bracket for `players` players. */
export function canonicalBracketTree(players) {
  return encodeBracketTree(canonicalWiring(players).hasMatch);
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

const BRACKET_CATALOG_URL = new URL('./liquipedia-brackets.json', import.meta.url);
let bracketCatalog = null; // null = not read yet, false = missing or unreadable

/**
 * Liquipedia template catalog written by
 * `scripts/refresh-liquipedia-brackets.mjs`: player count -> templates, each
 * with its wiring tree, its layout and its equivalent names. Read once.
 *
 * A deployment without the file keeps exporting the documented template name; the
 * analysis then reports that no wiring could be checked, so the gap is visible in
 * the export comment instead of failing the request.
 */
function liquipediaBracketCatalog() {
  if (bracketCatalog === null) {
    try {
      bracketCatalog = JSON.parse(readFileSync(BRACKET_CATALOG_URL, 'utf8'));
    } catch {
      bracketCatalog = false;
    }
  }
  return bracketCatalog || null;
}

/**
 * Feeds of one template node: `layout[round - 1][index]` holds the indices of the
 * previous Liquipedia round that draw a line into it, -1 meaning no line.
 */
function layoutFeeds(layout, round, index) {
  const feeds = round >= 2 ? layout?.[round - 1]?.[index] : null;
  return (feeds || []).filter((feed) => Number.isInteger(feed) && feed >= 0);
}

/**
 * Placement used when no template is trusted: R1 is the first round, M1..Mn
 * follow the stored position order inside a round. This is the numbering the
 * export used before the template catalog existed.
 */
function positionalPlacement(played) {
  const firstRound = played.length ? Math.max(...played.map((m) => Number(m.round))) : 0;
  const placement = new Map();
  const rounds = [...new Set(played.map((m) => Number(m.round)))].sort((a, b) => b - a);
  for (const round of rounds) {
    played
      .filter((match) => Number(match.round) === round && !isByeMatch(match))
      .sort((a, b) => Number(a.position) - Number(b.position))
      .forEach((match, index) => {
        placement.set(match.id, { r: firstRound - round + 1, m: index + 1 });
      });
  }
  return placement;
}

/**
 * Map every real match onto the slot of one catalog template, or return null when
 * the two wirings are not isomorphic.
 *
 * The DB root is (round 1, position 1) and its children are (round + 1, 2p - 1)
 * and (round + 1, 2p); the template root is `layout[layout.length - 1][0]` and the
 * children of (round, index) are the non -1 entries of `layout[round - 1][index]`.
 * Both sides must agree on the number of children at every node; a pair of
 * children may be swapped, so both pairings are tried.
 */
function matchTemplateSlots(played, entry) {
  const bySlot = new Map();
  for (const match of played) {
    if (isByeMatch(match)) continue;
    bySlot.set(`${Number(match.round)}:${Number(match.position)}`, match);
  }
  const nodeAt = (round, position) => bySlot.get(`${round}:${position}`) || null;
  const layout = entry.layout || [];

  const place = (round, position, templateRound, index) => {
    const match = nodeAt(round, position);
    if (!match) return null;
    const children = [
      [round + 1, position * 2 - 1],
      [round + 1, position * 2],
    ].filter(([childRound, childPosition]) => nodeAt(childRound, childPosition));
    const feeds = layoutFeeds(layout, templateRound, index);
    if (children.length !== feeds.length) return null;

    const placement = new Map([[match.id, { r: templateRound, m: index + 1 }]]);
    if (!children.length) return placement;

    // children[i] takes feeds[pairing[i]]: the pair order inside a match is free.
    const pairings = children.length === 2 ? [[0, 1], [1, 0]] : [[0]];
    for (const pairing of pairings) {
      const sub = new Map(placement);
      let complete = true;
      for (let childIndex = 0; childIndex < children.length; childIndex += 1) {
        const placed = place(
          children[childIndex][0],
          children[childIndex][1],
          templateRound - 1,
          feeds[pairing[childIndex]]
        );
        if (!placed) {
          complete = false;
          break;
        }
        for (const [id, spot] of placed) sub.set(id, spot);
      }
      if (complete) return sub;
    }
    return null;
  };

  return place(1, 1, layout.length, 0);
}

/**
 * Pick the Liquipedia template that draws this bracket and where each match sits
 * inside it.
 *
 * The wiring tree (`bracketTree`) is looked up among the catalog entries for the
 * bracket's own player count; a hit is an exact template, and the returned
 * placement holds the `|R{r}M{m}=` slot of every real match (byes and the round-0
 * third-place match are left out). Templates that share a tree draw identically,
 * so the first hit wins unless the tree belongs to the name
 * `liquipediaBracketTemplate` documents.
 *
 * Without a matching tree (2-player fields, count-only guesses, a shape no
 * template draws) the result degrades to `exact: false`, the documented name for
 * the player count, and the old position-order placement.
 */
function resolveBracketPlacementLegacy(matches = []) {
  const played = (matches || []).filter((match) => Number(match.round) >= 1);
  const players = played.filter((match) => !isByeMatch(match)).length + 1;
  const tree = bracketTreeLegacy(played);
  const fallback = () => ({
    template: liquipediaBracketTemplate(players),
    exact: false,
    placement: positionalPlacement(played),
    aliases: [],
  });

  const entries = liquipediaBracketCatalog()?.players?.[String(players)] || [];
  const documented = liquipediaBracketTemplate(players);
  const entry =
    entries.find((candidate) => candidate.tree === tree && candidate.name === documented) ||
    entries.find((candidate) => candidate.tree === tree);
  if (!entry) return fallback();

  const placement = matchTemplateSlots(played, entry);
  if (!placement) return fallback();

  return {
    template: entry.name,
    exact: true,
    placement,
    aliases: [...(entry.aliases || [])],
  };
}

export function resolveBracketPlacement(rawMatches = []) {
  return resolveBracketPlacementLegacy(toLegacyRounds(rawMatches));
}

/**
 * Name every node whose feeder count differs from the template. Keys follow the
 * export: rKey = firstRound - dbRound + 1, M1..Mn inside a round in position
 * order.
 */
function wiringMismatches(played, canonical, firstRound) {
  // A different round count is a structural defect (`problems` explains it);
  // position keys would then line up against nothing.
  if (canonical.firstRound !== firstRound) return [];

  const bySlot = new Map();
  for (const match of played) {
    bySlot.set(`${Number(match.round)}:${Number(match.position)}`, match);
  }
  const rounds = [...new Set(played.map((m) => Number(m.round)))].sort((a, b) => b - a);
  const inRound = (round) =>
    played
      .filter((m) => Number(m.round) === round)
      .sort((a, b) => Number(a.position) - Number(b.position));

  const mIndex = new Map();
  for (const round of rounds) {
    inRound(round).forEach((match, index) => mIndex.set(`${round}:${Number(match.position)}`, index + 1));
  }
  const isReal = (round, position) => {
    const match = bySlot.get(`${round}:${position}`);
    return Boolean(match) && !isByeMatch(match);
  };
  const slotKey = (round, position) =>
    `R${pad2(firstRound - round + 1)}M${mIndex.get(`${round}:${position}`) ?? position}`;

  const miswired = [];
  for (const round of rounds) {
    const roundKey = firstRound - round + 1;
    inRound(round).forEach((match, index) => {
      const position = Number(match.position);
      const feeders = [position * 2 - 1, position * 2];
      const expected = feeders.filter((p) => canonical.hasMatch(round + 1, p));
      const actual = feeders.filter((p) => isReal(round + 1, p));
      if (actual.length === expected.length) return;

      const here = `第 ${roundKey} 轮 R${pad2(roundKey)}M${index + 1}`;
      const hint =
        expected.length === 1
          ? '（模板在这里是一场首轮对局 + 一个轮空）'
          : expected.length === 0 ? '（模板在这里是两个轮空）' : '';
      if (actual.length < expected.length) {
        const missing = expected.filter((p) => !actual.includes(p)).map((p) => slotKey(round + 1, p));
        const names = [
          match.player1_name || match.player1_id,
          match.player2_name || match.player2_id
        ].filter(Boolean);
        const who = names.length === 2 ? `（${names[0]} vs ${names[1]}）` : '';
        const noSource = actual.length === 0 ? `，该场${who}两名选手都没有首轮对局来源` : '';
        miswired.push(
          `${here} 只有 ${actual.length} 条入线，模板应有 ${expected.length} 条${hint}：${missing.join('、')} 是轮空或没有对局${noSource}`
        );
      } else {
        const feedersText = actual.map((p) => slotKey(round + 1, p)).join('、');
        miswired.push(
          `${here} 有 ${actual.length} 条入线（${feedersText}），模板只有 ${expected.length} 条${hint}`
        );
      }
    });
  }
  return miswired;
}
/**
 * Measure the stored bracket against Liquipedia's single-elimination template.
 * Round 0 (the third-place match) is ignored everywhere.
 *
 * `players` is derived from the bracket itself (played matches + 1), so it can
 * be fed straight into `liquipediaBracketTemplate` instead of guessing from the
 * tournament registration count.
 *
 * Two independent verdicts come out of this, both in Chinese because they are
 * shown in the export comment and the web dialog:
 *
 * - `problems` holds structural defects: no matches at all, a round missing
 *   from 1..firstRound, a bye outside the first round, a wrong slot count, a
 *   wrong first-round match count. No single-elimination template draws that.
 * - `miswired` holds the misplaced lines. Without a catalog template that draws
 *   the stored wiring tree (`bracketTree`), every node whose feeder count differs
 *   from the canonical one (`canonicalBracketTree`) is named with the export key
 *   and what the template would do instead. Only whole-slot rearrangement
 *   survives the comparison: the codes sort sibling children, so the left/right
 *   order inside a pair and the order of pairs are irrelevant.
 *
 * `template` / `aliases` / `placement` come from `resolveBracketPlacement`; the
 * names only differ from `liquipediaBracketTemplate(players)` when the catalog
 * found a template with this exact wiring.
 *
 * `standard` is true only when such a template exists and `problems` is empty -
 * a bend is either a misplaced line or a shape no template draws, and neither
 * replaces the other.
 */
export function analyzeBracketShape(rawMatches = []) {
  const matches = toLegacyRounds(rawMatches);
  const played = (matches || []).filter((m) => Number(m.round) >= 1);
  const totalMatches = played.filter((m) => !isByeMatch(m)).length;
  const players = totalMatches + 1;
  const firstRound = played.length ? Math.max(...played.map((m) => Number(m.round))) : 0;
  const size = 2 ** firstRound;

  const byRound = new Map();
  for (const match of played) {
    const round = Number(match.round);
    if (!byRound.has(round)) byRound.set(round, []);
    byRound.get(round).push(match);
  }

  // First round (highest DB round) first, the way the export keys R1M1..
  const rounds = [...byRound.keys()].sort((a, b) => b - a).map((round) => {
    const roundMatches = byRound.get(round);
    const byes = roundMatches.filter((m) => isByeMatch(m)).length;
    const playedMatches = roundMatches.length - byes;
    return { round, matches: playedMatches, byes, slots: playedMatches + byes };
  });

  const problems = [];
  if (!played.length) {
    problems.push('对阵还没有任何对局');
  } else {
    for (let round = 1; round <= firstRound; round += 1) {
      if (!byRound.has(round)) {
        problems.push(`缺少第 ${round} 轮：轮次必须从 1 到 ${firstRound} 连续`);
      }
    }

    const half = size / 2;
    for (const round of rounds) {
      if (round.round === firstRound) continue;
      const expected = 2 ** (round.round - 1);
      if (round.matches !== expected) {
        problems.push(`第 ${round.round} 轮有 ${round.matches} 场对局，应为 ${expected} 场`);
      }
      if (round.byes > 0) {
        problems.push(`第 ${round.round} 轮有 ${round.byes} 个轮空：轮空只允许出现在第一轮`);
      }
    }

    const first = rounds.find((round) => round.round === firstRound);
    if (first.slots !== half) {
      problems.push(`第一轮有 ${first.slots} 个槽位（对局 + 轮空），应为 ${half} 个`);
    }
    const expectedMatches = players - half;
    if (first.matches !== expectedMatches) {
      problems.push(`第一轮 ${first.matches} 场对局，${players} 人应为 ${expectedMatches} 场`);
    }
  }

  // Wiring verdict: the bracket is drawable only when a catalog template has the
  // stored wiring tree, so the pair order and the slot order inside a pair never
  // matter. Without such a template the misplaced lines are named against the
  // canonical tree, which is what the export will then be guessed from.
  const resolved = resolveBracketPlacementLegacy(played);
  let miswired = [];
  if (!resolved.exact) {
    miswired = wiringMismatches(played, canonicalWiring(players), firstRound);
    if (!miswired.length && !problems.length) {
      miswired.push(
        `模板库里没有 ${players} 人对阵的连线：导出按轮次和对局位置顺序编号，请人工核对连线`
      );
    }
  }

  return {
    players,
    totalMatches,
    firstRound,
    size,
    byes: rounds.find((round) => round.round === firstRound)?.byes || 0,
    rounds,
    template: resolved.template,
    standard: resolved.exact && problems.length === 0,
    problems,
    miswired,
    aliases: resolved.aliases,
    placement: resolved.placement,
  };
}

/**
 * Find a first-round bye that can accept a late entrant without changing the
 * bracket's shape. Returns `{ match, nextMatch, slotKey }` or `null`; the route
 * maps `null` to 409.
 *
 * A generated bye is an auto-completed last-round match with exactly one player
 * (the other slot is empty). It stays open only while the downstream match has
 * no result and is not the live match; the lone player may already be pre-filled
 * in the downstream slot, and that slot is cleared before the late match starts.
 *
 * Structure rule: the bye's partner slot in the same pair (same
 * ceil(position / 2)) must also be a bye. Filling a bye whose pair mate is a
 * real match would hand the next-round match two played feeders and leave the
 * mirrored match holding two byes, a shape no Liquipedia single-elimination
 * template can draw; such a pair keeps its `1 match + 1 bye` feed and returns
 * `null` instead.
 *
 * `playerSeeds` + `lastByeSeed` keep the late entrant on the normal seeding path:
 * the new player is the last seed (n+1) and must face the last bye (seed P-n).
 */
export function findLateEntrySlot(
  matches = [],
  { activeMatchId = null, playerSeeds = null, lastByeSeed = null } = {}
) {
  if (!matches.length) return null;

  const firstRound = Math.max(...matches.map((m) => Number(m.round) || 0));
  const activeId = activeMatchId == null ? null : String(activeMatchId);
  const seedOf = (id) => {
    if (!playerSeeds || id == null) return null;
    const seed = typeof playerSeeds.get === 'function'
      ? playerSeeds.get(id)
      : playerSeeds[id];
    return seed == null ? null : Number(seed);
  };

  const candidates = matches
    .filter((m) => Number(m.round) === firstRound)
    .filter((m) => {
      const p1 = m.player1_id || null;
      const p2 = m.player2_id || null;
      const lone = p1 || p2;
      return (
        Boolean(lone) &&
        (!p1 || !p2) &&
        m.status === 'completed' &&
        String(m.winner_id) === String(lone) &&
        Number(m.score1) === 0 &&
        Number(m.score2) === 0
      );
    });

  // A bye may only be filled when its partner slot in the same pair is also a
  // bye (see the structure rule above).
  const byPosition = new Map(
    matches
      .filter((m) => Number(m.round) === firstRound)
      .map((m) => [Number(m.position), m])
  );
  const pairMateIsBye = (match) => {
    const position = Number(match.position);
    const mate = byPosition.get(position % 2 === 1 ? position + 1 : position - 1);
    return Boolean(mate) && isByeMatch(mate);
  };

  const open = [];
  for (const match of candidates) {
    if (!pairMateIsBye(match)) continue;
    const lone = match.player1_id || match.player2_id;
    const nextRound = Number(match.round) - 1;
    if (nextRound < 1) continue;

    const nextPosition = Math.ceil(Number(match.position) / 2);
    const nextMatch = matches.find(
      (m) => Number(m.round) === nextRound && Number(m.position) === nextPosition
    );
    if (!nextMatch || nextMatch.status !== 'pending' || nextMatch.winner_id) continue;
    if (activeId != null && String(nextMatch.id) === activeId) continue;

    const slotKey = Number(match.position) % 2 === 1 ? 'player1_id' : 'player2_id';
    if (String(nextMatch[slotKey] || '') !== String(lone)) continue;

    open.push({ match, nextMatch, slotKey, byeSeed: seedOf(lone) });
  }

  if (!open.length) return null;

  open.sort((a, b) => {
    if (lastByeSeed != null) {
      const target = Number(lastByeSeed);
      const aExact = a.byeSeed === target ? 0 : 1;
      const bExact = b.byeSeed === target ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
    }
    const aSeed = a.byeSeed ?? Number.NEGATIVE_INFINITY;
    const bSeed = b.byeSeed ?? Number.NEGATIVE_INFINITY;
    if (aSeed !== bSeed) return bSeed - aSeed;
    return Number(a.match.position) - Number(b.match.position);
  });

  const { match, nextMatch, slotKey } = open[0];
  return { match, nextMatch, slotKey };
}
