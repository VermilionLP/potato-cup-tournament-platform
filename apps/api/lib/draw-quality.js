import { describeBracket, getSeedingOrder } from './bracket.js';
import { BASE_MMR, expectedScore } from './ladder.js';

/**
 * Draw quality for a single-elimination bracket.
 *
 * A bracket is scored by how lopsided each round's matches are expected to be:
 * the final is weighted heaviest (0.55), the semifinals next (0.30) and the
 * earlier rounds share the rest (0.15), so "keep the final close" wins over
 * "keep the first round close" when the two disagree (they always do: pairing
 * the first round tightly is what pushes the best players into one half).
 *
 * "Lopsided" (悬殊) is measured in MMR: a match whose two sides can be
 * DRAW_GAP_THRESHOLD apart counts as a blowout. Every match is evaluated
 * against the probability of who actually reaches it, so a first-round mismatch
 * only counts when its winner is likely to meet a fixed opponent in round two.
 */

/** 悬殊判定线：MMR 相差 200 以上算一场悬殊对局。 */
export const DRAW_GAP_THRESHOLD = 200;

/** 各轮权重：决赛 0.60、半决赛 0.25、其余轮次平分 0.15。 */
export function roundWeights(roundCount) {
  const count = Math.max(0, Math.floor(roundCount));
  const weights = new Array(count).fill(0);
  if (count <= 0) return weights;
  if (count === 1) {
    weights[0] = 1;
    return weights;
  }
  weights[count - 1] = 0.6;
  weights[count - 2] = 0.25;
  const rest = 0.15 / Math.max(1, count - 2);
  for (let i = 0; i < count - 2; i += 1) weights[i] = rest;
  if (count === 2) weights[0] = 0.15;
  return weights;
}

/** 选手参与评分的 MMR：未定级按基准 3000，与种子排序同口径。 */
export function drawRatingOf(player) {
  const rating = Number(player?.rating);
  return Number.isFinite(rating) ? rating : BASE_MMR;
}

/**
 * Strength used for match probabilities: the MMR shrunk towards the base by how
 * many games it rests on, `3000 + (MMR - 3000) * games / (games + 5)`.
 *
 * A one-game 3085 is not a 3085-level player yet, and treating it as one is what
 * makes a projected bracket claim a mismatch that does not exist. Displays keep
 * using the raw MMR, so only the probabilities (and through them the rounds in
 * which players are expected to meet) react to this.
 */
export const SHRINK_GAMES = 5;

export function drawStrengthOf(player) {
  // `strength` is the MMR / rating-lab blend the repo hands in; the shrink below
  // still applies, and displayed gaps keep using raw MMR.
  const blended = Number(player?.strength);
  const rating = Number.isFinite(blended) ? blended : drawRatingOf(player);
  const games = Number(player?.games);
  if (!Number.isFinite(games) || games <= 0) return BASE_MMR;
  return BASE_MMR + (rating - BASE_MMR) * (games / (games + SHRINK_GAMES));
}

/** Head-to-head blend: worth `games / (games + 4)`, capped at 0.35. */
const H2H_SHRINK = 4;
const H2H_MAX_WEIGHT = 0.35;

function headToHeadRecord(headToHead, idA, idB) {
  if (!headToHead || idA == null || idB == null) return null;
  const key = String(idA) < String(idB) ? idA + '|' + idB : idB + '|' + idA;
  const record =
    typeof headToHead.get === 'function' ? headToHead.get(key) : headToHead[key];
  if (!record) return null;
  const games = Number(record.games) || 0;
  return games > 0 ? { games, wins: record.wins || {} } : null;
}

function winsOf(record, id) {
  const wins = record?.wins;
  if (!wins) return 0;
  if (typeof wins.get === 'function') return Number(wins.get(id)) || 0;
  return Number(wins[id]) || 0;
}

/**
 * Probability that A beats B in a single game: Elo from the shrunk strength,
 * pulled towards the pair's own record when they have played before.
 */
