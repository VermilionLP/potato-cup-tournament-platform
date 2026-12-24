import { getPlayerDisplayName } from './player-repo.js';
import { inTransaction } from '../lib/transaction.js';
import { CHECKIN_NOTICE_KIND } from '../lib/bot-notices.js';
import { isSameVoteTime, normalizeVoteTime } from '../lib/vote-time.js';
import {
  normalizeEventPool,
  normalizeGameMode,
  resolveInitialStatus,
  SUPPORTED_FORMATS,
} from '../lib/tournament-config.js';
import { parseSwissRounds } from '../lib/swiss.js';
import { PLAYOFF_FORMATS } from '../lib/group-stage.js';

export function TournamentRepo(db) {
  async function list() {
    const res = await db.query(`
      SELECT
        t.*,
        COUNT(tp.player_id)::int AS player_count,
        (SELECT COUNT(DISTINCT tv.player_id)::int
         FROM axsuck.time_votes tv
         WHERE tv.tournament_id = t.id) AS voter_count
      FROM axsuck.tournaments t
      LEFT JOIN axsuck.tournament_players tp ON tp.tournament_id = t.id
      -- The Discord ranked ladder's events (one per period) are not events
      -- people browse: the ladder page shows them.
      WHERE t.event_kind IS DISTINCT FROM 'ladder'
      GROUP BY t.id
      ORDER BY COALESCE(t.played_at, t.created_at) DESC, t.id ASC
    `);
    return res.rows;
  }

  async function getById(id) {
    const res = await db.query(`
      SELECT
        t.*,
        COUNT(tp.player_id)::int AS player_count,
        (SELECT COUNT(DISTINCT tv.player_id)::int
         FROM axsuck.time_votes tv
         WHERE tv.tournament_id = t.id) AS voter_count
      FROM axsuck.tournaments t
      LEFT JOIN axsuck.tournament_players tp ON tp.tournament_id = t.id
      WHERE t.id = $1
      GROUP BY t.id
    `, [id]);
    return res.rows[0] || null;
  }

  async function create({ id, name, description, player_capacity, hold_third_place, loser_advances, scheduled_time, game_mode, vehicle_pool, format, grand_final_reset, swiss_rounds, banpick_enabled, playoff_format, advance_per_group, points_table = null, points_season = '', points_kind = 'weekly', points_invite = false, tier = null, kind = null, checkin_enabled = false, vehicle_template = null, ladder_max_mmr = null, ladder_max_tier = null }) {
    const scheduledTime = String(scheduled_time || '').trim();
    const bracketFormat = SUPPORTED_FORMATS.includes(format) ? format : SUPPORTED_FORMATS[0];
    // Two-stage events: `format` is the group stage, `playoff_format` the playoff.
    const playoffFormat = PLAYOFF_FORMATS.includes(playoff_format) ? playoff_format : null;
    await db.query(`
      INSERT INTO axsuck.tournaments
        (id, name, description, status, player_capacity, hold_third_place, loser_advances, scheduled_time, game_mode, vehicle_pool, format, grand_final_reset, swiss_rounds, banpick_enabled,
         playoff_format, swiss_group_size, advance_per_group, points_table, points_season, points_kind, points_invite, tier, event_kind,
         checkin_enabled, vehicle_template, ladder_max_mmr, ladder_max_tier, group_draft_enabled)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
    `, [
      id,
      name,
      description || '',
      resolveInitialStatus(scheduledTime),
      player_capacity || 128,
      hold_third_place ? 1 : 0,
      // Classic "loser advances" only applies to a single-stage bracket.
      !playoffFormat && loser_advances ? 1 : 0,
      scheduledTime,
      normalizeGameMode(game_mode),
      normalizeEventPool(vehicle_pool),
      bracketFormat,
      (playoffFormat ? playoffFormat === 'double_elim' : bracketFormat === 'double_elim') && grand_final_reset !== false,
      bracketFormat === 'swiss' ? parseSwissRounds(swiss_rounds) : null,
      banpick_enabled !== false,
      playoffFormat,
      null, // swiss_group_size: groups are added and deleted in 「管理小组」 (group_count)
      playoffFormat ? Number(advance_per_group) || null : null,
      points_table ? JSON.stringify(points_table) : null,
      points_table ? points_season || null : null,
      points_table ? points_kind : null,
      Boolean(points_table && points_invite),
      tier,
      kind,
      Boolean(checkin_enabled),
      vehicle_template || null,
      ladder_max_mmr,
      ladder_max_tier,
      false, // group_draft_enabled: the 选人仪式 mode is gone (migration 066)
    ]);
    return getById(id);
  }

  // The organisers' notes (说明 tab).
  async function setDescription(id, text) {
    await db.query('UPDATE axsuck.tournaments SET description = $2, updated_at = NOW() WHERE id = $1', [id, text]);
    return getById(id);
  }

  // Bracket settings (lib/bracket-settings.js normalizeBracketSettings), before the start.
  async function setBracket(id, b) {
    await db.query(
      `UPDATE axsuck.tournaments
         SET format = $2, loser_advances = $3, grand_final_reset = $4, swiss_rounds = $5,
             playoff_format = $6, swiss_group_size = $7, advance_per_group = $8,
             updated_at = NOW()
       WHERE id = $1`,
      [id, b.format, b.loser_advances, b.grand_final_reset, b.swiss_rounds, b.playoff_format, b.swiss_group_size, b.advance_per_group],
    );
    return getById(id);
  }

  // Ladder limit (lib/ladder-limit.js); nulls clear it.
  async function setLadderLimit(id, maxMmr, maxTier) {
    await db.query(
      'UPDATE axsuck.tournaments SET ladder_max_mmr = $2, ladder_max_tier = $3, updated_at = NOW() WHERE id = $1',
      [id, maxMmr, maxTier],
    );
    return getById(id);
  }

  // Tier (S-D) and kind; null clears either.
  async function setTier(id, tier, kind) {
    await db.query(
      'UPDATE axsuck.tournaments SET tier = $2, event_kind = $3, updated_at = NOW() WHERE id = $1',
      [id, tier, kind],
    );
    return getById(id);
  }

  async function setGameMode(id, mode) {
    await db.query(
      'UPDATE axsuck.tournaments SET game_mode = $1, updated_at = NOW() WHERE id = $2',
      [normalizeGameMode(mode), id],
    );
    return getById(id);
  }

  async function setVehiclePool(id, pool) {
    const res = await db.query(`
      UPDATE axsuck.tournaments
      SET vehicle_pool = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING id
    `, [normalizeEventPool(pool), id]);
    if (!res.rowCount) return null;
    return getById(id);
  }

  // Ban / Pick template chosen by an admin; null = automatic.
  async function setVehicleTemplate(id, template) {
    const res = await db.query(
      'UPDATE axsuck.tournaments SET vehicle_template = $1, updated_at = NOW() WHERE id = $2 RETURNING id',
      [template, id],
    );
    if (!res.rowCount) return null;
    return getById(id);
  }

  async function setPoints(id, table, season, kind = 'weekly', invite = null) {
    // invite null = keep the current setting (cleared with the table).
    const res = await db.query(`
      UPDATE axsuck.tournaments
      SET points_table = $1::jsonb, points_season = $2, points_kind = $3,
          points_invite = CASE WHEN $1::jsonb IS NULL THEN FALSE ELSE COALESCE($4, points_invite) END,
          updated_at = NOW()
      WHERE id = $5
      RETURNING id
    `, [table ? JSON.stringify(table) : null, table ? season || null : null, table ? kind : null, invite, id]);
    if (!res.rowCount) return null;
    return getById(id);
  }

  // Direct Winter Finals invite for the event's champion (直邀).
  async function setPointsInvite(id, invite) {
    const res = await db.query(`
      UPDATE axsuck.tournaments SET points_invite = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING id
    `, [Boolean(invite), id]);
    if (!res.rowCount) return null;
    return getById(id);
  }

  async function rename(id, name) {
    const res = await db.query(`
      UPDATE axsuck.tournaments
      SET name = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING id
    `, [name, id]);
    if (!res.rowCount) return null;
    return getById(id);
  }

  // A new time: check-in opens by the clock again, and is announced again.
  async function setScheduledTime(id, scheduledTime) {
    const res = await db.query(`
      UPDATE axsuck.tournaments
      SET scheduled_time = $1, checkin_opened_at = NULL, updated_at = NOW()
      WHERE id = $2
      RETURNING id
    `, [scheduledTime, id]);
    if (!res.rowCount) return null;
    await db.query('DELETE FROM axsuck.push_reminders WHERE tournament_id = $1 AND kind = $2', [id, CHECKIN_NOTICE_KIND]);
    return getById(id);
  }

  async function setSwissRounds(id, rounds) {
    const res = await db.query(`
      UPDATE axsuck.tournaments SET swiss_rounds = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING id
    `, [rounds, id]);
    return res.rowCount > 0 ? getById(id) : null;
  }

  async function updateStatus(id, status, scheduledTime = null, createdAt = null, updatedAt = null) {
    if (createdAt && updatedAt) {
      await db.query(`
        UPDATE axsuck.tournaments SET status = $1, scheduled_time = $2, created_at = $3, updated_at = $4 WHERE id = $5
      `, [status, scheduledTime || '', createdAt, updatedAt, id]);
    } else if (scheduledTime !== null) {
      await db.query(`
        UPDATE axsuck.tournaments SET status = $1, scheduled_time = $2, updated_at = NOW() WHERE id = $3
      `, [status, scheduledTime, id]);
    } else {
      await db.query(`
        UPDATE axsuck.tournaments SET status = $1, updated_at = NOW() WHERE id = $2
      `, [status, id]);
    }
    return getById(id);
  }

  async function getPlayers(tournamentId) {
    const res = await db.query(`
      SELECT 
        p.id, 
        p.battle_tags,
        COALESCE(NULLIF(p.flag, ''), NULLIF(tp.flag, ''), 'cn') AS flag, 
        COALESCE(NULLIF(tp.team, ''), p.team, '') AS team, 
        COALESCE(NULLIF(tp.link, ''), p.link, '') AS link, 
        tp.seed, 
        tp.swiss_group,
        tp.registered_at,
        tp.checked_in_at,
        tp.forfeited
      FROM axsuck.tournament_players tp
      JOIN axsuck.players p ON p.id = tp.player_id
      WHERE tp.tournament_id = $1
      ORDER BY tp.seed IS NULL, tp.seed ASC, tp.registered_at ASC
    `, [tournamentId]);

    return res.rows.map(r => ({
      ...r,
      display_name: getPlayerDisplayName(r)
    }));
  }

  async function addPlayer(tournamentId, playerId) {
    const existing = await db.query(`
      SELECT 1 FROM axsuck.tournament_players WHERE tournament_id = $1 AND player_id = $2
    `, [tournamentId, playerId]);
    if (existing.rows.length > 0) return false;

    const tourney = await getById(tournamentId);
    if (!tourney) throw new Error('Tournament not found');

    const countRes = await db.query(`
      SELECT COUNT(*)::int as cnt FROM axsuck.tournament_players WHERE tournament_id = $1
    `, [tournamentId]);
    const count = countRes.rows[0]?.cnt || 0;

    if (count >= tourney.player_capacity) {
      throw new Error('Tournament is full');
    }

    await db.query(`
      INSERT INTO axsuck.players (id) VALUES ($1)
      ON CONFLICT (id) DO NOTHING
    `, [playerId]);

    const pRes = await db.query('SELECT team FROM axsuck.players WHERE id = $1', [playerId]);
    const p = pRes.rows[0];

    await db.query(`
      INSERT INTO axsuck.tournament_players (tournament_id, player_id, seed, team) 
      VALUES ($1, $2, $3, $4)
    `, [tournamentId, playerId, count + 1, p?.team || '']);

    return true;
  }

  async function autoRegisterVoters(tournamentId, scheduledTime) {
    if (!normalizeVoteTime(scheduledTime)) return [];
    const tourney = await getById(tournamentId);
    if (!tourney) return [];

    const votes = await db.query(`
      SELECT player_id, proposed_time
      FROM axsuck.time_votes
      WHERE tournament_id = $1
      ORDER BY created_at ASC
    `, [tournamentId]);
    const voters = [];
    const seen = new Set();
    for (const vote of votes.rows) {
      if (!isSameVoteTime(vote.proposed_time, scheduledTime)) continue;
      if (seen.has(vote.player_id)) continue;
      seen.add(vote.player_id);
      voters.push(vote.player_id);
    }
    if (voters.length === 0) return [];

    const existingRes = await db.query(
      'SELECT player_id FROM axsuck.tournament_players WHERE tournament_id = $1',
      [tournamentId],
    );
    const existing = new Set(existingRes.rows.map((row) => row.player_id));
    const countRes = await db.query(
      'SELECT COUNT(*)::int AS cnt FROM axsuck.tournament_players WHERE tournament_id = $1',
      [tournamentId],
    );
    let seed = (countRes.rows[0]?.cnt || 0) + 1;
    const added = [];

    for (const playerId of voters) {
      if (existing.has(playerId)) continue;
      if (seed > tourney.player_capacity) break;
      const playerRes = await db.query('SELECT team FROM axsuck.players WHERE id = $1', [playerId]);
      const res = await db.query(`
        INSERT INTO axsuck.tournament_players (tournament_id, player_id, seed, team)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING
      `, [tournamentId, playerId, seed, playerRes.rows[0]?.team || '']);
      if (res.rowCount > 0) {
        added.push(playerId);
        seed += 1;
      }
    }
    return added;
  }

  async function removePlayer(tournamentId, playerId) {
    await inTransaction(db, async (client) => {
      await client.query(`
        DELETE FROM axsuck.tournament_players WHERE tournament_id = $1 AND player_id = $2
      `, [tournamentId, playerId]);

      // Re-compact remaining player seeds
      const remainingRes = await client.query(`
        SELECT player_id FROM axsuck.tournament_players
        WHERE tournament_id = $1
        ORDER BY seed ASC, registered_at ASC
      `, [tournamentId]);

      for (let idx = 0; idx < remainingRes.rows.length; idx++) {
        const p = remainingRes.rows[idx];
        await client.query(`
          UPDATE axsuck.tournament_players SET seed = $1
          WHERE tournament_id = $2 AND player_id = $3
        `, [idx + 1, tournamentId, p.player_id]);
      }
    });
  }

  async function setSeeds(tournamentId, playerIds) {
    await inTransaction(db, async (client) => {
      await client.query(`
        UPDATE axsuck.tournament_players SET seed = NULL WHERE tournament_id = $1
      `, [tournamentId]);

      for (let idx = 0; idx < playerIds.length; idx++) {
        await client.query(`
          UPDATE axsuck.tournament_players SET seed = $1 WHERE tournament_id = $2 AND player_id = $3
        `, [idx + 1, tournamentId, playerIds[idx]]);
      }
    });
  }

  async function getMatches(tournamentId) {
    const res = await db.query(`
      SELECT * FROM axsuck.matches WHERE tournament_id = $1 ORDER BY round DESC, position ASC
    `, [tournamentId]);
    return res.rows;
  }

  async function getVotes(tournamentId) {
    const res = await db.query(`
      SELECT tv.*, p.battle_tags, p.id AS player_id
      FROM axsuck.time_votes tv
      JOIN axsuck.players p ON p.id = tv.player_id
      WHERE tv.tournament_id = $1
      ORDER BY tv.created_at ASC
    `, [tournamentId]);

    return res.rows.map(r => ({
      ...r,
      display_name: getPlayerDisplayName({ id: r.player_id, battle_tags: r.battle_tags })
    }));
  }

  /** Ids of the events that haven't finished. */
  async function unfinishedIds() {
    const res = await db.query("SELECT id FROM axsuck.tournaments WHERE status != 'completed'");
    return res.rows.map((r) => r.id);
  }

  return {
    setBracket, setDescription, list, getById, create, rename, setVehiclePool, setVehicleTemplate, setPoints, setPointsInvite, setScheduledTime, setSwissRounds, updateStatus, setTier, setLadderLimit, setGameMode, getPlayers, addPlayer, autoRegisterVoters, removePlayer, setSeeds, getMatches, getVotes, unfinishedIds };
}
