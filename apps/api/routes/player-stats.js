// Statistics page data: player records (lib/player-statistics.js) and the
// retired play-time stats.

import { PlayerRepo } from '../repositories/player-repo.js';
import { LadderRepo } from '../repositories/ladder-repo.js';
import { statsScope } from '../lib/event-tier.js';
import { buildPlayerStatistics } from '../lib/player-statistics.js';
import { cached } from '../lib/ladder-cache.js';
import { buildBanpickStats } from '../lib/banpick-stats.js';
import { buildHallOfFame } from '../lib/hall-of-fame.js';

export default async function playerStatsRoutes(fastify) {
  const repo = PlayerRepo(fastify.db);
  const ladderRepo = LadderRepo(fastify.db);

  // Play-time statistics used to be derived from parsed replay start times.
  // Replay support has been removed, so the endpoint reports an empty dataset
  // while keeping its response shape for the statistics page.
  fastify.get('/stats/play-times', async () => ({
    total_games: 0,
    total_nights: 0,
    weekdays: [0, 0, 0, 0, 0, 0, 0],
    night_hours: {},
    top_slots: []
  }));

  // ?tier=S..D|none and ?kind=major|weekly|qualifier|none
  // limit everything to the events of that tier / kind
  // (lib/player-statistics.js).
  fastify.get('/players/statistics', async (req) => {
    const scope = statsScope(req.query);
    // Cached like the ladder (lib/ladder-cache.js): dropped on every write.
    return cached(fastify.db, JSON.stringify(['statistics', scope.tier, scope.kind]), async () => {
      const players = await repo.list();
      const allTournaments = (await fastify.db.query(
        'SELECT id, name, game_mode, vehicle_pool, status, format, playoff_format, swiss_rounds, swiss_group_size, advance_per_group, source_title, tier, event_kind, scheduled_time FROM axsuck.tournaments'
      )).rows;
      const tournaments = allTournaments.filter(scope);
      const inScope = new Set(tournaments.map((t) => t.id));
      const registrations = (await fastify.db.query('SELECT * FROM axsuck.tournament_players')).rows
        .filter((r) => inScope.has(r.tournament_id));
      const matches = (await fastify.db.query("SELECT * FROM axsuck.matches WHERE status IN ('completed', 'walkover')")).rows
        .filter((m) => inScope.has(m.tournament_id));
      const playedMatches = (await fastify.db.query("SELECT tournament_id FROM axsuck.matches WHERE status != 'pending'")).rows;
      const ladder = await ladderRepo.getRatings({ includeInactive: true });
      return buildPlayerStatistics({ players, tournaments, registrations, matches, playedMatches, ladder, scope });
    });
  });

  // Ban / Pick numbers (lib/banpick-stats.js) for one event type (?type=,
  // default the busiest), in the same tier / kind scope; ?player= adds that
  // player's bans and played vehicles.
  fastify.get('/banpick/stats', async (req) => {
    const scope = statsScope(req.query);
    const type = String(req.query?.type || '').slice(0, 40);
    const player = String(req.query?.player || '').slice(0, 80);
    const vehicle = player ? String(req.query?.vehicle || '').slice(0, 120) : '';
    return cached(fastify.db, JSON.stringify(['banpick-stats', scope.tier, scope.kind, type, player, vehicle]), async () => {
      const rows = (await fastify.db.query(`
        SELECT m.banpick, m.player1_id, m.player2_id, m.winner_id, m.status,
               t.vehicle_pool, t.id AS tournament_id, t.tier, t.event_kind
        FROM axsuck.matches m JOIN axsuck.tournaments t ON t.id = m.tournament_id
        WHERE m.banpick IS NOT NULL
      `)).rows.filter((r) => scope({ tier: r.tier, event_kind: r.event_kind }));
      return buildBanpickStats(rows, { type, player, vehicle });
    });
  });

  // Hall of fame (lib/hall-of-fame.js): every finished event's podium and
  // the all-time records.
  fastify.get('/hall-of-fame', async () => cached(fastify.db, 'hall-of-fame', async () => {
    const tournaments = (await fastify.db.query(
      "SELECT id, name, status, format, playoff_format, swiss_rounds, swiss_group_size, advance_per_group, source_title, tier, event_kind, vehicle_pool, scheduled_time, played_at, created_at FROM axsuck.tournaments WHERE status = 'completed'",
    )).rows;
    const registrations = (await fastify.db.query('SELECT * FROM axsuck.tournament_players')).rows;
    const matches = (await fastify.db.query("SELECT * FROM axsuck.matches WHERE status IN ('completed', 'walkover')")).rows;
    const players = await repo.list();
    const names = new Map(players.map((p) => [p.id, { name: p.display_name || p.id, flag: p.flag || '' }]));
    const { history } = await ladderRepo.getRatings({ includeInactive: true });
    return buildHallOfFame({ tournaments, registrations, matches, history, names });
  }));
}
