// WTApi (wtapi.dev): War Thunder accounts of players and in-game lobbies for
// matches (lib/wtapi/, migration 067).
//
//   GET    /wtapi/status                              { enabled, lobbies: { enabled, connected, error } }
//   GET    /wtapi/search?nick=                        admins: accounts whose nick starts with it
//   POST   /players/:id/wt-account/code {nick}        self / admin: the WTApi bot sends a code in the game chat
//   POST   /players/:id/wt-account/verify {code}      self / admin: the code binds the account
//   PUT    /players/:id/wt-account {nick | uid}       admins: bind without a code
//   DELETE /players/:id/wt-account                    self / admin: unbind
//   GET    /tournaments/:id/lobbies                   the event's lobbies (newest first), meta: bot status, players without an account
//   POST   /tournaments/:id/matches/:matchId/lobby    admins: open one {mission_id | mission_url | mission_name, spectate, vehicle: false to skip the drawn vehicle}
//   GET    /tournaments/:id/online?players=a,b        admins: whether players are in the game now { playerId: true | false | null } (null: no UID / unknown)
//   PUT    /tournaments/:id/lobby-preset              admins: the console's lobby defaults {mission_id, mission_custom, spectate, give_vehicle,
//                                                      spectators: [{uid, name} | {nick}]}; the spectators are invited to every lobby opened
//   POST   /tournaments/:id/lobbies/:lobbyId/:action  admins: invite | start | close | refresh | chat {text} | vehicle (the Ban / Pick result now)
//                                                      | spectator {nick | uid | me: true} (invite someone to watch)
//                                                      | settings (the lobby's settings as WTApi holds them: meta.settings)
//
// The code is kept hashed for CODE_TTL_MS, MAX_ATTEMPTS tries; a new code
// for the same player at most every CODE_COOLDOWN_MS.

import { createHash, timingSafeEqual } from 'node:crypto';
import { getRequesterId, requireAdmin, requireSelfOrAdmin } from '../lib/admin.js';
import { cleanNick, createWtApi, exactAccount, ONLINE_BATCH, WtApiError } from '../lib/wtapi/http.js';
import { createLobbyBot } from '../lib/wtapi/lobby-bot.js';
import { cleanPreset, createRequest, isOpen, PRESET_SPECTATORS_MAX, lobbyName, lobbyProblem, missionOf, rosterOf, uidOf } from '../lib/wtapi/lobby-rules.js';
import { noticeText, queueBotNotice } from '../lib/bot-notices.js';
import { drawnVehicle, slotbarFor } from '../lib/wtapi/match-vehicle.js';
import { WtApiRepo } from '../repositories/wtapi-repo.js';
import { MatchRepo } from '../repositories/match-repo.js';
import { MissionRepo } from '../repositories/mission-repo.js';

export const CODE_TTL_MS = 10 * 60 * 1000;
/** How long a player's online status is reused, and how many players one request may ask about. */
export const ONLINE_TTL_MS = 30 * 1000;
export const ONLINE_MAX_PLAYERS = 64;
export const CODE_COOLDOWN_MS = 60 * 1000;
export const MAX_ATTEMPTS = 5;
const CHAT_MAX_BYTES = 380;

export const hashCode = (playerId, code) => createHash('sha256').update(`${playerId}:${String(code).trim()}`).digest('hex');

