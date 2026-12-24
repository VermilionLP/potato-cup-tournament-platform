// The Discord ranked ladder (天梯赛, migration 071, lib/ladder-queue.js).
//
//   GET    /ladder/periods                      every period (the 天梯赛 tab's picker)
//   GET    /ladder/periods/:id                  a period, its matches (newest first) and its table (wins, losses, games)
//   DELETE /ladder/matches/:id                  admins: call off a ladder match with no result yet (closes its lobby, deletes it, no MMR)
//   GET    /ladder/season                       the running period, today's vehicle, the next days, open challenges,
//                                               recent matches; admins also get every period (`periods`)
//   POST   /ladder/seasons                      admins: a new period {name, game_mode, vehicle_pool, starts_on, ends_on,
//                                               vehicles: [{name, nation, br}], mission_id, practice_mission_id, jet_mission_id, practice_jet_mission_id, rewards}
//   PUT    /ladder/seasons/:id                  admins: change it (mode / type only while no match was played)
//   DELETE /ladder/seasons/:id                  admins: delete it (played matches stay and keep counting)
//
// Discord bot (BOT_TOKEN; `openid` = "discord-<user id>", bound with the site's code):
//   GET    /bot/ladder/season                   as GET /ladder/season, for /ranked
//   POST   /bot/ladder/challenges               {openid, kind: ranked | practice, vehicle?}: /queue or /practice (vehicle: practice only, a plane's name)
//   GET    /bot/ladder/challenges/:id           a challenge's card data (to mark it expired)
//   POST   /bot/ladder/challenges/:id/accept    {openid}: the first other player takes it
//   POST   /bot/ladder/challenges/:id/cancel    {openid}: the challenger withdraws it
//   POST   /bot/ladder/cancel                   {openid}: withdraws the player's open challenge (QQ 取消排位)
//   POST   /bot/ladder/invite                   {openid}: invites both players to their match's lobby again (/invite, 重新邀请)
//   POST   /bot/ladder/match/cancel             {openid}: calls off the player's match while no battle was played (/cancelmatch, 取消比赛)
//
// The bot routes take `lang: 'zh'` for Chinese messages (the QQ bot); the
// platform a challenge came from (for announcing it on the other one) is
// read from the openid ("discord-<id>" on Discord).

import { cleanPeriod, periodProblem } from '@potato-cup/shared/ladder-season.js';
import { isAdminRequest, requireAdmin } from '../lib/admin.js';
import { requireBot } from '../lib/bot-auth.js';
import { acceptChallenge, cancelChallenge, cancelLadderMatch, cancelMyMatch, challengeView, periodList, periodRecord, postChallenge, reinviteMine, seasonView } from '../lib/ladder-queue.js';
import { createWtApi } from '../lib/wtapi/http.js';
import { isPremiumUnit, unitIndex } from '../lib/wt-unit-index.js';
import { unitIdOf } from '../../web/src/lib/vehicles/wt-units.js';
import { LadderSeasonRepo } from '../repositories/ladder-season-repo.js';
import { BotRepo } from '../repositories/bot-repo.js';
import { MissionRepo } from '../repositories/mission-repo.js';
import { REGISTER_MESSAGES, discordIdsOf } from '../lib/bot-notices.js';

const OPENID = /^[A-Za-z0-9_-]{8,128}$/;
const langOf = (req) => (req.body?.lang === 'zh' ? 'zh' : 'en');

