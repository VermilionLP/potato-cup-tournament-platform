// What the Discord bot draws on a result card (GET /bot/match-card): both
// players with their MMR before and after this match in the event's ladder
// division (the same ratings the ladder page and seeding use; the ladder is
// computed from all results, so this match's change is in its history), the
// score, the vehicle the Ban / Pick drew (name, unit for the picture, BR),
// the event's type and mode, how long the match took (from replays) and the
// Discord accounts bound to each player (for their avatars).

import { MatchRepo } from '../repositories/match-repo.js';
import { LadderRepo } from '../repositories/ladder-repo.js';
import { PlayerRepo } from '../repositories/player-repo.js';
import { discordIdsOf } from './bot-notices.js';
import { drawnVehicle } from './wtapi/match-vehicle.js';

/** One side's MMR change in `history` (the ladder's rows) for this match, or null. */
export function ratingChange(history, matchId, playerId) {
  const row = history.find((h) => h.game_id === matchId && h.player_id === playerId);
  if (!row) return null;
  return { before: Math.round(row.rating_before), after: Math.round(row.rating_after), delta: Math.round(row.rating_after) - Math.round(row.rating_before) };
}

/** The card's data for a finished match, or null when there is no such match or it has no result. */
export async function matchCard(db, matchId) {
  const id = Number(matchId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const match = await MatchRepo(db).getById(id);
  if (!match || !match.player1_id || !match.player2_id || !match.winner_id) return null;
  const { rows: [event] } = await db.query(
    'SELECT id, name, game_mode, vehicle_pool FROM axsuck.tournaments WHERE id = $1', [match.tournament_id],
  );
  if (!event) return null;
  const [ratings, players, discord, setup] = await Promise.all([
    LadderRepo(db).getRatings({ includeInactive: true, mode: event.game_mode || '', pool: event.vehicle_pool || '' }),
    PlayerRepo(db).list(),
    discordIdsOf(db, [match.player1_id, match.player2_id]),
    MatchRepo(db).banpickSetup(match.tournament_id).catch(() => null),
  ]);
  const names = new Map(players.map((p) => [p.id, p]));
  const side = (pid) => {
    const p = names.get(pid);
    return {
      id: pid,
      name: p?.display_name || pid,
      flag: p?.flag || null,
      discord: discord.get(pid)?.[0] || null,
      mmr: ratingChange(ratings.history, id, pid),
    };
  };
  let vehicle = null;
  try {
    vehicle = setup ? drawnVehicle(match, setup) : null;
  } catch {
    vehicle = null;
  }
  return {
    match_id: id,
    tournament_id: event.id,
    event: event.name,
    game_mode: event.game_mode || 'rb',
    vehicle_pool: event.vehicle_pool || null,
    a: side(match.player1_id),
    b: side(match.player2_id),
    s1: match.score1,
    s2: match.score2,
    winner: match.winner_id,
    walkover: match.status === 'walkover',
    duration: match.duration_seconds ?? null,
    vehicle,
  };
}
