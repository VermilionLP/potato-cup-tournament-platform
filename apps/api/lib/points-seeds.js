// Seeds by the season points leaderboard (年度积分榜) of the event's type
// instead of the ladder (seed_mode 'points', 「按年度积分榜重排」 in 管理选手). Players with points come
// first, in leaderboard order (total, then events played); everyone else
// follows in the usual ladder order (lib/ladder.js sortForSeeds).

import { pointsBoardOf } from './tournament-config.js';

/**
 * `ladderOrdered`: players ({ id }) already in ladder seed order; `board`:
 * the leaderboard's players ({ player_id, total, rank }) in board order.
 * Returns the players in points seed order, each with `season_points` /
 * `season_rank` when they are on the board.
 */
export function orderByPoints(ladderOrdered, board = []) {
  const place = new Map(board.map((row, i) => [String(row.player_id), { i, row }]));
  const on = ladderOrdered.filter((p) => place.has(String(p.id)));
  const off = ladderOrdered.filter((p) => !place.has(String(p.id)));
  on.sort((a, b) => place.get(String(a.id)).i - place.get(String(b.id)).i);
  return [
    ...on.map((p) => {
      const { row } = place.get(String(p.id));
      return { ...p, season_points: row.total, season_rank: row.rank };
    }),
    ...off,
  ];
}

/** The leaderboard rows the event's seeds follow: its season (else the current one) and its type's board. */
export async function eventPointsBoard(db, t) {
  // routes/points.js computes the boards; imported here to keep this module light for tests.
  const { currentSeason, seasonBoards } = await import('../routes/points.js');
  const season = t.points_season || (await currentSeason(db));
  const boards = await seasonBoards(db, season);
  return { season, players: boards.find((b) => b.pool === pointsBoardOf(t.vehicle_pool))?.players || [] };
}
