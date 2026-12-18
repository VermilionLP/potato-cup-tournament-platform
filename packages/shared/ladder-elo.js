// The Elo rule of the ladder: starting MMR, K by games played, the expected
// score, and how much a game against a player still in placement counts.
// Used by the server's ladder (apps/api/lib/ladder.js) and the site's MMR
// preview (apps/web/src/lib/ranking/ladder-sim.js), so both agree.

export const BASE_MMR = 3000;
// Games before a player is placed (定级).
export const PROVISIONAL_GAMES = 10;

// SC2-like provisional swing: ~±100 for an even game in the first 10, then
// ±50, then ±25 for established players.
export const K_SCHEDULE = Object.freeze([
  Object.freeze({ until: 10, k: 200 }),
  Object.freeze({ until: 30, k: 100 }),
  Object.freeze({ until: Infinity, k: 50 }),
]);

export function kForGames(games, schedule = K_SCHEDULE) {
  const step = schedule.find((s) => games < s.until);
  return (step || schedule[schedule.length - 1]).k;
}

export function expectedScore(rating, opponentRating) {
  return 1 / (1 + Math.pow(10, (opponentRating - rating) / 400));
}

// Games against a player who hasn't finished placement: their MMR still says
// little (everyone starts at 3000, strong newcomers included), so they count
// less for the other player: K × the opponent's confidence, 25% against a
// first game up to 100% once placed.
export const NEW_OPPONENT_CONFIDENCE = 0.25;
export function opponentConfidence(opponentGames) {
  const done = Math.min(Math.max(Number(opponentGames) || 0, 0), PROVISIONAL_GAMES) / PROVISIONAL_GAMES;
  return NEW_OPPONENT_CONFIDENCE + (1 - NEW_OPPONENT_CONFIDENCE) * done;
}