function gameWinProbability(strengthA, strengthB, idA, idB, headToHead) {
  const elo = expectedScore(strengthA, strengthB);
  const record = headToHeadRecord(headToHead, idA, idB);
  if (!record) return elo;
  const share = (winsOf(record, idA) + 1) / (record.games + 2);
  const weight = Math.min(H2H_MAX_WEIGHT, record.games / (record.games + H2H_SHRINK));
  return elo * (1 - weight) + share * weight;
}

/** i 战胜 j 的概率；败者晋级赛里晋级者是小局败者，因此概率取反。 */
function advanceProb(strengthA, strengthB, idA, idB, loserAdvances, headToHead) {
  const win = gameWinProbability(strengthA, strengthB, idA, idB, headToHead);
  return loserAdvances ? 1 - win : win;
}

/**
 * Probability that playerA advances past playerB — the single number the whole
 * scorer is built on, exported so the shrink and the head-to-head blend can be
 * checked without a bracket around them.
 */
export function matchupProbability(playerA, playerB, options = {}) {
  const { loserAdvances = true, headToHead = null } = options;
  return advanceProb(
    drawStrengthOf(playerA),
    drawStrengthOf(playerB),
    playerA?.id,
    playerB?.id,
    loserAdvances,
    headToHead
  );
}

/**
 * Bracket slots for a seed order.
 *
 * `seeds` holds the players in seed order (seed 1 first); the returned
 * `slotIndex[i]` is the index into `seeds` that sits in bracket slot i, or -1
 * for an empty slot (a bye). Slots follow `getSeedingOrder`, so slot 0 holds
 * seed 1 and its neighbour holds the last seed.
 */
export function seedSlots(seeds = []) {
  const shape = describeBracket(seeds.length);
  const order = getSeedingOrder(shape.size);
  return {
    shape,
    slotIndex: order.map((seed) => (seed <= seeds.length ? seed - 1 : -1)),
    order,
  };
}

/**
 * Score one seed order.
 *
 * `seeds: [{ id, rating }]` in seed order. Returns per-round expected gap and
 * blowout probability plus the weighted `score` (0..100, higher is better) and
 * `firstRound` pairs for display.
 */
