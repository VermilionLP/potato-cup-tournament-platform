// Plain match reads and writes shared by bracket generation and results.

export function matchQueries(db) {
  async function getById(id, runner = db) {
    const res = await runner.query('SELECT * FROM axsuck.matches WHERE id = $1', [id]);
    return res.rows[0] || null;
  }

  async function getByTournament(tournamentId, runner = db) {
    const res = await runner.query(`
      SELECT * FROM axsuck.matches
      WHERE tournament_id = $1
      ORDER BY
        CASE bracket
          WHEN 'main' THEN 0
          WHEN 'wb' THEN 0
          WHEN 'lb' THEN 1
          WHEN 'gf' THEN 2
          ELSE 3
        END,
        round DESC,
        position ASC
    `, [tournamentId]);
    return res.rows;
  }

  async function getNextPosition(tournamentId, round, runner = db) {
    const res = await runner.query(`
      SELECT COALESCE(MAX(position), 0) as pos FROM axsuck.matches
      WHERE tournament_id = $1 AND round = $2 AND bracket = 'main'
    `, [tournamentId, round]);
    return (res.rows[0]?.pos || 0) + 1;
  }

  async function create({ tournament_id, round, position, player1_id, player2_id }, runner = db) {
    const res = await runner.query(`
      INSERT INTO axsuck.matches (tournament_id, round, position, player1_id, player2_id)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [tournament_id, round, position, player1_id || null, player2_id || null]);
    return res.rows[0];
  }

  async function clearMatches(tournamentId) {
    await db.query('DELETE FROM axsuck.matches WHERE tournament_id = $1', [tournamentId]);
  }

  /** The score while the match is played (nulls clear it); the row, or null once decided. */
  async function setLiveScore(id, score1, score2, at) {
    const res = await db.query(
      `UPDATE axsuck.matches SET live_score1 = $2, live_score2 = $3, live_score_at = $4
       WHERE id = $1 AND status = 'pending' RETURNING *`,
      [id, score1, score2, at],
    );
    return res.rows[0];
  }

  async function clearPendingReport(id) {
    await db.query('UPDATE axsuck.matches SET pending_report = NULL WHERE id = $1', [id]);
  }

  /** How the result came about (lib/match-flow.js settlementOf, migration 075). */
  async function addSettlement(id, kind, { reportedBy, settledBy, reporterId, settlerId }) {
    await db.query(
      `INSERT INTO axsuck.match_settlements (match_id, kind, reported_by, settled_by, reporter_id, settler_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, kind, reportedBy, settledBy, reporterId, settlerId],
    );
  }

  /** Corrects the score only: no winner change, no advancement. */
  async function setScore(id, score1, score2) {
    await db.query('UPDATE axsuck.matches SET score1 = $1, score2 = $2 WHERE id = $3', [score1, score2, id]);
  }

  /** What Ban / Pick needs of the event: its settings and every pool template. */
  async function banpickSetup(tournamentId) {
    const event = (await db.query(
      'SELECT vehicle_pool, game_mode, vehicle_template, banpick_enabled FROM axsuck.tournaments WHERE id = $1',
      [tournamentId],
    )).rows[0];
    const templates = event?.banpick_enabled ? (await db.query(
      'SELECT id, event_type, game_modes, rules, sort_order, vehicles FROM axsuck.vehicle_pools',
    )).rows : [];
    return { event, templates };
  }

  /** The Ban / Pick record, locked until the transaction `client` ends. */
  async function lockBanpick(id, client) {
    return (await client.query('SELECT banpick FROM axsuck.matches WHERE id = $1 FOR UPDATE', [id])).rows[0]?.banpick ?? null;
  }

  async function saveBanpick(id, record, runner = db) {
    await runner.query('UPDATE axsuck.matches SET banpick = $2::jsonb WHERE id = $1', [id, JSON.stringify(record)]);
  }

  return {
    getById, getByTournament, getNextPosition, create, clearMatches,
    setLiveScore, clearPendingReport, addSettlement, setScore, banpickSetup, lockBanpick, saveBanpick,
  };
}
