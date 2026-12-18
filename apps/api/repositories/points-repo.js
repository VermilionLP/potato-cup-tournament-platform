// The points leaderboard (routes/points.js): events with a points table,
// their results, and the seasons (axsuck.points_seasons).

const EVENTS_SQL = `
  SELECT id, name, status, format, playoff_format, swiss_rounds, swiss_group_size, advance_per_group, vehicle_pool, points_table, points_season, points_kind, points_invite,
         COALESCE(played_at, created_at) AS played_at, scheduled_time
  FROM axsuck.tournaments
  WHERE points_table IS NOT NULL AND points_season IS NOT NULL
`;

export function PointsRepo(db) {
  return {
    /** Every event with a points table and a season. */
    async events() {
      return (await db.query(EVENTS_SQL)).rows;
    },

    /** The decided matches, registrations and every player's flag / team, for these events. */
    async results(ids) {
      const [matches, registrations, players] = await Promise.all([
        db.query("SELECT * FROM axsuck.matches WHERE tournament_id = ANY($1::text[]) AND status IN ('completed', 'walkover')", [ids]),
        db.query('SELECT tournament_id, player_id, seed, swiss_group FROM axsuck.tournament_players WHERE tournament_id = ANY($1::text[])', [ids]),
        db.query('SELECT id, flag, team FROM axsuck.players'),
      ]);
      return { matches: matches.rows, registrations: registrations.rows, players: players.rows };
    },

    // ---- Seasons

    async seasons() {
      return (await db.query('SELECT season, is_current, ended_at, snapshot IS NOT NULL AS frozen FROM axsuck.points_seasons')).rows;
    },

    /** A season's end and frozen leaderboard, or null. */
    async season(season) {
      return (await db.query('SELECT ended_at, snapshot FROM axsuck.points_seasons WHERE season = $1', [season])).rows[0] || null;
    },

    /** The season marked current, else the latest one with events (null if none). */
    async currentSeason() {
      const row = (await db.query('SELECT season FROM axsuck.points_seasons WHERE is_current LIMIT 1')).rows[0];
      if (row?.season) return row.season;
      return (await db.query('SELECT MAX(points_season) AS season FROM axsuck.tournaments WHERE points_season IS NOT NULL')).rows[0]?.season || null;
    },

    async setCurrent(season) {
      await db.query('UPDATE axsuck.points_seasons SET is_current = FALSE, updated_at = NOW() WHERE is_current');
      await db.query(`
        INSERT INTO axsuck.points_seasons (season, is_current) VALUES ($1, TRUE)
        ON CONFLICT (season) DO UPDATE SET is_current = TRUE, updated_at = NOW()
      `, [season]);
    },

    /** Ends a season with its leaderboard frozen as `boards`. */
    async end(season, boards) {
      await db.query(`
        INSERT INTO axsuck.points_seasons (season, ended_at, snapshot, is_current) VALUES ($1, NOW(), $2::jsonb, FALSE)
        ON CONFLICT (season) DO UPDATE SET ended_at = NOW(), snapshot = EXCLUDED.snapshot, is_current = FALSE, updated_at = NOW()
      `, [season, JSON.stringify({ boards })]);
    },

    async reopen(season) {
      await db.query('UPDATE axsuck.points_seasons SET ended_at = NULL, snapshot = NULL, updated_at = NOW() WHERE season = $1', [season]);
    },
  };
}