export function analyzeDraw(seeds = [], options = {}) {
  const {
    loserAdvances = true,
    gapThreshold = DRAW_GAP_THRESHOLD,
    headToHead = null,
    fatigueOf = null,
  } = options;
  const players = (seeds || []).filter(Boolean);
  if (players.length < 2) {
    throw new Error('analyzeDraw needs at least 2 players');
  }
  // Gaps stay in raw MMR (that is what the organizer reads); probabilities use
  // the shrunken strength and the pair's own record.
  const ratings = players.map(drawRatingOf);
  const strengths = players.map((player) => player.strength ?? drawStrengthOf(player));
  // Normalising spread: a round is "lopsided" in proportion to how much of the
  // field's own rating range it spans, so a flat field never scores badly.
  const spread = Math.max(1, Math.max(...ratings) - Math.min(...ratings));
  const { shape, slotIndex, order } = seedSlots(players);

  // Winning-probability mass of every player per slot: Map(playerIndex -> prob).
  let dist = slotIndex.map((index) => new Map(index >= 0 ? [[index, 1]] : []));

  const levels = [];
  const bracketLevels = [];
  // Slot distributions of the first two rounds, kept only when the caller asked
  // for novelty: byes push real openers into round two, and a pair that happens
  // with 60% probability should count 60% of its familiarity.
  const openingDists = [];
  let finalLeft = null;
  let finalRight = null;
  for (let round = shape.totalRounds; round >= 1; round -= 1) {
    const next = [];
    const matchRows = [];
    let matches = 0;
    let gapSum = 0;
    let blowSum = 0;
    for (let m = 0; m < dist.length; m += 2) {
      const left = dist[m];
      const right = dist[m + 1];
      if (left.size === 0 && right.size === 0) {
        next.push(new Map());
        continue;
      }
      // A bye advances on its own and is not a played match.
      if (left.size === 0 || right.size === 0) {
        const byeRow = describeMatch(m / 2 + 1, left, right, players, strengths, loserAdvances, headToHead);
        if (byeRow) matchRows.push(byeRow);
        next.push(left.size === 0 ? right : left);
        continue;
      }
      matches += 1;
      const merged = new Map();
      for (const [i, aShare] of left) {
        for (const [j, bShare] of right) {
          const share = aShare * bShare;
          if (share <= 0) continue;
          const gap = Math.abs(ratings[i] - ratings[j]);
          gapSum += share * gap;
          if (gap >= gapThreshold) blowSum += share;
          const { id: idA } = players[i];
          const { id: idB } = players[j];
          merged.set(
            i,
            (merged.get(i) || 0) + share * advanceProb(strengths[i], strengths[j], idA, idB, loserAdvances, headToHead)
          );
          merged.set(
            j,
            (merged.get(j) || 0) + share * advanceProb(strengths[j], strengths[i], idB, idA, loserAdvances, headToHead)
          );
        }
      }
      if (dist.length === 2) {
        finalLeft = left;
        finalRight = right;
      }
      if (typeof fatigueOf === 'function' && round >= shape.totalRounds - 1) {
        openingDists.push([left, right]);
      }
      matchRows.push(
        describeMatch(m / 2 + 1, left, right, players, strengths, loserAdvances, headToHead)
      );
      next.push(merged);
    }
    // the preview numbers rounds the Liquipedia way: R1 is the first round
    bracketLevels.push({ round: shape.totalRounds - round + 1, matches: matchRows });
    levels.push({
      round: shape.totalRounds - round + 1,
      matches,
      expectedGap: matches ? gapSum / matches : 0,
      blowoutProb: matches ? blowSum / matches : 0,
      // Severity: how much of the field's full rating spread shows up in this
      // round, capped at 1. Continuous, so two candidates rarely tie.
      severity: matches ? Math.min(1, gapSum / matches / spread) : 0,
    });
    dist = next;
  }

  // levels[0] is the first round (DB round = totalRounds), the last entry is the final.
  const rounds = levels;
  const weights = roundWeights(rounds.length);
  const severity = rounds.reduce((sum, row, index) => sum + weights[index] * row.severity, 0);

  // Fun objective: early rounds are about meeting somebody new, not about a
  // near-even win rate - the strongest players beat everyone, so "51:49 in round
  // one" mostly means the same two friends meet again. The tail rounds keep the
  // balance term because those are the matches people watch.
  const pairFatigue = (leftDist, rightDist) => {
    let expected = 0;
    let mass = 0;
    for (const [i, leftShare] of leftDist) {
      for (const [j, rightShare] of rightDist) {
        const share = leftShare * rightShare;
        if (!share) continue;
        expected += share * (fatigueOf(players[i].id, players[j].id) || 0);
        mass += share;
      }
    }
    return mass > 0 ? expected / mass : null;
  };
  const openingFatigue = openingDists
    .map(([leftDist, rightDist]) => pairFatigue(leftDist, rightDist))
    .filter((value) => value != null);
  const meanFatigue =
    typeof fatigueOf === 'function' && openingFatigue.length
      ? openingFatigue.reduce((sum, value) => sum + value, 0) / openingFatigue.length
      : 0;
  const novelty = typeof fatigueOf === 'function' ? 1 / (1 + meanFatigue) : null;
  const semiSeverity = rounds.length >= 2 ? rounds[rounds.length - 2].severity : 0;
  const finalSeverity = rounds.length >= 1 ? rounds[rounds.length - 1].severity : 0;
  const funScore =
    novelty == null
      ? null
      : 100 * (0.35 * novelty + 0.25 * (1 - semiSeverity) + 0.4 * (1 - finalSeverity));
  const blowoutProb = rounds.reduce((sum, row, index) => sum + weights[index] * row.blowoutProb, 0);
  const halfSize = shape.size / 2;

  return {
    playerCount: players.length,
    size: shape.size,
    byes: shape.byes,
    totalRounds: shape.totalRounds,
    gapThreshold,
    seedOrder: players.map((player) => player.id),
    rounds,
    final: rounds[rounds.length - 1],
    semifinal: rounds.length >= 2 ? rounds[rounds.length - 2] : null,
    firstRound: Array.from({ length: halfSize }, (_, index) => {
      const a = order[index * 2] - 1;
      const b = order[index * 2 + 1] - 1;
      return [
        a >= 0 && a < players.length ? players[a].id : null,
        b >= 0 && b < players.length ? players[b].id : null,
      ];
    }),
    /** 逐轮的对阵预测：每场最可能的双方、各自到这里来的概率、以及该场胜负概率（不是结果） */
    bracket: bracketLevels,
    /** 最可能的决赛对阵：谁 vs 谁、概率多大、两人历史交手如何 */
    finalPairing: likelyFinalPairing(finalLeft, finalRight, players, ratings, headToHead),
    /** 加权后各轮的总差距（0 = 每轮都五五开，1 = 每轮都是最悬殊对阵） */
    severity,
    /** 加权后各轮出现悬殊对局（差距 ≥ gapThreshold）的概率 */
    blowoutProb,
    score: 100 * (1 - severity),
    /** 首轮新鲜度 0..1（1 = 全是没怎么打过的对手）；没有疲劳度函数时为 null */
    novelty,
    /** 趣味分：首轮新鲜度 0.35，半决赛均衡 0.25，决赛均衡 0.40 */
    funScore,
  };
}

