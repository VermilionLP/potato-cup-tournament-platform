// Opening an in-game lobby (WTApi) for two players, shared by the match-day
// console (routes/wtapi.js: POST /tournaments/:id/matches/:matchId/lobby)
// and the Discord ladder (lib/ladder-queue.js: an accepted /queue or
// /practice challenge). Player 1 goes to team A, player 2 to team B; the
// vehicle, when given and not premium, is handed to both (slotbar). A match's
// lobby queues the `lobby` notice that @s both players (QQ group, Discord
// thread); a practice lobby has no match and no notice.

import { createRequest, lobbyName, missionOf, rosterOf } from './lobby-rules.js';
import { slotbarFor } from './match-vehicle.js';
import { noticeText, queueBotNotice } from '../bot-notices.js';

/** The site's host for mission links (http://<host>/api/missions/<id>.blk). */
export function siteHost(req = null) {
  return process.env.SITE_HOST || req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
}

/**
 * Opens the lobby. `spectators`: [[uid, playerId, name]]. Returns the
 * match_lobbies row (status 'failed' with the error when WTApi refused).
 * Throws 'NO_MISSION' when the mission is missing or malformed.
 */
export async function openLobby(fastify, {
  bot, event, match = null, p1, p2, missionId = null, missionUrl = null, missionName = null, host = siteHost(),
  vehicle = null, spectators = [], createdBy = null, noticeData = {},
}) {
  const mission = missionOf({ missionId, missionUrl, missionName, host });
  if (!mission) throw Object.assign(new Error('请选择比赛地图，或填写任务链接 / 内置任务名'), { code: 'NO_MISSION' });
  const slotbar = vehicle ? slotbarFor(vehicle) : null;
  const request = createRequest({ event, p1, p2, mission, slotbar, spectators: spectators.map(([uid]) => uid) });
  const row = await bot.create({
    tournamentId: event.id, matchId: match?.id ?? null, missionId, vehicle: slotbar ? vehicle : null, request,
    roster: rosterOf(p1, p2, spectators), createdBy,
  });
  if (row.status !== 'failed' && match) {
    // Tell both players in the QQ group / Discord thread (with an @).
    await queueBotNotice(fastify.db, {
      kind: 'lobby',
      tournamentId: event.id,
      matchId: match.id,
      text: noticeText.lobby(event?.name, match.player1_id, match.player2_id, lobbyName(event), slotbar ? vehicle.name : null),
      mention: [match.player1_id, match.player2_id],
      data: {
        event: event?.name || null, a: match.player1_id, b: match.player2_id, room: lobbyName(event),
        vehicle: slotbar ? vehicle.name : null, vehicle_unit: slotbar ? vehicle.unit || null : null, vehicle_nation: slotbar ? vehicle.nation || null : null,
        game_mode: event?.game_mode || null, vehicle_pool: event?.vehicle_pool || null, ...noticeData,
      },
    }, fastify.log);
  }
  return row;
}
