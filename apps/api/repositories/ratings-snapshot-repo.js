/**
 * Persisted output of the rating lab.
 *
 * The computation is about a second and only changes when a match or a player
 * changes, so it is written once and read many times. In memory it is an L1 cache;
 * this table keeps the numbers across restarts and between processes.
 */
export function RatingsSnapshotRepo(db) {
  async function computedAt() {
    const res = await db.query('SELECT computed_at FROM axsuck.ratings_snapshot_meta WHERE id = 1');
    return res.rows[0]?.computed_at || null;
  }

  async function isFresh(maxAgeMs = 10 * 60 * 1000) {
    const at = await computedAt();
    if (!at) return false;
    return Date.now() - new Date(at).getTime() < maxAgeMs;
  }

  /** player_id -> { overall, main, alternates, races } */
  async function read() {
    const rows = (await db.query(
      'SELECT player_id, overall_rating, main_race, alternates, races FROM axsuck.ratings_snapshot'
    )).rows;
    const out = new Map();
    for (const row of rows) {
      out.set(row.player_id, {
        overall: Number(row.overall_rating),
        main: row.main_race || null,
        alternates: Array.isArray(row.alternates) ? row.alternates : [],
        races: Array.isArray(row.races) ? row.races : [],
      });
    }
    return out;
  }

  /** The complete lab result, as the inspection page wants it. */
  async function readLab() {
    const res = await db.query('SELECT lab, computed_at FROM axsuck.ratings_snapshot_meta WHERE id = 1');
    const row = res.rows[0];
    if (!row || !row.lab) return null;
    return { lab: row.lab, computedAt: row.computed_at };
  }

  async function writeLab(lab) {
    await db.query('UPDATE axsuck.ratings_snapshot_meta SET lab = $1 WHERE id = 1', [JSON.stringify(lab)]);
  }

  async function write(entries) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM axsuck.ratings_snapshot');
      for (const entry of entries) {
        await client.query(
          `INSERT INTO axsuck.ratings_snapshot (player_id, overall_rating, main_race, alternates, races)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            entry.id,
            entry.overall ?? null,
            entry.main ?? null,
            JSON.stringify(entry.alternates || []),
            JSON.stringify(entry.races || []),
          ]
        );
      }
      await client.query('UPDATE axsuck.ratings_snapshot_meta SET computed_at = NOW() WHERE id = 1');
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return { read, write, readLab, writeLab, isFresh, computedAt };
}
