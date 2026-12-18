// What achievements, 本场看点, season recaps and summaries read
// (routes/player-awards.js), and the season's Top 20 (axsuck.season_top).

const EVENT_COLUMNS = 'id, name, status, format, playoff_format, swiss_rounds, swiss_group_size, advance_per_group, source_title, tier, event_kind, vehicle_pool, game_mode, points_season, scheduled_time, played_at, created_at';
const rows = (r) => r.rows;

export function AwardsRepo(db) {
  return {
    /** Every finished event, registration, decided match and Ban / Pick record. */
    async history() {
      const [tournaments, registrations, matches, banpick] = await Promise.all([
        db.query(`SELECT ${EVENT_COLUMNS} FROM axsuck.tournaments WHERE status = 'completed'`).then(rows),
        db.query('SELECT tournament_id, player_id, seed, swiss_group FROM axsuck.tournament_players').then(rows),
        db.query("SELECT * FROM axsuck.matches WHERE status IN ('completed', 'walkover')").then(rows),
        db.query('SELECT id, tournament_id, player1_id, player2_id, banpick FROM axsuck.matches WHERE banpick IS NOT NULL').then(rows),
      ]);
      return { tournaments, registrations, matches, banpick };
    },

    async event(id) {
      return (await db.query(`SELECT ${EVENT_COLUMNS} FROM axsuck.tournaments WHERE id = $1`, [id])).rows[0] || null;
    },

    /** One event's decided matches and registrations. */
    async eventResults(id) {
      const [matches, registrations] = await Promise.all([
        db.query("SELECT * FROM axsuck.matches WHERE tournament_id = $1 AND status IN ('completed', 'walkover')", [id]).then(rows),
        db.query('SELECT player_id, seed, swiss_group FROM axsuck.tournament_players WHERE tournament_id = $1', [id]).then(rows),
      ]);
      return { matches, registrations };
    },

    /** Seasons that have events with points. */
    async pointsSeasons() {
      return (await db.query('SELECT DISTINCT points_season AS season FROM axsuck.tournaments WHERE points_season IS NOT NULL')).rows.map((x) => x.season);
    },

    /** Which of these player ids exist. */
    async knownPlayers(ids) {
      return new Set((await db.query('SELECT id FROM axsuck.players WHERE id = ANY($1::text[])', [ids])).rows.map((r) => r.id));
    },

    // ---- Top 20

    async seasonTop(season) {
      return (await db.query('SELECT * FROM axsuck.season_top WHERE season = $1', [season])).rows[0] || null;
    },

    async saveSeasonTop(season, ranking, startAt) {
      await db.query(`
        INSERT INTO axsuck.season_top (season, ranking, start_at, updated_at) VALUES ($1, $2, $3, NOW())
        ON CONFLICT (season) DO UPDATE SET ranking = EXCLUDED.ranking, start_at = EXCLUDED.start_at, updated_at = NOW()
      `, [season, JSON.stringify(ranking), startAt]);
    },
  };
}
