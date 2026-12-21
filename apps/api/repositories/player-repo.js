import { inTransaction } from '../lib/transaction.js';

export function getPlayerDisplayName(player) {
  if (!player) return '';
  return player.id;
}

/**
 * Moves everything of player oldId onto targetId and deletes oldId: event
 * registrations, time and custom votes, matches and the device key.
 * Profile fields the target lacks (flag, team, link, contact) are filled
 * in from oldId. Runs on a client inside the caller's transaction.
 */
export async function mergePlayerInto(client, oldId, targetId) {
  if (oldId === targetId) throw new Error('Cannot merge a player into themselves');
  const one = async (sql, params) => (await client.query(sql, params)).rows[0] || null;
  const oldPlayer = await one('SELECT * FROM axsuck.players WHERE id = $1', [oldId]);
  const targetPlayer = await one('SELECT * FROM axsuck.players WHERE id = $1', [targetId]);
  if (!oldPlayer) throw new Error(`Source player not found: ${oldId}`);
  if (!targetPlayer) throw new Error(`Target player not found: ${targetId}`);

  // 0. Device key: the target keeps its own; otherwise it takes oldId's, so a
  // rename keeps the player's device working.
  await client.query(`
    UPDATE axsuck.player_keys SET player_id = $2
    WHERE player_id = $1
      AND NOT EXISTS (SELECT 1 FROM axsuck.player_keys WHERE player_id = $2)
  `, [oldId, targetId]);

  // QQ / Discord sign-in keys follow the player (routes/login.js).
  await client.query('UPDATE axsuck.player_sessions SET player_id = $2 WHERE player_id = $1', [oldId, targetId]);

  // QQ bot bindings follow the player (lib/bot-auth.js, routes/bot.js); open bind codes are dropped.
  await client.query('UPDATE axsuck.qq_bindings SET player_id = $2 WHERE player_id = $1', [oldId, targetId]);
  await client.query('DELETE FROM axsuck.qq_bind_codes WHERE player_id = $1', [oldId]);

  // 1. Event registrations (the target's own entry wins in a shared event).
  await client.query(`
    DELETE FROM axsuck.tournament_players o
    WHERE o.player_id = $1
      AND EXISTS (SELECT 1 FROM axsuck.tournament_players t
                  WHERE t.tournament_id = o.tournament_id AND t.player_id = $2)
  `, [oldId, targetId]);
  await client.query('UPDATE axsuck.tournament_players SET player_id = $2 WHERE player_id = $1', [oldId, targetId]);

  // 2. Time votes and 3. custom votes (drop exact duplicates first).
  await client.query(`
    DELETE FROM axsuck.time_votes o
    WHERE o.player_id = $1
      AND EXISTS (SELECT 1 FROM axsuck.time_votes t
                  WHERE t.tournament_id = o.tournament_id AND t.player_id = $2 AND t.proposed_time = o.proposed_time)
  `, [oldId, targetId]);
  await client.query('UPDATE axsuck.time_votes SET player_id = $2 WHERE player_id = $1', [oldId, targetId]);

  // 5. Matches.
  await client.query('UPDATE axsuck.matches SET player1_id = $2 WHERE player1_id = $1', [oldId, targetId]);
  await client.query('UPDATE axsuck.matches SET player2_id = $2 WHERE player2_id = $1', [oldId, targetId]);
  await client.query('UPDATE axsuck.matches SET winner_id = $2 WHERE winner_id = $1', [oldId, targetId]);
  // Discord ladder challenges (lib/ladder-queue.js).
  await client.query('UPDATE axsuck.ladder_challenges SET challenger_id = $2 WHERE challenger_id = $1', [oldId, targetId]);
  await client.query('UPDATE axsuck.ladder_challenges SET opponent_id = $2 WHERE opponent_id = $1', [oldId, targetId]);

  // 6. Profile: every field the target is missing (flag, team, Liquipedia
  // link, QQ / Discord contact, Statshark id with its spaded vehicles, War
  // Thunder account) is
  // taken from the merged player.
  // last_seen_at keeps the later of the two.
  const parse = (v, fallback) => {
    try {
      const out = typeof v === 'string' ? JSON.parse(v || 'null') : v;
      return out ?? fallback;
    } catch {
      return fallback;
    }
  };
  const blank = (v) => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
  const asObject = (v) => {
    const o = parse(v, {});
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  };
  const contact = asObject(targetPlayer.battle_tags);
  for (const [k, v] of Object.entries(asObject(oldPlayer.battle_tags))) {
    if (blank(contact[k]) && !blank(v)) contact[k] = v;
  }
  await client.query(`
    UPDATE axsuck.players
    SET flag = COALESCE(NULLIF(flag, ''), NULLIF($2, '')),
        team = COALESCE(NULLIF(team, ''), $3, ''),
        link = COALESCE(NULLIF(link, ''), $4, ''),
        battle_tags = $5,
        last_seen_at = GREATEST(last_seen_at, $6::timestamptz)
    WHERE id = $1
  `, [
    targetId,
    oldPlayer.flag || '',
    oldPlayer.team || '',
    oldPlayer.link || '',
    JSON.stringify(contact),
    oldPlayer.last_seen_at ? new Date(oldPlayer.last_seen_at).toISOString() : null,
  ]);
  if (!targetPlayer.statshark_id && oldPlayer.statshark_id) {
    await client.query(
      'UPDATE axsuck.players SET statshark_id = $2, spaded_units = $3, spaded_fetched_at = $4, spaded_error = $5 WHERE id = $1',
      [targetId, oldPlayer.statshark_id, oldPlayer.spaded_units ?? null, oldPlayer.spaded_fetched_at ?? null, oldPlayer.spaded_error ?? null],
    );
  }

  // The War Thunder account (WTApi, migration 067): the UID is unique, so it
  // leaves the old record first.
  if (!targetPlayer.wt_uid && oldPlayer.wt_uid) {
    await client.query('UPDATE axsuck.players SET wt_uid = NULL WHERE id = $1', [oldId]);
    await client.query(
      'UPDATE axsuck.players SET wt_uid = $2, wt_nick = $3, wt_bound_at = $4 WHERE id = $1',
      [targetId, oldPlayer.wt_uid, oldPlayer.wt_nick ?? null, oldPlayer.wt_bound_at ?? null],
    );
  }

  // 7. Remember the old id (and ids that already pointed at it) so the
  // Liquipedia import maps that name onto the kept player.
  await client.query('UPDATE axsuck.player_aliases SET player_id = $2 WHERE player_id = $1', [oldId, targetId]);
  await client.query(`
    INSERT INTO axsuck.player_aliases (alias, player_id) VALUES ($1, $2)
    ON CONFLICT (alias) DO UPDATE SET player_id = EXCLUDED.player_id
  `, [oldId, targetId]);
  await client.query('DELETE FROM axsuck.player_aliases WHERE alias = $1', [targetId]);

  // 8. The old player.
  await client.query('DELETE FROM axsuck.players WHERE id = $1', [oldId]);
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

  // statshark: undefined keeps the player's Statshark id, '' removes it; a
  // new id drops the spaded vehicles fetched for the old one.
  async function upsert(id, flag = 'cn', team = '', link = '', battleTags = '{}', lastIp = null, statshark = undefined) {
    await db.query(`
      INSERT INTO axsuck.players (id, flag, team, link, battle_tags, last_ip, last_seen_at, statshark_id)
      VALUES ($1, $2, $3, $4, $5, $6, NOW(), NULLIF($7, ''))
      ON CONFLICT (id) DO UPDATE SET 
        flag = EXCLUDED.flag,
        team = EXCLUDED.team,
        link = EXCLUDED.link,
        battle_tags = EXCLUDED.battle_tags,
        statshark_id = CASE WHEN $7::text IS NULL THEN axsuck.players.statshark_id ELSE EXCLUDED.statshark_id END,
        spaded_units = CASE WHEN $7::text IS NULL OR NULLIF($7, '') IS NOT DISTINCT FROM axsuck.players.statshark_id THEN axsuck.players.spaded_units END,
        spaded_fetched_at = CASE WHEN $7::text IS NULL OR NULLIF($7, '') IS NOT DISTINCT FROM axsuck.players.statshark_id THEN axsuck.players.spaded_fetched_at END,
        spaded_error = CASE WHEN $7::text IS NULL OR NULLIF($7, '') IS NOT DISTINCT FROM axsuck.players.statshark_id THEN axsuck.players.spaded_error END,
        last_ip = COALESCE(EXCLUDED.last_ip, axsuck.players.last_ip),
        last_seen_at = CASE
          WHEN EXCLUDED.last_ip IS NOT NULL THEN NOW()
          ELSE axsuck.players.last_seen_at
        END
    `, [id, flag || 'cn', team || '', link || '', battleTags || '{}', lastIp, statshark === undefined ? null : statshark]);
    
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

  async function list() {
    const res = await db.query(`SELECT * FROM axsuck.players`);
    return res.rows.map(p => ({
      ...p,
      display_name: getPlayerDisplayName(p)
    })).sort((a, b) => a.display_name.localeCompare(b.display_name));
  }

  /** Every player's event count, last event and whether a device key is bound; and the old IDs. */
  async function lookupIndex() {
    const [rowsRes, aliasRes] = await Promise.all([
      db.query(`
        WITH played AS (
          SELECT player_id, tournament_id FROM axsuck.tournament_players
          UNION SELECT player1_id, tournament_id FROM axsuck.matches WHERE player1_id IS NOT NULL
          UNION SELECT player2_id, tournament_id FROM axsuck.matches WHERE player2_id IS NOT NULL
        ), last_event AS (
          SELECT DISTINCT ON (pl.player_id) pl.player_id, t.name
          FROM played pl JOIN axsuck.tournaments t ON t.id = pl.tournament_id
          ORDER BY pl.player_id, COALESCE(t.played_at, t.created_at) DESC
        )
        SELECT p.id, p.last_seen_at,
               (SELECT COUNT(DISTINCT tournament_id)::int FROM played WHERE player_id = p.id) AS events,
               le.name AS last_event,
               (EXISTS (SELECT 1 FROM axsuck.player_keys k WHERE k.player_id = p.id)
                OR EXISTS (SELECT 1 FROM axsuck.player_sessions s WHERE s.player_id = p.id)) AS key_bound
        FROM axsuck.players p
        LEFT JOIN last_event le ON le.player_id = p.id
      `),
      db.query('SELECT alias, player_id FROM axsuck.player_aliases'),
    ]);
    return { rows: rowsRes.rows, aliases: aliasRes.rows };
  }

  /** Pairs an admin marked as different people, as [a, b]. */
  async function notDuplicates() {
    return (await db.query('SELECT player_a, player_b FROM axsuck.player_not_duplicates')).rows.map((r) => [r.player_a, r.player_b]);
  }

  async function markNotDuplicate(a, b) {
    await db.query('INSERT INTO axsuck.player_not_duplicates (player_a, player_b) VALUES ($1, $2) ON CONFLICT DO NOTHING', [a, b]);
  }

  /** The player's unfinished events (id and status). */
  async function activeEvents(playerId) {
    return (await db.query(
      `SELECT t.id, t.status FROM axsuck.tournament_players tp
       JOIN axsuck.tournaments t ON t.id = tp.tournament_id
       WHERE tp.player_id = $1 AND t.status <> 'completed'`,
      [playerId],
    )).rows;
  }

  /** Whether the player is in any match (then they can only be merged). */
  async function hasPlayed(playerId) {
    const { rows } = await db.query(
      'SELECT 1 FROM axsuck.matches WHERE player1_id = $1 OR player2_id = $1 OR winner_id = $1 LIMIT 1',
      [playerId],
    );
    return rows.length > 0;
  }

  /** A rename: a fresh record that everything of the old one moves to (the old id stays as an alias). */
  async function rename(oldId, newId, lastIp) {
    await inTransaction(db, async (client) => {
      await client.query('INSERT INTO axsuck.players (id, flag) VALUES ($1, $2)', [newId, '']);
      await mergePlayerInto(client, oldId, newId);
      await client.query('UPDATE axsuck.players SET last_ip = $2 WHERE id = $1', [newId, lastIp || null]);
    });
  }

  async function merge(oldId, targetId) {
    await inTransaction(db, (client) => mergePlayerInto(client, oldId, targetId));
  }

  /** Deletes a player who never played, with their registrations and votes. */
  async function remove(playerId) {
    await inTransaction(db, async (client) => {
      await client.query('DELETE FROM axsuck.tournament_players WHERE player_id = $1', [playerId]);
      await client.query('DELETE FROM axsuck.time_votes WHERE player_id = $1', [playerId]);
      await client.query('DELETE FROM axsuck.players WHERE id = $1', [playerId]);
    });
  }

  /** The team shown for the player in one event. */
  async function setEventTeam(tournamentId, playerId, team) {
    await db.query(`
      UPDATE axsuck.tournament_players
      SET team = $1
      WHERE tournament_id = $2 AND player_id = $3
    `, [team || '', tournamentId, playerId]);
  }

  return {
    getById, upsert, touch, getTournaments, list,
    lookupIndex, notDuplicates, markNotDuplicate, activeEvents, hasPlayed, rename, merge, remove, setEventTeam,
  };
}
