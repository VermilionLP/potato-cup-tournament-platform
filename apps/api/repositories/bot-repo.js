// What the QQ bot routes (routes/bot.js) read and write: queued notices
// (axsuck.bot_notices), QQ bindings and binding codes (axsuck.qq_bindings,
// axsuck.qq_bind_codes), and a bound player's events and open matches.

import { getPlayerDisplayName } from './player-repo.js';

export function BotRepo(db) {
  return {
    // ---- Notices

    /** `column`: sent_at (QQ) or discord_sent_at (lib/bot-notices.js NOTICE_PLATFORMS). */
    async markSent(ids, column = 'sent_at') {
      if (!['sent_at', 'discord_sent_at'].includes(column)) throw new Error(`bad column ${column}`);
      await db.query(`UPDATE axsuck.bot_notices SET ${column} = NOW() WHERE id = ANY($1::bigint[]) AND ${column} IS NULL`, [ids]);
    },

    // ---- Bindings

    /** The player bound to a QQ openid, or null. */
    async playerOf(openid) {
      const { rows } = await db.query('SELECT player_id FROM axsuck.qq_bindings WHERE openid = $1', [openid]);
      return rows[0]?.player_id ?? null;
    },

    async bind(openid, playerId) {
      await db.query(`
        INSERT INTO axsuck.qq_bindings (openid, player_id) VALUES ($1, $2)
        ON CONFLICT (openid) DO UPDATE SET player_id = EXCLUDED.player_id, bound_at = NOW()
      `, [openid, playerId]);
    },

    /** The official QQ bot saw this openid in a group (`group`: its openid): the one it can @ there. How many rows (0: not bound). */
    async seenInGroup(openid, group = null) {
      const { rowCount } = await db.query('UPDATE axsuck.qq_bindings SET group_seen_at = NOW() WHERE openid = $1', [openid]);
      if (rowCount && group) {
        await db.query(`
          INSERT INTO axsuck.qq_group_seen (group_openid, openid) VALUES ($1, $2)
          ON CONFLICT (group_openid, openid) DO UPDATE SET seen_at = NOW()
        `, [group, openid]);
      }
      return rowCount;
    },

    /** Removes one openid's binding; how many rows went. */
    async unbind(openid) {
      return (await db.query('DELETE FROM axsuck.qq_bindings WHERE openid = $1', [openid])).rowCount;
    },

    /** When each of a player's bindings was made, newest first. */
    async bindingsOf(playerId) {
      return (await db.query('SELECT bound_at FROM axsuck.qq_bindings WHERE player_id = $1 ORDER BY bound_at DESC', [playerId])).rows;
    },

    /** Removes a player's bindings and codes. */
    async unbindPlayer(playerId) {
      await db.query('DELETE FROM axsuck.qq_bindings WHERE player_id = $1', [playerId]);
      await db.query('DELETE FROM axsuck.qq_bind_codes WHERE player_id = $1', [playerId]);
    },

    // ---- Binding codes

    async playerExists(playerId) {
      return (await db.query('SELECT id FROM axsuck.players WHERE id = $1', [playerId])).rows.length > 0;
    },

    /** Drops the player's old codes and every expired one. */
    async clearCodes(playerId) {
      await db.query('DELETE FROM axsuck.qq_bind_codes WHERE player_id = $1 OR expires_at < NOW()', [playerId]);
    },

    /** Stores a code; null if it is taken. */
    async addCode(code, playerId, minutes) {
      const { rows } = await db.query(`
        INSERT INTO axsuck.qq_bind_codes (code, player_id, expires_at)
        VALUES ($1, $2, NOW() + ($3::int * INTERVAL '1 minute'))
        ON CONFLICT (code) DO NOTHING
        RETURNING code, expires_at
      `, [code, playerId, minutes]);
      return rows[0] || null;
    },

    /** Uses a live code once (at most maxUses times); its player, or null. */
    async useCode(code, maxUses) {
      const { rows } = await db.query(
        'UPDATE axsuck.qq_bind_codes SET uses = uses + 1 WHERE code = $1 AND expires_at > NOW() AND uses < $2 RETURNING player_id',
        [code, maxUses],
      );
      return rows[0]?.player_id ?? null;
    },

    // ---- A player's events and matches

    /** The player's unfinished events, with their check-in state. */
    async unfinishedEvents(playerId) {
      return (await db.query(`
        SELECT t.id, t.name, t.status, t.scheduled_time, t.checkin_enabled, t.checkin_opened_at, tp.checked_in_at, tp.forfeited,
               t.game_mode, t.format, t.playoff_format, t.vehicle_pool, t.tier, t.event_kind
        FROM axsuck.tournament_players tp
        JOIN axsuck.tournaments t ON t.id = tp.tournament_id
        WHERE tp.player_id = $1 AND t.status <> 'completed'
        ORDER BY t.scheduled_time, t.id
      `, [playerId])).rows;
    },

    /** The player's pending matches with both players, in these events. */
    async pendingMatches(playerId, tournamentIds) {
      if (!tournamentIds.length) return [];
      return (await db.query(`
        SELECT id, tournament_id, player1_id, player2_id, status, pending_report, banpick
        FROM axsuck.matches
        WHERE tournament_id = ANY($2::text[]) AND status = 'pending'
          AND (player1_id = $1 OR player2_id = $1)
          AND player1_id IS NOT NULL AND player2_id IS NOT NULL
      `, [playerId, tournamentIds])).rows;
    },

    /** Open matches (both players known, in running events) with the event name. */
    async openMatches(playerId) {
      return (await db.query(`
        SELECT m.*, t.name AS tournament_name, t.event_kind
        FROM axsuck.matches m
        JOIN axsuck.tournaments t ON t.id = m.tournament_id
        WHERE t.status = 'in_progress' AND m.status = 'pending'
          AND (m.player1_id = $1 OR m.player2_id = $1)
          AND m.player1_id IS NOT NULL AND m.player2_id IS NOT NULL AND m.player1_id <> m.player2_id
        ORDER BY t.scheduled_time, m.id
      `, [playerId])).rows;
    },

    /** One open match by id (as openMatches, plus whether its event has Ban / Pick), or null. */
    async openMatch(matchId) {
      return (await db.query(`
        SELECT m.*, t.name AS tournament_name, t.banpick_enabled
        FROM axsuck.matches m
        JOIN axsuck.tournaments t ON t.id = m.tournament_id
        WHERE m.id = $1 AND t.status = 'in_progress' AND m.status = 'pending'
          AND m.player1_id IS NOT NULL AND m.player2_id IS NOT NULL AND m.player1_id <> m.player2_id
      `, [matchId])).rows[0] || null;
    },

    /** Events taking sign-ups, in the order the bot numbers them; whether `playerId` is in each. */
    async openEvents(playerId) {
      return (await db.query(`
        SELECT t.id, t.name, t.scheduled_time, t.player_capacity, t.checkin_enabled, t.checkin_opened_at, t.status,
               t.game_mode, t.format, t.playoff_format, t.vehicle_pool, t.tier, t.event_kind,
               (SELECT COUNT(*)::int FROM axsuck.tournament_players p WHERE p.tournament_id = t.id) AS player_count,
               me.player_id IS NOT NULL AS registered, me.checked_in_at
        FROM axsuck.tournaments t
        LEFT JOIN axsuck.tournament_players me ON me.tournament_id = t.id AND me.player_id = $1
        WHERE t.status = 'registration'
        ORDER BY NULLIF(t.scheduled_time, '') NULLS LAST, t.created_at, t.id
      `, [playerId])).rows;
    },

    /** The player's events in registration with check-in on. */
    async checkinEvents(playerId) {
      return (await db.query(`
        SELECT t.id, t.status, t.scheduled_time, t.checkin_enabled, t.checkin_opened_at FROM axsuck.tournament_players tp
        JOIN axsuck.tournaments t ON t.id = tp.tournament_id
        WHERE tp.player_id = $1 AND t.status = 'registration' AND t.checkin_enabled
      `, [playerId])).rows;
    },

    /** Display names by player id. */
    async names(ids) {
      if (!ids.length) return new Map();
      const { rows } = await db.query('SELECT id, battle_tags FROM axsuck.players WHERE id = ANY($1::text[])', [ids]);
      return new Map(rows.map((p) => [p.id, getPlayerDisplayName(p) || p.id]));
    },
  };
}