/**
 * The single most likely final pairing of the two finalist slots, with its own
 * head-to-head record so a projected "close final" can be checked against how
 * those two have actually played each other.
 */
function likelyFinalPairing(left, right, players, ratings, headToHead) {
  if (!left || !right || !left.size || !right.size) return null;
  let best = null;
  for (const [i, aShare] of left) {
    for (const [j, bShare] of right) {
      const probability = aShare * bShare;
      if (!best || probability > best.probability) best = { i, j, probability };
    }
  }
  if (!best) return null;
  const a = players[best.i];
  const b = players[best.j];
  const record = headToHeadRecord(headToHead, a.id, b.id);
  return {
    a: a.id,
    b: b.id,
    probability: best.probability,
    mmrGap: Math.abs(ratings[best.i] - ratings[best.j]),
    headToHead: record
      ? {
          games: record.games,
          wins: { [a.id]: winsOf(record, a.id), [b.id]: winsOf(record, b.id) },
        }
      : null,
  };
}

/** The single most likely occupant of one slot distribution. */
function mostLikely(dist) {
  let best = null;
  for (const [index, share] of dist) {
    if (!best || share > best.share) best = { index, share };
  }
  return best;
}

/**
 * One match of the projected bracket: the most likely player in each slot, how
 * likely each of them is to be there at all, and the head-to-head match
 * probability of that specific pairing. Nothing here is a result - it is what
 * the model expects to happen if the bracket is played out.
 */
function describeMatch(position, left, right, players, strengths, loserAdvances, headToHead) {
  const a = mostLikely(left);
  const b = mostLikely(right);
  if (!a || !b) {
    const lone = a || b;
    if (!lone) return null;
    return {
      position,
      a: players[lone.index].id,
      b: null,
      pA: 1,
      pB: 0,
      aReach: 1,
      bReach: 0,
      bye: true,
    };
  }
  const pA = advanceProb(
    strengths[a.index],
    strengths[b.index],
    players[a.index].id,
    players[b.index].id,
    loserAdvances,
    headToHead
  );
  return {
    position,
    a: players[a.index].id,
    b: players[b.index].id,
    pA,
    pB: 1 - pA,
    aReach: a.share,
    bReach: b.share,
  };
}

