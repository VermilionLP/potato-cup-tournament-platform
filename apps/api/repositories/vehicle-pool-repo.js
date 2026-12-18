// Vehicle pool templates (axsuck.vehicle_pools, migration 027) for
// routes/vehicle-pools.js. Rows come back as stored; the route shapes them.

const COLUMNS = 'id, name, event_type, game_modes, rules, sort_order, vehicles, missions, created_at, updated_at';
const FIELDS = ['name', 'event_type', 'game_modes', 'rules', 'sort_order', 'vehicles', 'missions'];
const JSON_FIELDS = new Set(['rules', 'vehicles']);

export function VehiclePoolRepo(db) {
  return {
    async list() {
      return (await db.query(`SELECT ${COLUMNS} FROM axsuck.vehicle_pools ORDER BY event_type, sort_order, name`)).rows;
    },

    async create(id, t) {
      return (await db.query(`
        INSERT INTO axsuck.vehicle_pools (id, name, event_type, game_modes, rules, sort_order, vehicles, missions, updated_at)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8, NOW())
        RETURNING ${COLUMNS}
      `, [id, t.name, t.event_type, t.game_modes, JSON.stringify(t.rules), t.sort_order, JSON.stringify(t.vehicles), t.missions])).rows[0];
    },

    /**
     * Sets the fields the (normalized) template has: the row, null if there
     * is no such template, undefined when there is nothing to set.
     */
    async update(id, t) {
      const sets = [];
      const params = [id];
      for (const field of FIELDS) {
        if (t[field] === undefined) continue;
        const json = JSON_FIELDS.has(field);
        params.push(json ? JSON.stringify(t[field]) : t[field]);
        sets.push(`${field} = $${params.length}${json ? '::jsonb' : ''}`);
      }
      if (!sets.length) return undefined;
      return (await db.query(`
        UPDATE axsuck.vehicle_pools SET ${sets.join(', ')}, updated_at = NOW()
        WHERE id = $1 RETURNING ${COLUMNS}
      `, params)).rows[0] || null;
    },

    /** Whether a template went (events that picked it go back to automatic choice). */
    async remove(id) {
      return (await db.query('DELETE FROM axsuck.vehicle_pools WHERE id = $1', [id])).rowCount > 0;
    },

    async exists(id) {
      return (await db.query('SELECT 1 FROM axsuck.vehicle_pools WHERE id = $1', [id])).rowCount > 0;
    },

    /** What picks an event's template (resolveTemplate), or null if there is no such event. */
    async eventChoice(tournamentId) {
      return (await db.query('SELECT vehicle_pool, game_mode, vehicle_template FROM axsuck.tournaments WHERE id = $1', [tournamentId])).rows[0] || null;
    },
  };
}
