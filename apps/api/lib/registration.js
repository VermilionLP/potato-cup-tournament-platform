// Registering for an event, withdrawing and checking in: the rules, shared
// by the site's routes (routes/registrations.js, after requireSelfOrAdmin)
// and the official QQ bot's (routes/bot.js, for the player bound to the
// QQ account). Callers check who may act; these check what may happen.
// `admin` lifts the player-only limits (contact, ladder limit, the
// check-in window), as on the site.

import { PlayerRepo } from '../repositories/player-repo.js';
import { TournamentRepo } from '../repositories/tournament-repo.js';
import { LadderRepo } from '../repositories/ladder-repo.js';
import { CONTACT_REQUIRED, contactOk } from './contact.js';
import { checkinState } from './checkin.js';
import { hasLadderLimit, ladderLimitProblem } from './ladder-limit.js';
import { claimCheckinNotice, queueCheckinOpen, queueDiscordRole } from './bot-notices.js';
import { normalizeEventPool } from './tournament-config.js';

async function eventOr404(fastify, tournamentId) {
  const t = await TournamentRepo(fastify.db).getById(tournamentId);
  if (!t) throw fastify.httpErrors.notFound('Tournament not found');
  return t;
}

function reseed(fastify, t) {
  if (t.seed_mode === 'manual') return null;
  return LadderRepo(fastify.db).autoSeeds(t.id).then(() => {
    fastify.tournamentEvents.emit(`update:${t.id}`, { type: 'seeds_updated' });
  });
}

/**
 * Adds the player. `seenIp`: the request's IP when the player acts for
 * themselves (kept as their last IP, as before). Returns the event row.
 */
export async function registerPlayer(fastify, { tournamentId, playerId, admin = false, seenIp = null }) {
  const players = PlayerRepo(fastify.db);
  const tourneys = TournamentRepo(fastify.db);
  const t = await eventOr404(fastify, tournamentId);
  if (t.status !== 'registration') throw fastify.httpErrors.badRequest('报名已截止');

  const existing = await players.getById(playerId);
  if (!admin && !(await contactOk(fastify.db, playerId, existing?.battle_tags))) throw fastify.httpErrors.badRequest(CONTACT_REQUIRED);
  // Ladder limit: players signing up themselves; admins can add anyone.
  if (hasLadderLimit(t) && !admin) {
    const problem = ladderLimitProblem(t, await LadderRepo(fastify.db).limitStanding(t, playerId));
    if (problem) throw fastify.httpErrors.forbidden(problem);
  }

  if (!existing) {
    await players.upsert(playerId, 'cn', '', '', '{}', seenIp);
  } else if (seenIp) {
    await fastify.db.query('UPDATE axsuck.players SET last_ip = $1, last_seen_at = NOW() WHERE id = $2', [seenIp, playerId]);
  }
  let added;
  try {
    added = await tourneys.addPlayer(tournamentId, playerId);
  } catch (err) {
    if (err?.message === 'Tournament is full') throw fastify.httpErrors.conflict('报名人数已满');
    throw err;
  }
  if (!added) throw fastify.httpErrors.conflict('已经报名了');

  // Registration defaults to ladder-ordered seeds; manual seed edits opt out.
  await reseed(fastify, t);
  fastify.tournamentEvents.emit(`update:${tournamentId}`, { type: 'player_registered', player_id: playerId });
  // The Discord bot gives the player the role of this event type (DISCORD_EVENT_ROLES), if their Discord is bound.
  await queueDiscordRole(fastify.db, { playerId, eventType: normalizeEventPool(t.vehicle_pool), event: t }, fastify.log);
  return t;
}

/** Removes the player; `onlyOpen` refuses once registration has closed (the bot). Returns whether they were registered. */
export async function unregisterPlayer(fastify, { tournamentId, playerId, onlyOpen = false }) {
  const t = await eventOr404(fastify, tournamentId);
  if (onlyOpen && t.status !== 'registration') throw fastify.httpErrors.badRequest('报名已截止，请联系管理员退出');
  const was = await fastify.db.query(
    'SELECT 1 FROM axsuck.tournament_players WHERE tournament_id = $1 AND player_id = $2', [tournamentId, playerId],
  );
  await TournamentRepo(fastify.db).removePlayer(tournamentId, playerId);
  await reseed(fastify, t);
  fastify.tournamentEvents.emit(`update:${tournamentId}`, { type: 'player_unregistered', player_id: playerId });
  if (was.rows.length > 0) {
    // The Discord role of this event type goes too, unless they are still in another unfinished event of that type.
    const eventType = normalizeEventPool(t.vehicle_pool);
    const other = await fastify.db.query(
      `SELECT 1 FROM axsuck.tournament_players tp JOIN axsuck.tournaments x ON x.id = tp.tournament_id
       WHERE tp.player_id = $1 AND x.id <> $2 AND x.vehicle_pool = $3 AND x.status <> 'completed'
         AND x.event_kind IS DISTINCT FROM 'ladder' LIMIT 1`,
      [playerId, tournamentId, eventType],
    );
    if (!other.rows.length) await queueDiscordRole(fastify.db, { playerId, eventType, event: t, remove: true }, fastify.log);
  }
  return was.rows.length > 0;
}

/** An admin opens check-in (before its time too) and calls the players who have not checked in; again when it is open already. */
export async function openCheckin(fastify, tournamentId) {
  const t = await eventOr404(fastify, tournamentId);
  if (!t.checkin_enabled) throw fastify.httpErrors.badRequest('这场赛事不需要签到');
  if (t.status !== 'registration') throw fastify.httpErrors.badRequest('只有报名阶段的赛事可以开始签到');
  const alreadyOpen = checkinState(t).open;
  if (!alreadyOpen) {
    await fastify.db.query('UPDATE axsuck.tournaments SET checkin_opened_at = NOW(), updated_at = NOW() WHERE id = $1', [tournamentId]);
    fastify.tournamentEvents.emit(`update:${tournamentId}`, { type: 'checkin_opened' });
  }
  // The automatic message (lib/bot-scheduler.js) is not sent on top of this one.
  await claimCheckinNotice(fastify.db, tournamentId);
  const notified = await queueCheckinOpen(fastify.db, t, fastify.log);
  return { already_open: alreadyOpen, notified };
}

/** Checks the player in (or takes it back). Players only while check-in is open; admins any time during registration. */
export async function setCheckin(fastify, { tournamentId, playerId, checkedIn, admin = false }) {
  const t = await eventOr404(fastify, tournamentId);
  if (!t.checkin_enabled) throw fastify.httpErrors.badRequest('这场赛事不需要签到');
  if (t.status !== 'registration') throw fastify.httpErrors.badRequest('赛事已开始，签到已结束');
  if (!admin && !checkinState(t).open) {
    throw fastify.httpErrors.badRequest('签到将在开赛前 30 分钟开放');
  }
  const res = await fastify.db.query(`
    UPDATE axsuck.tournament_players SET checked_in_at = ${checkedIn ? 'COALESCE(checked_in_at, NOW())' : 'NULL'}
    WHERE tournament_id = $1 AND player_id = $2
    RETURNING checked_in_at
  `, [tournamentId, playerId]);
  if (!res.rowCount) throw fastify.httpErrors.badRequest('该选手没有报名这场赛事');
  fastify.tournamentEvents.emit(`update:${tournamentId}`, { type: checkedIn ? 'player_checked_in' : 'player_checkin_undone', player_id: playerId });
  return { player_id: playerId, checked_in_at: res.rows[0].checked_in_at };
}
