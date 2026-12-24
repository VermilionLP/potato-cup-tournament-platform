// Every minute, while the QQ bots are on: an event that starts within the
// hour gets one notice in the QQ group, with an @ for each registered
// player who has a QQ number in their contact. Same window as the web push
// reminder (lib/push.js), claimed once per event in push_reminders.

import { reminderWindow } from './push.js';
import { parseScheduledDateTime } from './calendar.js';
import { botNoticesEnabled, claimCheckinNotice, clockOf, noticeText, queueBotNotice, queueCheckinOpen } from './bot-notices.js';
import { checkinState, scheduledStart } from './checkin.js';
import { normalizeRanking, revealsToAnnounce } from './season-top.js';
import { beijingDate, currentPeriod, dateOfDay, dayNumber, vehicleOfDay } from '@potato-cup/shared/ladder-season.js';
import { LadderSeasonRepo } from '../repositories/ladder-season-repo.js';

export const QQ_REMINDER_KIND = 'qq-1h';

/** Queues the reminder for every event that is due and not reminded yet. */
export async function queueEventReminders(db, now = Date.now(), log = console) {
  if (!botNoticesEnabled()) return 0;
  const events = (await db.query(`
    SELECT id, name, scheduled_time, checkin_enabled FROM axsuck.tournaments
    WHERE status = 'registration' AND scheduled_time <> ''
  `)).rows;
  let queued = 0;
  for (const e of events) {
    if (!reminderWindow(e.scheduled_time, now)?.due) continue;
    const claimed = await db.query(`
      INSERT INTO axsuck.push_reminders (tournament_id, kind) VALUES ($1, $2)
      ON CONFLICT DO NOTHING RETURNING tournament_id
    `, [e.id, QQ_REMINDER_KIND]);
    if (claimed.rowCount === 0) continue;
    const players = (await db.query(
      'SELECT player_id FROM axsuck.tournament_players WHERE tournament_id = $1 ORDER BY player_id', [e.id],
    )).rows.map((r) => r.player_id);
    const time = clockOf(parseScheduledDateTime(e.scheduled_time));
    if (await queueBotNotice(db, {
      kind: 'soon',
      tournamentId: e.id,
      text: noticeText.soon(e.name, time, e.checkin_enabled),
      mention: players,
      data: { event: e.name, scheduled_time: e.scheduled_time || null, checkin: Boolean(e.checkin_enabled) },
    }, log)) queued += 1;
  }
  return queued;
}

/** Check-in opened by the clock (30 minutes before the start): one message per event, unless an admin opened it by hand. */
export async function queueCheckinOpens(db, now = Date.now(), log = console) {
  if (!botNoticesEnabled()) return 0;
  const events = (await db.query(`
    SELECT id, name, status, scheduled_time, checkin_enabled, checkin_opened_at FROM axsuck.tournaments
    WHERE status = 'registration' AND checkin_enabled AND scheduled_time <> ''
  `)).rows;
  let queued = 0;
  for (const e of events) {
    if (!checkinState(e, now).open || !(now < scheduledStart(e.scheduled_time))) continue;
    if (!(await claimCheckinNotice(db, e.id))) continue;
    if (await queueCheckinOpen(db, e, log)) queued += 1;
  }
  return queued;
}

/**
 * The season's Top 20: each place revealed since the last tick gets a QQ
 * notice (with an @ for the player). `describe(season, id)` gives the
 * player's name and a line of their season (routes pass it; tests stub it).
 */
export async function queueTopReveals(db, now = Date.now(), log = console, describe = async (season, id) => ({ name: id, line: '' })) {
  if (!botNoticesEnabled()) return 0;
  const rows = (await db.query('SELECT * FROM axsuck.season_top WHERE start_at IS NOT NULL')).rows;
  let queued = 0;
  for (const row of rows) {
    const { ranks, announced } = revealsToAnnounce(row, now);
    if (announced === (Number(row.announced) || 0)) continue;
    // Claim first, so two servers never announce the same place.
    const claimed = await db.query(
      'UPDATE axsuck.season_top SET announced = $2 WHERE season = $1 AND announced = $3 RETURNING season',
      [row.season, announced, Number(row.announced) || 0],
    );
    if (!claimed.rowCount) continue;
    const ranking = normalizeRanking(row.ranking);
    for (const rank of ranks) {
      const id = ranking[rank - 1];
      const { name, line, stats = null } = await describe(row.season, id);
      const data = { season: row.season, rank, name, last: rank === 1, ...(stats ? { stats } : {}) };
      if (await queueBotNotice(db, { kind: 'top', tournamentId: null, text: noticeText.topReveal(row.season, rank, name, line), mention: [id], data }, log)) queued += 1;
    }
  }
  return queued;
}

/**
 * The Discord ranked ladder's vehicle of the day: once a day (after Beijing
 * midnight), a `ladder_day` notice with today's and tomorrow's vehicles
 * (Discord only, lib/bot-notices.js). Returns the queued row id or null.
 */
export async function queueLadderDay(db, now = Date.now(), log = console, repo = LadderSeasonRepo(db)) {
  if (!botNoticesEnabled()) return null;
  const today = beijingDate(new Date(now));
  const period = currentPeriod(await repo.periods(), today);
  const vehicle = period && vehicleOfDay(period, today);
  if (!vehicle || !(await repo.claimAnnouncement(period.id, today))) return null;
  const tomorrow = vehicleOfDay(period, dateOfDay(dayNumber(today) + 1));
  return queueBotNotice(db, {
    kind: 'ladder_day',
    tournamentId: period.tournament_id || null,
    text: noticeText.ladderDay({ period: period.name, vehicle, tomorrow, first: today === period.starts_on }),
    data: {
      period: period.name,
      game_mode: period.game_mode,
      vehicle_pool: period.vehicle_pool,
      date: today,
      vehicle,
      tomorrow: tomorrow || null,
      ends_on: period.ends_on,
      first: today === period.starts_on,
    },
  }, log);
}

export function startBotScheduler(fastify, { describeTop } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await queueEventReminders(fastify.db, Date.now(), fastify.log);
      await queueCheckinOpens(fastify.db, Date.now(), fastify.log);
      await queueTopReveals(fastify.db, Date.now(), fastify.log, describeTop);
      await queueLadderDay(fastify.db, Date.now(), fastify.log);
    } catch (err) {
      fastify.log.error({ err }, 'bot reminder tick failed');
    } finally {
      running = false;
    }
  };
  setInterval(tick, 60_000).unref?.();
  setTimeout(tick, 5_000).unref?.();
}