/**
 * Deterministic 0..1 source derived from a key. Automatic seeding uses it so
 * the same entry list always draws the same bracket instead of reshuffling
 * every time somebody registers.
 */
export function seededRng(key) {
  const text = String(key);
  let seed = 0;
  for (let i = 0; i < text.length; i += 1) {
    seed = (Math.imul(seed, 31) + text.charCodeAt(i)) | 0;
  }
  return function rng() {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Best bracket this field allows, searched as far as its size makes affordable:
 * a field of up to eight players is enumerated outright (n! arrangements, so the
 * answer is the true optimum), a larger one gets a sample proportional to how
 * cheap its scoring is plus pairwise hill climbing. Both are deterministic for
 * one entry list, so an automatic draw never depends on which random samples
 * happened to come up - and the effort scales with the field instead of being a
 * fixed 200 tries no matter what.
 */
export const EXHAUSTIVE_LIMIT = 8;

/**
 * How much score an automatic draw may give up so it is not the same bracket
 * every week: half a point out of 100, which on a real 10-player field still
 * leaves dozens of acceptable brackets to rotate through.
 */
export const DEFAULT_TOLERANCE = 0.5;

/** What one first-round rematch against a recent opponent costs the ranking. */
export const DEFAULT_REPEAT_PENALTY = 1;

/** What one first-round same-race match costs the ranking. */
export const DEFAULT_RACE_PENALTY = 0.75;

function* permutationsOf(list) {
  if (list.length <= 1) {
    yield list;
    return;
  }
  for (let i = 0; i < list.length; i += 1) {
    const rest = [...list.slice(0, i), ...list.slice(i + 1)];
    for (const tail of permutationsOf(rest)) yield [list[i], ...tail];
  }
}

/**
 * Measured cost of one drawCandidates attempt (shuffle + canonical key + score)
 * by field size, in µs, 2026-12-12 on this box.
 */
const SCORE_COST_US = [
  [8, 37],
  [16, 39],
  [32, 125],
  [64, 208],
  [128, 620],
];

function estimatedScoreCost(playerCount) {
  if (playerCount <= SCORE_COST_US[0][0]) return SCORE_COST_US[0][1];
  for (let i = 1; i < SCORE_COST_US.length; i += 1) {
    const [size, cost] = SCORE_COST_US[i];
    const [previousSize, previousCost] = SCORE_COST_US[i - 1];
    if (playerCount <= size) {
      const t = (playerCount - previousSize) / (size - previousSize);
      return previousCost + t * (cost - previousCost);
    }
  }
  return SCORE_COST_US[SCORE_COST_US.length - 1][1];
}

/**
 * How many draws the candidate list should sample: as many as fit a fixed time
 * budget, because 200 was leaving quality on the table for a few milliseconds.
 * Measured on the dialog's list (best of N, keep 5): 200 -> 800 buys 0.4-0.6
 * points, 800 -> 5000 buys 0.05. The floor keeps a 128-player field honest;
 * the cap stops a big field from paying for samples it cannot use.
 */
export function candidateAttemptsFor(playerCount, { budgetMs = 90 } = {}) {
  const cost = estimatedScoreCost(playerCount);
  return Math.max(300, Math.min(2500, Math.floor((budgetMs * 1000) / cost)));
}

/** Sample budget for a field too large to enumerate: cheap scores buy more tries. */
export function sampleBudgetFor(playerCount) {
  return Math.max(200, Math.min(2000, Math.round(400 + 40 * playerCount)));
}

export function optimizeDraw(players = [], options = {}) {
  const {
    loserAdvances = true,
    gapThreshold = DRAW_GAP_THRESHOLD,
    headToHead = null,
    rng = Math.random,
    sampleBudget = null,
    tolerance = 0,
    recentPairs = null,
    races = null,
    repeatPenalty = 1,
    racePenalty = 0,
  } = options;
  const pool = (players || []).filter(Boolean);
  if (pool.length < 2) throw new Error('optimizeDraw needs at least 2 players');

  const analyze = (order) =>
    analyzeDraw(order, { loserAdvances, gapThreshold, headToHead });

  // A first-round rematch against someone from the last couple of events loses
  // `repeatPenalty` points: the draw then prefers an equally good bracket that
  // does not hand the same pair to each other again.
  const repeatsIn = (order) => {
    if (!recentPairs || !recentPairs.size) return 0;
    let hits = 0;
    for (const [left, right] of firstRoundPairs(order)) {
      if (!left || !right) continue;
      const key = String(left) < String(right) ? left + '|' + right : right + '|' + left;
      if (recentPairs.has(key)) hits += 1;
    }
    return hits;
  };
  // Same-race openings are the other thing a draw can avoid: a Protoss heavy
  // field otherwise fills the first round with mirrors. Unknown or random races
  // ("U", "R") never count as a match, so a field without race data is unaffected.
  const knownRace = (value) => {
    if (!value) return null;
    const upper = String(value).toUpperCase();
    return ['T', 'P', 'Z'].includes(upper) ? upper : null;
  };
  const raceOf = (player) => {
    const raw = races ? races.get?.(player.id) ?? races[player.id] ?? races[player.id] : null;
    const entry = raw ?? player.race ?? null;
    if (!entry) return null;
    if (typeof entry === 'string') return { main: knownRace(entry), alternates: [] };
    return {
      main: knownRace(entry.main ?? entry.race),
      alternates: (entry.alternates || []).map(knownRace).filter(Boolean),
    };
  };
  // A mirror only counts as avoidable-avoidance when neither side can switch:
  // a player with a usable off-race turns the same-race draw into a normal series,
  // so those pairs are not penalised.
  const isMirror = (left, right) => {
    const a = raceOf(left);
    const b = raceOf(right);
    if (!a?.main || !b?.main || a.main !== b.main) return false;
    const aCanSwitch = a.alternates.some((race) => race !== a.main);
    const bCanSwitch = b.alternates.some((race) => race !== b.main);
    return !aCanSwitch && !bCanSwitch;
  };
  const mirrorsIn = (order) => {
    if (!racePenalty) return 0;
    const byId = new Map(pool.map((player) => [player.id, player]));
    let hits = 0;
    for (const pair of firstRoundPairs(order)) {
      const left = pair[0] ? byId.get(pair[0]) : null;
      const right = pair[1] ? byId.get(pair[1]) : null;
      if (!left || !right) continue;
      if (isMirror(left, right)) hits += 1;
    }
    return hits;
  };
  const scoreOf = (order) =>
    analyze(order).score - repeatPenalty * repeatsIn(order) - racePenalty * mirrorsIn(order);
  const exhaustive = pool.length <= EXHAUSTIVE_LIMIT;

  // Scores only while searching: an analysis carries a whole projected bracket
  // and keeping thousands of them would be waste. The winner is analysed once.
  const band = [];
  let bestScore = Number.NEGATIVE_INFINITY;
  let bestOrder = null;
  let budget = 0;
  const note = (order, score) => {
    budget += 1;
    if (score > bestScore) {
      bestScore = score;
      bestOrder = order;
    }
    if (tolerance > 0) {
      band.push({ order, score });
      if (band.length > 6000) {
        const floor = bestScore - tolerance;
        const kept = band.filter((entry) => entry.score >= floor);
        band.length = 0;
        band.push(...kept);
      }
    }
  };

  if (exhaustive) {
    // A full field can be walked one bracket per mirror class; a field with byes
    // cannot, so it enumerates every seed order instead (cheap at these sizes).
    const walk = isFullBracket(pool.length) ? canonicalOrders(pool) : permutationsOf(pool);
    for (const arrangement of walk) {
      const order = arrangement.filter(Boolean);
      note(order, scoreOf(order));
    }
  } else {
    const attempts = sampleBudget ?? sampleBudgetFor(pool.length);
    const drawn = drawCandidates(pool, {
      attempts,
      keep: 1,
      loserAdvances,
      gapThreshold,
      headToHead,
      rng,
    });
    budget += drawn.considered;
    const byId = new Map(pool.map((player) => [player.id, player]));
    const sampled = drawn.candidates[0].seedOrder.map((id) => byId.get(id));
    note(sampled, scoreOf(sampled));

    // Hill climb: every pairwise swap until a full pass finds no improvement.
    let current = sampled;
    let currentScore = scoreOf(sampled);
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < current.length; i += 1) {
        for (let j = i + 1; j < current.length; j += 1) {
          const next = [...current];
          [next[i], next[j]] = [next[j], next[i]];
          const score = scoreOf(next);
          note(next, score);
          if (score > currentScore + 1e-9) {
            current = next;
            currentScore = score;
            improved = true;
          }
        }
      }
    }
  }

  // `tolerance` is the freedom knob: 0 always takes the optimum, which makes the
  // same entry list draw the same bracket every week. Anything inside the band
  // counts as "close enough" and is drawn from with `rng`, so the same field can
  // produce a different - equally acceptable - bracket from one event to the next.
  const floor = bestScore - tolerance;
  const inBand = tolerance > 0 ? band.filter((entry) => entry.score >= floor - 1e-9) : [];
  const chosen =
    inBand.length > 0
      ? inBand[Math.min(inBand.length - 1, Math.floor(rng() * inBand.length))]
      : { order: bestOrder, score: bestScore };

  const analysis = analyze(chosen.order);
  const repeats = repeatsIn(chosen.order);
  const mirrors = mirrorsIn(chosen.order);
  return {
    ...analysis,
    order: chosen.order.map((player) => player.id),
    exhaustive,
    evaluations: budget,
    tolerance,
    bandSize: inBand.length,
    repeats,
    mirrors,
    /** Ranking value: quality minus the rematch and same-race penalties. */
    utility: analysis.score - repeatPenalty * repeats - racePenalty * mirrors,
    bestScore,
  };
}

