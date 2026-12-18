// "天梯分预估": how a match result would move both players' ladder MMR in the
// event's division (game mode + event type), with the same Elo rule as the
// server (apps/api/lib/ladder.js: expected score, K by games played; a
// match is one game whatever the map score). Uses the MMR and game count the
// event page already has (players[].ladder_mmr / ladder_games); unrated
// players start at 3000. An estimate: the server rates every game in time
// order, so results reported meanwhile can shift it a little.

import { ladderWeight } from "@potato-cup/shared/ladder-weight.js";

export { LADDER_WEIGHTS, TIER_WEIGHTS, ladderWeight } from "@potato-cup/shared/ladder-weight.js";

import { BASE_MMR, PROVISIONAL_GAMES, kForGames, expectedScore, opponentConfidence } from "@potato-cup/shared/ladder-elo.js";

export { BASE_MMR, PROVISIONAL_GAMES, NEW_OPPONENT_CONFIDENCE, kForGames, expectedScore, opponentConfidence } from "@potato-cup/shared/ladder-elo.js";

// A placed player's game against one still in placement counts less for
// them (opponentConfidence), as on the server. (The server re-rates it once
// that opponent is placed; the preview can't know that yet.)
const factorFor = (me, them) => (me.games >= PROVISIONAL_GAMES && them.games < PROVISIONAL_GAMES ? opponentConfidence(them.games) : 1);

const ratingOf = (p) => ({
  mmr: Number.isFinite(Number(p?.ladder_mmr)) && p?.ladder_mmr !== null ? Number(p.ladder_mmr) : BASE_MMR,
  games: Number(p?.ladder_games) || 0,
});

/**
 * Both outcomes for players a and b (event players with ladder fields), in
 * an event of kind `eventKind` and tier `tier` (its ladder weight):
 * { a: { mmr, games, provisional }, b: {...}, ifAWins: { a, b }, ifBWins: { a, b } }
 * where each side is { after, delta } (rounded MMR).
 */
export function simulateMatch(playerA, playerB, { eventKind = null, tier = null } = {}) {
  const a = ratingOf(playerA);
  const b = ratingOf(playerB);
  const ea = expectedScore(a.mmr, b.mmr);
  // The event's weight (kind × tier: major and higher-tier events move MMR more).
  const weight = ladderWeight(eventKind, tier);
  const ka = kForGames(a.games) * weight * factorFor(a, b);
  const kb = kForGames(b.games) * weight * factorFor(b, a);
  const outcome = (aWon) => {
    const aAfter = a.mmr + ka * ((aWon ? 1 : 0) - ea);
    const bAfter = b.mmr + kb * ((aWon ? 0 : 1) - (1 - ea));
    return {
      a: { after: Math.round(aAfter), delta: Math.round(aAfter - a.mmr) },
      b: { after: Math.round(bAfter), delta: Math.round(bAfter - b.mmr) },
    };
  };
  const side = (r) => ({ ...r, provisional: r.games < PROVISIONAL_GAMES });
  return { a: side(a), b: side(b), winChanceA: ea, weight, ifAWins: outcome(true), ifBWins: outcome(false) };
}
