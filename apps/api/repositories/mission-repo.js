// Map files (axsuck.missions) and their saved versions
// (axsuck.mission_versions). routes/missions.js shapes the rows for the page.

const COLUMNS = 'id, name, description, credit, source_url, location, hidden, sort_order, version, content, image_version, (image_type IS NOT NULL) AS has_image, created_at, updated_at';

export function MissionRepo(db) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0] || null;
  const all = async (sql, params) => (await db.query(sql, params)).rows;

  return {
    async find(id) {
      return one(`SELECT ${COLUMNS} FROM axsuck.missions WHERE id = $1`, [id]);
    },

    /** Every map, hidden ones only for admins, in page order. */
    async list({ withHidden = false } = {}) {
      return all(`SELECT ${COLUMNS} FROM axsuck.missions ${withHidden ? '' : 'WHERE NOT hidden'} ORDER BY sort_order, name`);
    },

    async byIds(ids, { withHidden = false } = {}) {
      if (!ids.length) return [];
      return all(`SELECT ${COLUMNS} FROM axsuck.missions WHERE id = ANY($1) ${withHidden ? '' : 'AND NOT hidden'}`, [ids]);
    },

    /** Which of these ids exist. */
    async knownIds(ids) {
      return new Set((await all('SELECT id FROM axsuck.missions WHERE id = ANY($1)', [ids])).map((r) => r.id));
    },

    /** The text of the newest versions, newest first. */
    async recentContents(id, limit = 30) {
      return all('SELECT content FROM axsuck.mission_versions WHERE mission_id = $1 ORDER BY version DESC LIMIT $2', [id, limit]);
    },

    async version(id, version) {
      return one('SELECT content, created_at FROM axsuck.mission_versions WHERE mission_id = $1 AND version = $2', [id, version]);
    },

    async versions(id, limit = 50) {
      return all(`
        SELECT version, note, created_by, created_at, octet_length(content) AS size
        FROM axsuck.mission_versions WHERE mission_id = $1 ORDER BY version DESC LIMIT $2
      `, [id, limit]);
    },

    /** Events that use the map, newest first. */
    async events(id, limit = 20) {
      return all(`
        SELECT id, name, status, scheduled_time FROM axsuck.tournaments
        WHERE $1 = ANY(missions) ORDER BY scheduled_time DESC NULLS LAST LIMIT $2
      `, [id, limit]);
    },

    /** Vehicle pool templates that use the map. */
    async pools(id) {
      return all('SELECT id, name FROM axsuck.vehicle_pools WHERE $1 = ANY(missions) ORDER BY event_type, sort_order, name', [id]);
    },

    /** A new map at the end of the list, with its first version. */
    async create({ id, name, description, credit, sourceUrl, content, note, by }) {
      const order = (await one('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM axsuck.missions')).n;
      const row = await one(`
        INSERT INTO axsuck.missions (id, name, description, credit, source_url, sort_order, content)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNS}
      `, [id, name, description, credit, sourceUrl, order, content]);
      await db.query(
        'INSERT INTO axsuck.mission_versions (mission_id, version, content, note, created_by) VALUES ($1, 1, $2, $3, $4)',
        [id, content, note, by],
      );
      return row;
    },

    /** New text as the next version. */
    async saveVersion(id, content, note, by) {
      const row = await one(`
        UPDATE axsuck.missions SET content = $2, version = version + 1, updated_at = NOW()
        WHERE id = $1 RETURNING ${COLUMNS}
      `, [id, content]);
      await db.query(
        'INSERT INTO axsuck.mission_versions (mission_id, version, content, note, created_by) VALUES ($1, $2, $3, $4, $5)',
        [id, row.version, content, note, by],
      );
      return row;
    },

    /** Sets the given columns (names come from the route's own list, never the request). */
    async update(id, fields) {
      const keys = Object.keys(fields);
      const sets = keys.map((key, i) => `${key} = $${i + 2}`);
      return one(
        `UPDATE axsuck.missions SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING ${COLUMNS}`,
        [id, ...keys.map((k) => fields[k])],
      );
    },

    /** Deletes the map and takes it off events and pool templates; false if there was none. */
    async remove(id) {
      const gone = await one('DELETE FROM axsuck.missions WHERE id = $1 RETURNING id', [id]);
      if (!gone) return false;
      await db.query('UPDATE axsuck.tournaments SET missions = array_remove(missions, $1) WHERE $1 = ANY(missions)', [gone.id]);
      await db.query('UPDATE axsuck.vehicle_pools SET missions = array_remove(missions, $1) WHERE $1 = ANY(missions)', [gone.id]);
      return true;
    },

    async image(id) {
      return one('SELECT image, image_type, image_version, hidden FROM axsuck.missions WHERE id = $1', [id]);
    },

    /** Replaces the picture (null removes it). */
    async setImage(id, image, type) {
      return one(`
        UPDATE axsuck.missions SET image = $2, image_type = $3, image_version = image_version + 1, updated_at = NOW()
        WHERE id = $1 RETURNING ${COLUMNS}
      `, [id, image, type]);
    },

    async eventMissionSettings(tournamentId) {
      return one('SELECT missions, vehicle_pool, game_mode, vehicle_template FROM axsuck.tournaments WHERE id = $1', [tournamentId]);
    },

    async poolTemplates() {
      return all('SELECT id, name, event_type, game_modes, sort_order, missions FROM axsuck.vehicle_pools');
    },

    async setEventMissions(tournamentId, ids) {
      return one('UPDATE axsuck.tournaments SET missions = $2, updated_at = NOW() WHERE id = $1 RETURNING missions', [tournamentId, ids]);
    },
  };
}