/**
 * Canonical key of one bracket: every node keeps its two sides sorted, so a
 * bracket and its mirror images share a key. A match merges its two slots
 * symmetrically, so the score cannot tell those orders apart either.
 */
export function canonicalKey(slots = []) {
  let level = slots.map((id) => (id == null ? '' : String(id)));
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const pair = [level[i], level[i + 1]].sort();
      next.push('(' + pair[0] + '|' + pair[1] + ')');
    }
    level = next;
  }
  return level[0] ?? '';
}

/** First-round pairs of a seed order (ids), byes included as nulls. */
export function firstRoundPairs(seedOrder = []) {
  const { slotIndex } = seedSlots(seedOrder);
  const idOf = (entry) => {
    if (entry == null) return null;
    return typeof entry === 'string' ? entry : entry.id ?? null;
  };
  const slots = slotIndex.map((index) => (index >= 0 ? idOf(seedOrder[index]) : null));
  const pairs = [];
  for (let i = 0; i < slots.length; i += 2) pairs.push([slots[i], slots[i + 1]]);
  return pairs;
}

/** Canonical key of the bracket a seed order draws (see canonicalKey). */
export function bracketKeyOf(seedOrder = []) {
  const { slotIndex } = seedSlots(seedOrder);
  return canonicalKey(
    slotIndex.map((index) => {
      if (index < 0) return null;
      const entry = seedOrder[index];
      if (entry == null) return null;
      return typeof entry === 'string' ? entry : entry.id ?? null;
    }),
  );
}

