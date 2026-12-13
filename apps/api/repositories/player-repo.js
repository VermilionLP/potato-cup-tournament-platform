export function getPlayerDisplayName(player) {
  if (!player) return '';
  return player.id;
}

export function PlayerRepo(db) {
  async function getById(id) {
    const res = await db.query('SELECT * FROM axsuck.players WHERE id = $1', [id]);
    const p = res.rows[0];
    if (!p) return null;
    return {
      ...p,
      display_name: getPlayerDisplayName(p)
    };
  }

  async function upsert(id, flag = 'cn', team = '', link = '', battleTags = '{}', lastIp = null) {
    await db.query(`
      INSERT INTO axsuck.players (id, flag, team, link, battle_tags, last_ip, last_seen_at) 
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (id) DO UPDATE SET 
        flag = EXCLUDED.flag,
        team = EXCLUDED.team,
        link = EXCLUDED.link,
        battle_tags = EXCLUDED.battle_tags,
        last_ip = COALESCE(EXCLUDED.last_ip, axsuck.players.last_ip),
        last_seen_at = CASE
          WHEN EXCLUDED.last_ip IS NOT NULL THEN NOW()
          ELSE axsuck.players.last_seen_at
        END
    `, [id, flag || 'cn', team || '', link || '', battleTags || '{}', lastIp]);
    
    return getById(id);
  }

  async function touch(id) {
    await db.query(`
      INSERT INTO axsuck.players (id, last_seen_at)
      VALUES ($1, NOW())
      ON CONFLICT (id) DO UPDATE SET last_seen_at = NOW()
    `, [id]);
    return getById(id);
  }

  async function getTournaments(playerId) {
    const res = await db.query(`
      SELECT t.*, tp.seed, tp.registered_at
      FROM axsuck.tournament_players tp
      JOIN axsuck.tournaments t ON t.id = tp.tournament_id
      WHERE tp.player_id = $1
      ORDER BY t.created_at DESC
    `, [playerId]);
    return res.rows;
  }

  /** Accounts and bnet ids live on the player row; the route layer only shapes JSON. */
  async function setBnetIds(id, bnetIds) {
    await db.query('UPDATE axsuck.players SET bnet_ids = $1 WHERE id = $2', [JSON.stringify(bnetIds), id]);
  }

  /** For callers that already hold the JSON string. */
  async function setBnetIdsRaw(id, bnetIdsJson) {
    await db.query('UPDATE axsuck.players SET bnet_ids = $1 WHERE id = $2', [bnetIdsJson, id]);
  }

  async function setMainRace(id, race) {
    await db.query('UPDATE axsuck.players SET main_race = $1 WHERE id = $2', [race, id]);
  }

  async function setLastIp(id, ip) {
    await db.query('UPDATE axsuck.players SET last_ip = $1, last_seen_at = NOW() WHERE id = $2', [ip, id]);
  }

  async function bnetIdsFor(ids) {
    const res = Array.isArray(ids) && ids.length
      ? await db.query('SELECT id, bnet_ids FROM axsuck.players WHERE id = ANY($1)', [ids])
      : await db.query('SELECT id, bnet_ids FROM axsuck.players');
    return res.rows;
  }

  async function activeTournamentIds() {
    const res = await db.query("SELECT id FROM axsuck.tournaments WHERE status != 'completed'");
    return res.rows;
  }

  /** The session lookup: internal identity in, public row out. */
  /** Record where a merged or deleted player's key should now point. */
  async function rememberKey(client, playerKey, playerId) {
    await client.query(
      `INSERT INTO axsuck.player_key_aliases (player_key, player_id) VALUES ($1, $2)
       ON CONFLICT (player_key) DO UPDATE SET player_id = EXCLUDED.player_id`,
      [playerKey, playerId],
    );
  }

  async function byKey(playerKey) {
    const res = await db.query(
      'SELECT id, player_key, flag, team, main_race FROM axsuck.players WHERE player_key::text = $1',
      [playerKey]
    );
    if (res.rows[0]) return res.rows[0];

    // The key may belong to a player that was merged away or deleted. An empty
    // player_id means deleted: answer nothing rather than resurrecting the name.
    const alias = await db.query(
      'SELECT player_id FROM axsuck.player_key_aliases WHERE player_key = $1',
      [playerKey]
    );
    const target = alias.rows[0]?.player_id;
    if (!target) return null;
    const moved = await db.query(
      'SELECT id, player_key, flag, team, main_race FROM axsuck.players WHERE id = $1',
      [target]
    );
    return moved.rows[0] || null;
  }

  async function matchAppearances(id) {
    const res = await db.query(
      'SELECT COUNT(*)::int as count FROM axsuck.matches WHERE player1_id = $1 OR player2_id = $2 OR winner_id = $3',
      [id, id, id]
    );
    return res.rows[0]?.count || 0;
  }

  /** Team name is per tournament, not global. */
  async function setTournamentTeam(tournamentId, playerId, team) {
    await db.query(
      'UPDATE axsuck.tournament_players SET team = $1 WHERE tournament_id = $2 AND player_id = $3',
      [team || '', tournamentId, playerId]
    );
  }

  async function exists(id) {
    const res = await db.query('SELECT id FROM axsuck.players WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  async function list() {
    const res = await db.query(`SELECT * FROM axsuck.players`);
    return res.rows.map(p => ({
      ...p,
      display_name: getPlayerDisplayName(p)
    })).sort((a, b) => a.display_name.localeCompare(b.display_name));
  }

  return {
    getById,
    rememberKey,
    upsert,
    touch,
    getTournaments,
    list,
    exists,
    byKey,
    matchAppearances,
    setTournamentTeam,
    setBnetIds,
    setBnetIdsRaw,
    setMainRace,
    setLastIp,
    bnetIdsFor,
    activeTournamentIds,
  };
}
