/**
 * Kept draws. Recording is cheap and adopting writes seeds back, so an organizer
 * can roll a handful of brackets, compare them, and pick one - including one that
 * was generated several rolls ago.
 */
export function DrawVersionRepo(db) {
  async function record(tournamentId, { seedOrder, score, novelty, repeats, bracket, createdBy, source }) {
    const res = await db.query(`
      INSERT INTO axsuck.draw_versions (tournament_id, created_by, source, seed_order, score, novelty, repeats, bracket)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `, [
      tournamentId,
      createdBy || null,
      source || 'reroll',
      JSON.stringify(seedOrder),
      score ?? null,
      novelty ?? null,
      repeats ?? null,
      bracket ? JSON.stringify(bracket) : null,
    ]);
    return res.rows[0];
  }

  async function list(tournamentId, limit = 30) {
    const res = await db.query(`
      SELECT id, tournament_id, created_at, created_by, source, seed_order, score, novelty, repeats, adopted, bracket
      FROM axsuck.draw_versions
      WHERE tournament_id = $1
      ORDER BY created_at DESC
      LIMIT $2
    `, [tournamentId, Math.max(1, Math.min(200, Number(limit) || 30))]);
    return res.rows;
  }

  async function get(tournamentId, id) {
    const res = await db.query(
      'SELECT * FROM axsuck.draw_versions WHERE tournament_id = $1 AND id = $2',
      [tournamentId, id]
    );
    return res.rows[0] || null;
  }

  /** Write a stored order back as seeds 1..n and mark that version adopted. */
  async function adopt(tournamentId, id) {
    const version = await get(tournamentId, id);
    if (!version) return null;
    const order = Array.isArray(version.seed_order) ? version.seed_order : JSON.parse(version.seed_order);
    await db.query('BEGIN');
    try {
      await db.query('UPDATE axsuck.tournament_players SET seed = NULL WHERE tournament_id = $1', [tournamentId]);
      for (let index = 0; index < order.length; index += 1) {
        await db.query(
          'UPDATE axsuck.tournament_players SET seed = $1 WHERE tournament_id = $2 AND player_id = $3',
          [index + 1, tournamentId, order[index]]
        );
      }
      await db.query('UPDATE axsuck.draw_versions SET adopted = FALSE WHERE tournament_id = $1', [tournamentId]);
      await db.query('UPDATE axsuck.draw_versions SET adopted = TRUE WHERE id = $1', [id]);
      await db.query("UPDATE axsuck.tournaments SET seed_mode = 'manual', updated_at = NOW() WHERE id = $1", [tournamentId]);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
    return { ...version, adopted: true, seed_order: order };
  }

  return { record, list, get, adopt };
}