/** A field with no byes is exactly a power of two: 4, 8, 16, 32. */
export function isFullBracket(playerCount) {
  return playerCount >= 2 && (playerCount & (playerCount - 1)) === 0;
}

/**
 * Every distinct bracket of a full field, once (315 for eight players against
 * 40320 seed orders). Players go on seeds in order and a node is rejected as
 * soon as its two child keys are out of order, so exactly one representative of
 * each bracket survives. Only valid without byes: a bye seat breaks the
 * symmetry (a flip would park a player on a seat that cannot hold one).
 */
function* canonicalOrders(pool) {
  const { shape, order } = seedSlots(pool);
  const size = shape.size;
  const slotOfSeed = new Map(order.map((seed, slot) => [seed, slot]));
  const slots = new Array(size).fill(null);
  const decided = new Array(size).fill(false);
  const keys = new Map();

  const settle = (from, length) => {
    const cached = keys.get(from + ':' + length);
    if (cached !== undefined) return cached;
    for (let i = from; i < from + length; i += 1) if (!decided[i]) return undefined;
    if (length === 1) {
      const player = slots[from];
      const key = player ? player.id : '';
      keys.set(from + ':1', key);
      return key;
    }
    const half = length / 2;
    const left = settle(from, half);
    const right = settle(from + half, half);
    if (left === undefined || right === undefined) return undefined;
    const key = '(' + [left, right].sort().join('|') + ')';
    keys.set(from + ':' + length, key);
    return key;
  };

  const consistent = (slot) => {
    for (let length = 2; length <= size; length *= 2) {
      const from = slot - (slot % length);
      let ready = true;
      for (let i = from; i < from + length; i += 1) {
        if (!decided[i]) {
          ready = false;
          break;
        }
      }
      if (!ready) continue;
      const half = length / 2;
      const left = settle(from, half);
      const right = settle(from + half, half);
      if (left === undefined || right === undefined) continue;
      if (left > right) return false;
    }
    return true;
  };

  const used = new Array(pool.length).fill(false);
  function* assign(seed) {
    if (seed > pool.length) {
      yield [...slots];
      return;
    }
    const slot = slotOfSeed.get(seed);
    for (let index = 0; index < pool.length; index += 1) {
      if (used[index]) continue;
      used[index] = true;
      slots[slot] = pool[index];
      decided[slot] = true;
      if (consistent(slot)) yield* assign(seed + 1);
      keys.clear();
      decided[slot] = false;
      slots[slot] = null;
      used[index] = false;
    }
  }

  yield* assign(1);
}

