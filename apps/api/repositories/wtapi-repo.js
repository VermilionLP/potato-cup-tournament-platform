// WTApi (migration 067): players' War Thunder accounts, the codes sent to
// bind them, and the in-game lobbies opened for matches.

const LOBBY_COLUMNS = 'id, tournament_id, match_id, lobby_id, status, mission_id, vehicle, roster, members, invites, session, results, error, created_by, created_at, updated_at, closed_at';
const json = (v) => (v === undefined ? undefined : JSON.stringify(v));

export function WtApiRepo(db) {
  return {
    // ------------------------------------------------------------ accounts

    async account(playerId) {
      const r = await db.query('SELECT id, wt_uid, wt_nick, wt_bound_at, statshark_id FROM axsuck.players WHERE id = $1', [playerId]);
      return r.rows[0] || null;
    },

    /** The player holding this UID, if any. */
    async playerByUid(uid) {
      const r = await db.query('SELECT id FROM axsuck.players WHERE wt_uid = $1', [String(uid)]);
      return r.rows[0]?.id || null;
    },

    async bind(playerId, uid, nick) {
      const r = await db.query(
        `UPDATE axsuck.players SET wt_uid = $2, wt_nick = $3, wt_bound_at = NOW() WHERE id = $1
         RETURNING id, wt_uid, wt_nick, wt_bound_at`,
        [playerId, String(uid), nick || null],
      );
      await db.query('DELETE FROM axsuck.wt_bind_codes WHERE player_id = $1', [playerId]);
      return r.rows[0] || null;
    },

    async unbind(playerId) {
      await db.query('UPDATE axsuck.players SET wt_uid = NULL, wt_nick = NULL, wt_bound_at = NULL WHERE id = $1', [playerId]);
      await db.query('DELETE FROM axsuck.wt_bind_codes WHERE player_id = $1', [playerId]);
    },

    async saveCode(playerId, { uid, nick, codeHash }) {
      await db.query(
        `INSERT INTO axsuck.wt_bind_codes (player_id, uid, nick, code_hash) VALUES ($1, $2, $3, $4)
         ON CONFLICT (player_id) DO UPDATE SET uid = EXCLUDED.uid, nick = EXCLUDED.nick,
           code_hash = EXCLUDED.code_hash, attempts = 0, created_at = NOW()`,
        [playerId, String(uid), nick || null, codeHash],
      );
    },

    async code(playerId) {
      const r = await db.query('SELECT player_id, uid, nick, code_hash, attempts, created_at FROM axsuck.wt_bind_codes WHERE player_id = $1', [playerId]);
      return r.rows[0] || null;
    },

    async codeAttempt(playerId) {
      await db.query('UPDATE axsuck.wt_bind_codes SET attempts = attempts + 1 WHERE player_id = $1', [playerId]);
    },

    /** The event's players with no game UID: no account bound and no Statshark ID (ids). */
    async unboundPlayers(tournamentId) {
      const r = await db.query(
        `SELECT tp.player_id FROM axsuck.tournament_players tp
         JOIN axsuck.players p ON p.id = tp.player_id
         WHERE tp.tournament_id = $1 AND p.wt_uid IS NULL AND p.statshark_id IS NULL ORDER BY tp.player_id`,
        [tournamentId],
      );
      return r.rows.map((row) => row.player_id);
    },

    // ------------------------------------------------------------- lobbies

    /** The event's lobby defaults (migration 070), {} when never saved; null when no such event. */
    async preset(tournamentId) {
      const r = await db.query('SELECT lobby_preset FROM axsuck.tournaments WHERE id = $1', [tournamentId]);
      return r.rows[0] ? r.rows[0].lobby_preset || {} : null;
    },

    async setPreset(tournamentId, preset) {
      const r = await db.query('UPDATE axsuck.tournaments SET lobby_preset = $2 WHERE id = $1 RETURNING lobby_preset', [tournamentId, JSON.stringify(preset)]);
      return r.rows[0]?.lobby_preset || null;
    },

    async lobbiesOf(tournamentId) {
      const r = await db.query(`SELECT ${LOBBY_COLUMNS} FROM axsuck.match_lobbies WHERE tournament_id = $1 ORDER BY created_at DESC, id DESC`, [tournamentId]);
      return r.rows;
    },

    async lobby(id) {
      const r = await db.query(`SELECT ${LOBBY_COLUMNS} FROM axsuck.match_lobbies WHERE id = $1`, [id]);
      return r.rows[0] || null;
    },

    async lobbyByLobbyId(lobbyId) {
      const r = await db.query(`SELECT ${LOBBY_COLUMNS} FROM axsuck.match_lobbies WHERE lobby_id = $1`, [String(lobbyId)]);
      return r.rows[0] || null;
    },

    /** The lobby a battle (WTApi session id) was played in. */
    async lobbyBySession(sessionId) {
      const r = await db.query(
        `SELECT ${LOBBY_COLUMNS} FROM axsuck.match_lobbies
         WHERE session->>'session_id' = $1 OR results @> $2::jsonb
         ORDER BY id DESC LIMIT 1`,
        [String(sessionId), JSON.stringify([{ session_id: String(sessionId) }])],
      );
      return r.rows[0] || null;
    },

    /** The match's newest lobby. */
    async lobbyOfMatch(matchId) {
      const r = await db.query(`SELECT ${LOBBY_COLUMNS} FROM axsuck.match_lobbies WHERE match_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [matchId]);
      return r.rows[0] || null;
    },

    /** Lobbies that may still be open in the game (to read again after a reconnect). */
    async openLobbies() {
      const r = await db.query(
        `SELECT ${LOBBY_COLUMNS} FROM axsuck.match_lobbies
         WHERE lobby_id IS NOT NULL AND status NOT IN ('closing', 'closed', 'failed')`,
      );
      return r.rows;
    },

    async insertLobby({ tournamentId, matchId, missionId = null, vehicle = null, roster, createdBy = null }) {
      const r = await db.query(
        `INSERT INTO axsuck.match_lobbies (tournament_id, match_id, mission_id, vehicle, roster, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${LOBBY_COLUMNS}`,
        [tournamentId, matchId, missionId, vehicle ? JSON.stringify(vehicle) : null, JSON.stringify(roster), createdBy],
      );
      return r.rows[0];
    },

    /** Writes the given fields ({ lobby_id, status, roster, members, invites, session, results, vehicle, error, closed }). */
    async updateLobby(id, patch) {
      const sets = [];
      const params = [id];
      const set = (col, value) => {
        params.push(value);
        sets.push(`${col} = $${params.length}`);
      };
      if (patch.lobby_id !== undefined) set('lobby_id', patch.lobby_id);
      if (patch.status !== undefined) set('status', patch.status);
      if (patch.members !== undefined) set('members', json(patch.members));
      if (patch.invites !== undefined) set('invites', json(patch.invites));
      if (patch.session !== undefined) set('session', json(patch.session));
      if (patch.results !== undefined) set('results', json(patch.results));
      if (patch.roster !== undefined) set('roster', json(patch.roster));
      if (patch.vehicle !== undefined) set('vehicle', json(patch.vehicle));
      if (patch.error !== undefined) set('error', patch.error);
      if (patch.closed) sets.push('closed_at = COALESCE(closed_at, NOW())');
      sets.push('updated_at = NOW()');
      const r = await db.query(`UPDATE axsuck.match_lobbies SET ${sets.join(', ')} WHERE id = $1 RETURNING ${LOBBY_COLUMNS}`, params);
      return r.rows[0] || null;
    },
  };
}