function sameHash(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export default async function wtapiRoutes(fastify, opts = {}) {
  const repo = opts.repo || WtApiRepo(fastify.db);
  const matches = MatchRepo(fastify.db);
  const missions = MissionRepo(fastify.db);
  const api = opts.wtapi || createWtApi();
  const bot = opts.lobbyBot || fastify.lobbyBot || createLobbyBot({ db: fastify.db, log: fastify.log, socket: null, config: { enabled: false } });

  const emit = (tournamentId, matchId) => fastify.tournamentEvents?.emit(`update:${tournamentId}`, { type: 'match_lobby', matchId });

  const httpError = (err) => {
    if (!(err instanceof WtApiError)) return err;
    const status = { NOT_CONFIGURED: 'serviceUnavailable', BAD_NICK: 'badRequest', NOT_DELIVERED: 'conflict', RATE_LIMITED: 'tooManyRequests' }[err.code] || 'badGateway';
    if (status === 'badGateway') fastify.log?.warn({ err }, 'WTApi request failed');
    return Object.assign(fastify.httpErrors[status](err.message), { code: err.code });
  };

  async function playerOf(req) {
    const account = await repo.account(req.params.id);
    if (!account) throw fastify.httpErrors.notFound('没有这个选手');
    return account;
  }

  async function freeUid(uid, playerId) {
    const holder = await repo.playerByUid(uid);
    if (holder && holder !== playerId) throw fastify.httpErrors.conflict(`这个游戏账号已经绑定到选手 ${holder}`);
  }

  /** The account for a typed nick: exact (or the only one matching without case). */
  async function accountOfNick(nick) {
    const clean = cleanNick(nick);
    if (clean.length < 2) throw fastify.httpErrors.badRequest('请输入完整的游戏昵称');
    let candidates;
    try {
      candidates = await api.search(clean);
    } catch (err) {
      throw httpError(err);
    }
    const account = exactAccount(candidates, clean);
    if (!account) throw fastify.httpErrors.notFound('找不到这个游戏昵称，请检查大小写和拼写');
    return account;
  }

  // ------------------------------------------------------------ status

  fastify.get('/wtapi/status', async () => ({ data: { enabled: api.enabled, lobbies: bot.status() } }));

  fastify.get('/wtapi/search', async (req) => {
    requireAdmin(fastify, req);
    try {
      const found = await api.search(req.query?.nick);
      return { data: Object.entries(found || {}).map(([uid, nick]) => ({ uid, nick })) };
    } catch (err) {
      throw httpError(err);
    }
  });

  // ---------------------------------------------------------- accounts

  fastify.post('/players/:id/wt-account/code', async (req) => {
    const player = await playerOf(req);
    await requireSelfOrAdmin(fastify, req, player.id);
    const last = await repo.code(player.id);
    if (last && Date.now() - new Date(last.created_at).getTime() < CODE_COOLDOWN_MS) {
      throw fastify.httpErrors.tooManyRequests('验证码刚发过，请 1 分钟后再试');
    }
    const account = await accountOfNick(req.body?.nick);
    await freeUid(account.uid, player.id);
    let sent;
    try {
      sent = await api.sendCode(account.uid);
    } catch (err) {
      throw httpError(err);
    }
    await repo.saveCode(player.id, { uid: account.uid, nick: sent.nick || account.nick, codeHash: hashCode(player.id, sent.code) });
    return { data: { uid: account.uid, nick: sent.nick || account.nick, expires_in: CODE_TTL_MS / 1000 } };
  });

  fastify.post('/players/:id/wt-account/verify', async (req) => {
    const player = await playerOf(req);
    await requireSelfOrAdmin(fastify, req, player.id);
    const pending = await repo.code(player.id);
    if (!pending || Date.now() - new Date(pending.created_at).getTime() > CODE_TTL_MS) {
      throw fastify.httpErrors.badRequest('验证码已过期，请重新发送');
    }
    if (pending.attempts >= MAX_ATTEMPTS) throw fastify.httpErrors.badRequest('验证码输错次数太多，请重新发送');
    const code = String(req.body?.code ?? '').trim();
    if (!code || !sameHash(hashCode(player.id, code), pending.code_hash)) {
      await repo.codeAttempt(player.id);
      throw fastify.httpErrors.badRequest('验证码不对');
    }
    await freeUid(pending.uid, player.id);
    return { data: await repo.bind(player.id, pending.uid, pending.nick) };
  });

  fastify.put('/players/:id/wt-account', async (req) => {
    requireAdmin(fastify, req);
    const player = await playerOf(req);
    const uid = String(req.body?.uid ?? '').trim();
    let account;
    if (uid) {
      if (!/^[0-9]{1,20}$/.test(uid)) throw fastify.httpErrors.badRequest('UID 应为数字');
      account = { uid, nick: cleanNick(req.body?.nick) || null };
    } else {
      account = await accountOfNick(req.body?.nick);
    }
    await freeUid(account.uid, player.id);
    return { data: await repo.bind(player.id, account.uid, account.nick) };
  });

  fastify.delete('/players/:id/wt-account', async (req) => {
    const player = await playerOf(req);
    await requireSelfOrAdmin(fastify, req, player.id);
    await repo.unbind(player.id);
    return { data: { removed: true } };
  });

  // ----------------------------------------------------------- lobbies

  fastify.get('/tournaments/:id/lobbies', async (req) => {
    const [lobbies, unbound, preset, setup, list] = await Promise.all([
      repo.lobbiesOf(req.params.id), repo.unboundPlayers(req.params.id), repo.preset(req.params.id),
      matches.banpickSetup(req.params.id), matches.getByTournament(req.params.id),
    ]);
    // Matches whose drawn vehicle is premium: the lobby can't hand it out (players use their own lineups).
    const premium = (list || []).filter((m) => m.status === 'pending' && drawnVehicle(m, setup)?.premium).map((m) => m.id);
    return { data: lobbies, meta: { bot: bot.status(), unbound, preset: cleanPreset(preset), premium } };
  });

  // Online status by UID, kept ONLINE_TTL_MS (the console asks every minute).
  const onlineCache = new Map(); // uid → { value, at }
  async function onlineOf(uids) {
    const now = Date.now();
    const out = {};
    const ask = [];
    for (const uid of new Set(uids)) {
      const hit = onlineCache.get(uid);
      if (hit && now - hit.at < ONLINE_TTL_MS) out[uid] = hit.value;
      else ask.push(uid);
    }
    for (let i = 0; i < ask.length; i += ONLINE_BATCH) {
      const part = ask.slice(i, i + ONLINE_BATCH);
      let got;
      try {
        got = await api.online(part);
      } catch {
        got = {}; // unknown this time
      }
      for (const uid of part) {
        out[uid] = got[uid] ?? null;
        if (got[uid] !== undefined && got[uid] !== null) onlineCache.set(uid, { value: got[uid], at: now });
      }
    }
    if (onlineCache.size > 2000) onlineCache.clear();
    return out;
  }

  fastify.get('/tournaments/:id/online', async (req) => {
    requireAdmin(fastify, req);
    const ids = [...new Set(String(req.query?.players || '').split(',').map((s) => s.trim()).filter(Boolean))];
    if (ids.length > ONLINE_MAX_PLAYERS) throw fastify.httpErrors.badRequest(`一次最多查询 ${ONLINE_MAX_PLAYERS} 名选手`);
    if (!api.enabled) return { data: Object.fromEntries(ids.map((id) => [id, null])) };
    const accounts = await Promise.all(ids.map((id) => repo.account(id)));
    const uids = accounts.map((a) => (uidOf(a) ? String(uidOf(a)) : null));
    const status = await onlineOf(uids.filter(Boolean));
    return { data: Object.fromEntries(ids.map((id, i) => [id, uids[i] ? status[uids[i]] ?? null : null])) };
  });

  fastify.put('/tournaments/:id/lobby-preset', async (req) => {
    requireAdmin(fastify, req);
    const old = await repo.preset(req.params.id);
    if (old === null) throw fastify.httpErrors.notFound('Tournament not found');
    const body = req.body || {};
    const list = Array.isArray(body.spectators) ? body.spectators : [];
    if (list.length > PRESET_SPECTATORS_MAX) throw fastify.httpErrors.badRequest(`预设观战者最多 ${PRESET_SPECTATORS_MAX} 人`);
    // Entries already saved keep their UID; a new one by nick is looked up once (WTApi search).
    const spectators = [];
    for (const s of list) {
      const uid = String(s?.uid ?? '').trim();
      if (uid) {
        if (!/^[0-9]{1,20}$/.test(uid)) throw fastify.httpErrors.badRequest('UID 应为数字');
        const known = (old.spectators || []).find((x) => String(x.uid) === uid);
        spectators.push({ uid, name: s.name || known?.name || null, player_id: known?.player_id || (await repo.playerByUid(uid)) });
      } else {
        const account = await accountOfNick(s?.nick);
        spectators.push({ uid: String(account.uid), name: account.nick || null, player_id: await repo.playerByUid(account.uid) });
      }
    }
    return { data: cleanPreset(await repo.setPreset(req.params.id, cleanPreset({ ...body, spectators }))) };
  });

  fastify.post('/tournaments/:id/matches/:matchId/lobby', async (req) => {
    requireAdmin(fastify, req);
    const match = await matches.getById(parseInt(req.params.matchId));
    if (!match || match.tournament_id !== req.params.id) throw fastify.httpErrors.notFound('Match not found in this tournament');
    const event = (await fastify.db.query('SELECT id, name, game_mode FROM axsuck.tournaments WHERE id = $1', [req.params.id])).rows[0];
    const [p1, p2] = await Promise.all([repo.account(match.player1_id), repo.account(match.player2_id)]);
    const open = isOpen(await repo.lobbyOfMatch(match.id));
    const problem = lobbyProblem({ match, p1, p2, open });
    if (problem) throw fastify.httpErrors.conflict(problem);

    const body = req.body || {};
    const missionId = body.mission_id ? String(body.mission_id) : null;
    if (missionId && !(await missions.byIds([missionId], { withHidden: true })).length) throw fastify.httpErrors.badRequest('没有这个地图');
    const host = process.env.SITE_HOST || req.headers['x-forwarded-host'] || req.headers.host || '';
    const mission = missionOf({ missionId, missionUrl: body.mission_url, missionName: body.mission_name, host });
    if (!mission) throw fastify.httpErrors.badRequest('请选择比赛地图，或填写任务链接 / 内置任务名');

    // An admin who bound a game account can be invited to watch.
    const spectators = [];
    const me = getRequesterId(req);
    if (body.spectate && me) {
      const mine = await repo.account(me);
      if (uidOf(mine)) spectators.push([uidOf(mine), mine.id, mine.wt_nick || null]);
    }
    // The event's preset spectators (commentators, referees) watch every lobby.
    for (const s of cleanPreset(await repo.preset(req.params.id)).spectators) {
      if (s.uid !== String(uidOf(p1)) && s.uid !== String(uidOf(p2)) && !spectators.some(([uid]) => String(uid) === s.uid)) spectators.push([s.uid, s.player_id, s.name]);
    }
    // The vehicle the match's Ban / Pick drew, for both players (unless vehicle: false).
    const vehicle = body.vehicle === false ? null : drawnVehicle(match, await matches.banpickSetup(match.tournament_id));
    const slotbar = vehicle ? slotbarFor(vehicle) : null;
    const request = createRequest({ event, p1, p2, mission, slotbar, spectators: spectators.map(([uid]) => uid) });
    const row = await bot.create({
      tournamentId: match.tournament_id, matchId: match.id, missionId, vehicle: slotbar ? vehicle : null, request,
      roster: rosterOf(p1, p2, spectators), createdBy: me || null,
    });
    if (row.status === 'failed') throw Object.assign(fastify.httpErrors.badGateway(`开房失败：${row.error}`), { code: 'LOBBY_FAILED' });
    // Tell both players in the QQ group / Discord channel (with an @).
    await queueBotNotice(fastify.db, {
      kind: 'lobby',
      tournamentId: match.tournament_id,
      matchId: match.id,
      text: noticeText.lobby(event?.name, match.player1_id, match.player2_id, lobbyName(event), slotbar ? vehicle.name : null),
      mention: [match.player1_id, match.player2_id],
      data: { event: event?.name || null, a: match.player1_id, b: match.player2_id, room: lobbyName(event), vehicle: slotbar ? vehicle.name : null },
    }, fastify.log);
    return { data: row };
  });

  /** Who to invite to watch: the admin's own account, a UID or a nick (WTApi search). */
  async function spectatorOf(req, row) {
    const body = req.body || {};
    let account;
    if (body.me) {
      const me = getRequesterId(req);
      const mine = me ? await repo.account(me) : null;
      if (!uidOf(mine)) throw fastify.httpErrors.badRequest('你还没有绑定游戏账号（个人资料 → 关联账号），或者填写昵称 / UID 邀请');
      account = { uid: uidOf(mine), nick: mine.wt_nick || null, playerId: mine.id };
    } else if (String(body.uid ?? '').trim()) {
      const uid = String(body.uid).trim();
      if (!/^[0-9]{1,20}$/.test(uid)) throw fastify.httpErrors.badRequest('UID 应为数字');
      account = { uid, nick: null };
    } else {
      account = await accountOfNick(body.nick);
    }
    const inRoster = row.roster?.[account.uid];
    if (inRoster && !inRoster.spectator) throw fastify.httpErrors.conflict('这是本场的选手，不能邀请为观战者');
    const playerId = account.playerId || (await repo.playerByUid(account.uid));
    return { uid: account.uid, playerId: playerId || null, name: account.nick || null };
  }

  fastify.post('/tournaments/:id/lobbies/:lobbyId/:action', async (req) => {
    requireAdmin(fastify, req);
    const row = await repo.lobby(parseInt(req.params.lobbyId));
    if (!row || row.tournament_id !== req.params.id) throw fastify.httpErrors.notFound('没有这个房间');
    const action = req.params.action;
    if (!['invite', 'start', 'close', 'refresh', 'chat', 'vehicle', 'spectator', 'settings'].includes(action)) throw fastify.httpErrors.notFound();
    if (action !== 'close' && !isOpen(row)) throw fastify.httpErrors.conflict('这个房间已经关闭了');
    try {
      if (action === 'vehicle') {
        // The match's Ban / Pick result now (confirmed or redrawn after the lobby opened).
        const match = await matches.getById(row.match_id);
        const vehicle = drawnVehicle(match, await matches.banpickSetup(row.tournament_id));
        const slotbar = vehicle && slotbarFor(vehicle);
        if (vehicle?.premium) throw fastify.httpErrors.conflict(`${vehicle.name} 是高级载具，机器人发不了，选手要用自己的`);
        if (!slotbar) throw fastify.httpErrors.conflict('这场比赛的 Ban / Pick 还没有确认载具，或载具池里找不到它的游戏 ID 和国家');
        if (row.status !== 'waiting') throw fastify.httpErrors.conflict('只能在等待进房时换载具，等这一局打完再换');
        return { data: await bot.setVehicle(row, vehicle, slotbar) };
      }
      if (action === 'settings') {
        const { row: next, settings } = await bot.settings(row);
        return { data: next, meta: { settings } };
      }
      if (action === 'spectator') return { data: await bot.inviteSpectator(row, await spectatorOf(req, row)) };
      if (action === 'chat') {
        const text = String(req.body?.text ?? '').replace(/\s+/g, ' ').trim();
        if (!text || Buffer.byteLength(text) > CHAT_MAX_BYTES) throw fastify.httpErrors.badRequest('消息不能为空，最多约 120 个汉字');
        return { data: await bot.chat(row, text) };
      }
      return { data: await bot[action](row) };
    } catch (err) {
      if (err.statusCode) throw err;
      if (err.code === 'NOT_CONFIGURED') throw fastify.httpErrors.serviceUnavailable(err.message);
      throw fastify.httpErrors.badGateway(err.remote ? `WTApi：${err.message}` : err.message);
    }
  });
}