function shuffleInPlace(list, rng) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/**
 * Draw `attempts` fully random seed orders and keep the `keep` best-scoring
 * distinct ones, highest score first. Randomness is untouched (every draw is a
 * uniform shuffle); the score only decides which of them the organizer is
 * offered, so a lopsided draw can be filtered out instead of being played.
 */
export function drawCandidates(players = [], options = {}) {
  const {
    attempts = 400,
    keep = 5,
    loserAdvances = true,
    gapThreshold = DRAW_GAP_THRESHOLD,
    headToHead = null,
    rng = Math.random,
    fatigueOf = null,
  } = options;
  const pool = (players || []).filter(Boolean);
  if (pool.length < 2) throw new Error('drawCandidates needs at least 2 players');

  // Dedupe by bracket, not by seed order: two mirrored seed orders draw the same
  // matches, so listing both would waste one of the organizer's five choices.
  const seen = new Set();
  const draws = [];
  const limit = Math.max(1, Math.floor(attempts));
  for (let attempt = 0; attempt < limit * 3 && draws.length < limit; attempt += 1) {
    const order = shuffleInPlace([...pool], rng);
    const { slotIndex } = seedSlots(order);
    const key = canonicalKey(
      slotIndex.map((index) => (index >= 0 ? order[index].id : null)),
    );
    if (seen.has(key)) continue;
    seen.add(key);
    draws.push(analyzeDraw(order, { loserAdvances, gapThreshold, headToHead, fatigueOf }));
  }

  draws.sort(
    (a, b) =>
      b.score - a.score ||
      a.final.expectedGap - b.final.expectedGap ||
      a.final.blowoutProb - b.final.blowoutProb
  );
  return {
    attempts: limit,
    considered: draws.length,
    gapThreshold,
    candidates: draws.slice(0, Math.max(1, Math.floor(keep))),
  };
}
