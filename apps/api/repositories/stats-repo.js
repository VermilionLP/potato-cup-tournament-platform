/**
 * The bulk reads behind /players/statistics. They live here rather than in the
 * route so the route keeps to HTTP concerns - and so the queries can be timed and
 * cached without touching request handling.
 */
export function StatsRepo(db) {
  async function loadStatisticsInputs() {
    const [registrations, matches, replays, tournaments, tournamentAccounts] = await Promise.all([
      db.query('SELECT * FROM axsuck.tournament_players'),
      db.query("SELECT * FROM axsuck.matches WHERE status IN ('completed', 'walkover')"),
      db.query('SELECT match_id, winner, map_name, game_length, parsed_data FROM axsuck.match_replays'),
      db.query('SELECT id, name, status, created_at, loser_advances FROM axsuck.tournaments'),
      db.query('SELECT * FROM axsuck.tournament_player_accounts'),
    ]);
    return {
      registrations: registrations.rows,
      matches: matches.rows,
      replays: replays.rows,
      tournaments: tournaments.rows,
      tournamentAccounts: tournamentAccounts.rows,
    };
  }

  /** The four counters the statistics header shows. */
  async function loadTotals() {
    const [tournaments, matches, replays, avgLength] = await Promise.all([
      db.query('SELECT COUNT(*)::int as count FROM axsuck.tournaments'),
      db.query("SELECT COUNT(*)::int as count FROM axsuck.matches WHERE status != 'pending'"),
      db.query('SELECT COUNT(*)::int as count FROM axsuck.match_replays'),
      db.query('SELECT AVG(game_length) as avg FROM axsuck.match_replays WHERE game_length > 0'),
    ]);
    return {
      totalTournaments: tournaments.rows[0]?.count || 0,
      totalMatches: matches.rows[0]?.count || 0,
      totalReplays: replays.rows[0]?.count || 0,
      avgReplayLength: avgLength.rows[0],
    };
  }

  /** Start times of every replay that parsed, in epoch milliseconds. */
  async function replayStartTimes() {
    const res = await db.query(`
      SELECT start_time
      FROM axsuck.match_replays
      WHERE start_time IS NOT NULL
    `);
    return res.rows
      .map((row) => new Date(row.start_time).getTime())
      .filter((ms) => Number.isFinite(ms) && ms > 0);
  }

  async function activeTournaments() {
    const res = await db.query("SELECT id FROM axsuck.tournaments WHERE status != 'completed'");
    return res.rows;
  }

  return { loadStatisticsInputs, loadTotals, replayStartTimes, activeTournaments };
}
