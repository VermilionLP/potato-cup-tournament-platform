// War Thunder replays attached to matches (axsuck.wt_replays, migration 061).

const COLUMNS = 'id, tournament_id, match_id, kind, session_id, summary, file_name, uploaded_by, created_at';

export function ReplayRepo(db) {
  return {
    async byMatch(matchId) {
      const r = await db.query(`SELECT ${COLUMNS} FROM axsuck.wt_replays WHERE match_id = $1 ORDER BY created_at, id`, [matchId]);
      return r.rows;
    },

    /** Replays per match of an event: { [matchId]: count }. */
    async countsByTournament(tournamentId) {
      const r = await db.query(
        'SELECT match_id, COUNT(*)::int AS count FROM axsuck.wt_replays WHERE tournament_id = $1 GROUP BY match_id',
        [tournamentId],
      );
      return Object.fromEntries(r.rows.map((row) => [row.match_id, row.count]));
    },

    async get(id) {
      const r = await db.query(`SELECT ${COLUMNS} FROM axsuck.wt_replays WHERE id = $1`, [id]);
      return r.rows[0] || null;
    },

    /** Adds a replay; the same battle again (match, session, kind) replaces its summary. */
    async save({ tournamentId, matchId, kind, sessionId, summary, fileName = null, uploadedBy = null }) {
      const r = await db.query(
        `INSERT INTO axsuck.wt_replays (tournament_id, match_id, kind, session_id, summary, file_name, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (match_id, session_id, kind) DO UPDATE
           SET summary = EXCLUDED.summary, file_name = COALESCE(EXCLUDED.file_name, axsuck.wt_replays.file_name)
         RETURNING ${COLUMNS}`,
        [tournamentId, matchId, kind, sessionId, JSON.stringify(summary), fileName, uploadedBy],
      );
      return r.rows[0];
    },

    async remove(id) {
      const r = await db.query('DELETE FROM axsuck.wt_replays WHERE id = $1', [id]);
      return r.rowCount > 0;
    },
  };
}