export default async function ladderSeasonRoutes(fastify, opts = {}) {
  const repo = LadderSeasonRepo(fastify.db);
  // Accepting checks both players are in the game (WTApi /v1/game/online), when a key is set.
  const wtapi = opts.wtapi || createWtApi();
  const online = wtapi.enabled ? (uids) => wtapi.online(uids) : null;
  const bots = BotRepo(fastify.db);
  const missions = MissionRepo(fastify.db);

  // A lib error ({ statusCode, message, code, view }) as the HTTP answer.
  const httpOf = (err) => {
    if (!err?.statusCode || err.statusCode >= 500 || err.validation) return err;
    const out = fastify.httpErrors.createError(err.statusCode, err.message);
    if (err.code) out.code = err.code;
    return out;
  };

  // ------------------------------------------------------------- site

  fastify.get('/ladder/season', async (req) => ({ data: await seasonView(fastify.db, { repo, admin: isAdminRequest(req) }) }));

  // The 天梯赛 tab: every period, and one period's matches and table.
  fastify.get('/ladder/periods', async () => ({ data: await periodList(fastify.db, { repo }) }));
  fastify.get('/ladder/periods/:id', async (req) => {
    const record = await periodRecord(fastify.db, req.params.id, { repo });
    if (!record) throw fastify.httpErrors.notFound('No such ladder period');
    return { data: record };
  });

  // Admins: call off a stuck ladder match (no result yet).
  fastify.delete('/ladder/matches/:id', async (req) => {
    requireAdmin(fastify, req);
    try {
      return { data: await cancelLadderMatch(fastify, req.params.id, { repo }) };
    } catch (err) {
      throw httpOf(err);
    }
  });

  /** The admin's form, cleaned and checked, with each vehicle's game unit filled in. */
  async function periodOf(req, old = null) {
    const p = cleanPeriod(req.body || {});
    const problem = periodProblem(p);
    if (problem) throw fastify.httpErrors.badRequest(problem);
    const index = unitIndex();
    p.vehicles = p.vehicles.map((v) => {
      // unitIdOf takes a vehicle's own `unit` when it has the key, so look the name up without it.
      const unit = v.unit || unitIdOf({ name: v.name, nation: v.nation }, index) || null;
      return { ...v, unit, premium: Boolean(unit && isPremiumUnit(unit, index)) };
    });
    const ids = [p.mission_id, p.practice_mission_id, p.jet_mission_id, p.practice_jet_mission_id].filter(Boolean);
    if (ids.length) {
      const found = new Set((await missions.byIds(ids, { withHidden: true })).map((m) => String(m.id)));
      if (ids.some((id) => !found.has(String(id)))) throw fastify.httpErrors.badRequest('没有这个地图');
    }
    if (old && (old.game_mode !== p.game_mode || old.vehicle_pool !== p.vehicle_pool) && (await repo.matchCount(old.tournament_id)) > 0) {
      throw fastify.httpErrors.conflict('这个赛期已经有对局了，不能再改模式和比赛类型（会改变已打对局计入的天梯分榜）；可以结束它再新建一个赛期');
    }
    return p;
  }

  fastify.post('/ladder/seasons', async (req) => {
    requireAdmin(fastify, req);
    const period = await repo.insertPeriod(await periodOf(req));
    await repo.ensureEvent(period);
    return { data: await repo.period(period.id) };
  });

  fastify.put('/ladder/seasons/:id', async (req) => {
    requireAdmin(fastify, req);
    const old = await repo.period(req.params.id);
    if (!old) throw fastify.httpErrors.notFound('没有这个赛期');
    const period = await repo.updatePeriod(old.id, await periodOf(req, old));
    await repo.ensureEvent(period);
    return { data: await repo.period(period.id) };
  });

  fastify.delete('/ladder/seasons/:id', async (req) => {
    requireAdmin(fastify, req);
    const gone = await repo.deletePeriod(req.params.id);
    if (!gone) throw fastify.httpErrors.notFound('没有这个赛期');
    return { data: { deleted: gone.id } };
  });

  // -------------------------------------------------------------- bot

  async function boundPlayer(value) {
    const openid = String(value || '').trim();
    if (!OPENID.test(openid)) throw fastify.httpErrors.badRequest('openid is missing or malformed');
    const playerId = await bots.playerOf(openid);
    if (playerId) return playerId;
    const err = fastify.httpErrors.forbidden(REGISTER_MESSAGES.notBound);
    err.code = 'NOT_BOUND';
    throw err;
  }

  // The players' bound Discord user ids, to @ them from the card.
  async function withDiscord(view) {
    const ids = await discordIdsOf(fastify.db, [view.challenger_id, view.opponent_id].filter(Boolean));
    return { ...view, discord: { challenger: ids.get(view.challenger_id) || [], opponent: (view.opponent_id && ids.get(view.opponent_id)) || [] } };
  }

  fastify.get('/bot/ladder/season', async (req) => {
    requireBot(fastify, req);
    return { data: await seasonView(fastify.db, { repo }) };
  });

  fastify.post('/bot/ladder/challenges', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(req.body?.openid);
    try {
      const from = String(req.body?.openid).startsWith('discord-') ? 'discord' : 'qq';
      return { data: await withDiscord(await postChallenge(fastify, { playerId, kind: String(req.body?.kind || 'ranked'), from, vehicleName: String(req.body?.vehicle ?? '').slice(0, 80) }, { repo, lang: langOf(req) })) };
    } catch (err) {
      throw httpOf(err);
    }
  });

  fastify.get('/bot/ladder/challenges/:id', async (req) => {
    requireBot(fastify, req);
    const c = await repo.challenge(req.params.id);
    if (!c) throw fastify.httpErrors.notFound('This challenge no longer exists.');
    return { data: await withDiscord(await challengeView(fastify.db, c, { repo })) };
  });

  // A refused accept still answers the card's current state (meta.view) so the bot can redraw it.
  fastify.post('/bot/ladder/challenges/:id/accept', async (req, reply) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(req.body?.openid);
    try {
      return { data: await withDiscord(await acceptChallenge(fastify, { playerId, challengeId: req.params.id }, { repo, online, lang: langOf(req) })) };
    } catch (err) {
      if (err?.view) return reply.code(409).send({ statusCode: 409, code: err.code, message: err.message, view: await withDiscord(err.view) });
      throw httpOf(err);
    }
  });

  fastify.post('/bot/ladder/challenges/:id/cancel', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(req.body?.openid);
    try {
      return { data: await withDiscord(await cancelChallenge(fastify, { playerId, challengeId: req.params.id }, { repo, lang: langOf(req) })) };
    } catch (err) {
      throw httpOf(err);
    }
  });

  fastify.post('/bot/ladder/cancel', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(req.body?.openid);
    try {
      return { data: await withDiscord(await cancelChallenge(fastify, { playerId }, { repo, lang: langOf(req) })) };
    } catch (err) {
      throw httpOf(err);
    }
  });

  // A player's own ladder match: the lobby invite again, or calling it off before any battle.
  fastify.post('/bot/ladder/invite', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(req.body?.openid);
    try {
      return { data: await reinviteMine(fastify, { playerId }, { repo, lang: langOf(req) }) };
    } catch (err) {
      throw httpOf(err);
    }
  });

  fastify.post('/bot/ladder/match/cancel', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(req.body?.openid);
    try {
      return { data: await cancelMyMatch(fastify, { playerId }, { repo, lang: langOf(req) }) };
    } catch (err) {
      throw httpOf(err);
    }
  });
}
