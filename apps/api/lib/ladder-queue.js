// The Discord ranked ladder's flow (routes/ladder-season.js bot routes):
//
//   /queue    a ranked challenge (BO5, the day's vehicle): open for
//             CHALLENGE_TTL_MINUTES; the first other player to press Accept
//             plays. That makes a match in the period's event (shared MMR
//             with tournaments) and opens the in-game lobby on the period's
//             map with the vehicle given to both; the `lobby` notice opens
//             the match's Discord thread. The score is reported as for any
//             match (/report, the lobby bot's auto score, confirm).
//   /practice the same post, unrated: only a lobby on the practice map
//             (unlimited respawns, as every lobby of ours), no match.
//
// Only players with a game UID on the site (a bound account, or the
// Statshark ID: lobby-rules.js uidOf) may post or accept: the lobby invites
// them by UID. The QQ official bot runs the same flow with text commands
// (排位 / 练习 / 接受 12 / 取消排位): one pool of challenges for both, each
// new one announced on the other platform (a `ladder_challenge` notice).
// Messages are English (shown on Discord as they are), Chinese with
// `lang: 'zh'` (the QQ bot).

import { CHALLENGE_TTL_MINUTES, LADDER_BEST_OF, beijingDate, currentPeriod, ladderMission, nextRotation, rotationFrom, vehicleOfDay } from '@potato-cup/shared/ladder-season.js';
import { LadderSeasonRepo, ladderEventName } from '../repositories/ladder-season-repo.js';
import { LadderRepo } from '../repositories/ladder-repo.js';
import { WtApiRepo } from '../repositories/wtapi-repo.js';
import { getPlayerDisplayName } from '../repositories/player-repo.js';
import { isOpen, uidOf } from './wtapi/lobby-rules.js';
import { openLobby } from './wtapi/open-lobby.js';
import { findAircraft, isJetUnit } from './wt-unit-index.js';
import { claimNotice } from './push-sender.js';
import { NOTICE_PLATFORMS, noticeText, queueBotNotice } from './bot-notices.js';

export const NO_UID = 'Link your War Thunder account on the site first (profile → Linked accounts → War Thunder, or fill in your Statshark ID). Lobbies invite players by their game UID.';
export const NO_PERIOD = 'No ranked ladder period is running right now.';
export const NO_UID_ZH = '请先在网站绑定游戏账号（个人主页 → 关联账号 → War Thunder，或填写 Statshark ID）。房间是按游戏 UID 邀请的。';

const fail = (status, message, code = null) => Object.assign(new Error(message), { statusCode: status, code });
/** The English or (lang 'zh') Chinese wording. */
const say = (lang, en, zh) => (lang === 'zh' ? zh : en);
const reportHint = (lang) => say(lang, '`/report 3:1` (yours first)', '「报分 3:1」（自己的比分在前）');

/** The period running today (Beijing), or null. */
export async function runningPeriod(repo, now = new Date()) {
  return currentPeriod(await repo.periods(), beijingDate(now));
}

async function nameOf(db, playerId) {
  const row = (await db.query('SELECT id, battle_tags FROM axsuck.players WHERE id = $1', [playerId])).rows[0];
  return getPlayerDisplayName(row) || playerId;
}

/** The player's standing in the period's MMR division: { mmr, games, tier } or null (no games there yet). */
export async function standingOf(db, period, playerId) {
  try {
    const { players } = await LadderRepo(db).getRatings({ includeInactive: true, mode: period.game_mode, pool: period.vehicle_pool });
    const p = (players || []).find((x) => x.id === playerId);
    return p ? { mmr: Math.round(p.mmr ?? p.rating ?? 0), games: p.games ?? null, tier: p.tier?.name || null, tier_key: p.tier?.key || null } : null;
  } catch {
    return null;
  }
}

/** What a challenge card shows: the challenge, the period, names, the challenger's standing. */
export async function challengeView(db, challenge, { period = null, repo = LadderSeasonRepo(db), now = new Date() } = {}) {
  const p = period || (await repo.period(challenge.period_id));
  const [challenger, opponent, standing] = await Promise.all([
    nameOf(db, challenge.challenger_id),
    challenge.opponent_id ? nameOf(db, challenge.opponent_id) : null,
    challenge.kind === 'ranked' && p ? standingOf(db, p, challenge.challenger_id) : null,
  ]);
  const status = challenge.status === 'open' && new Date(challenge.expires_at) <= now ? 'expired' : challenge.status;
  return {
    id: challenge.id,
    kind: challenge.kind,
    status,
    challenger_id: challenge.challenger_id,
    challenger,
    opponent_id: challenge.opponent_id,
    opponent,
    standing,
    vehicle: challenge.vehicle || (p ? vehicleOfDay(p, beijingDate(now)) : null),
    best_of: challenge.kind === 'ranked' ? LADDER_BEST_OF : null,
    period: p ? { id: p.id, name: p.name, game_mode: p.game_mode, vehicle_pool: p.vehicle_pool, tournament_id: p.tournament_id } : null,
    match_id: challenge.match_id,
    lobby_id: challenge.lobby_id,
    lobby_error: challenge.lobby_error,
    expires_at: challenge.expires_at,
  };
}

async function requireUid(wt, playerId, lang, mine = true) {
  const account = await wt.account(playerId);
  if (!uidOf(account)) {
    throw fail(403, mine ? say(lang, NO_UID, NO_UID_ZH) : say(lang, 'The challenger has no game UID on the site yet.', '发起人还没有在网站绑定游戏 UID。'), 'NO_UID');
  }
  return account;
}

/**
 * The plane a /practice post asks for by name (findAircraft), marked
 * `chosen` so the lobby keeps it whatever the day's vehicle. A name it doesn't
 * know, or a premium vehicle (the lobby can't hand those out), is a 400.
 */
export function chosenVehicle(name, lang = 'en', find = findAircraft) {
  const { vehicle, suggestions } = find(name);
  if (!vehicle) {
    const hint = suggestions.length ? say(lang, ` Did you mean: ${suggestions.join(', ')}?`, `你是不是想找：${suggestions.join('、')}？`) : '';
    throw fail(400, say(lang, `No plane called "${name}".${hint}`, `找不到叫「${name}」的飞机。${hint}`), 'NO_VEHICLE');
  }
  if (vehicle.premium) {
    throw fail(400, say(lang, `${vehicle.name} is a premium vehicle: the lobby can't hand it out. Pick a researchable one.`, `${vehicle.name} 是高级载具，机器人发不了，请换一架可研发的。`), 'PREMIUM');
  }
  return { ...vehicle, chosen: true };
}

/**
 * A /queue (kind 'ranked') or /practice (kind 'practice') post for
 * `playerId`. `vehicleName`: practice only, the plane to practise in (else
 * the day's vehicle).
 */
export async function postChallenge(fastify, { playerId, kind, from = 'discord', vehicleName = '' }, { repo = LadderSeasonRepo(fastify.db), wt = WtApiRepo(fastify.db), now = new Date(), lang = 'en' } = {}) {
  if (kind !== 'ranked' && kind !== 'practice') throw fail(400, say(lang, 'Unknown challenge kind.', '未知的挑战类型。'));
  const wanted = String(vehicleName ?? '').trim();
  if (wanted && kind === 'ranked') throw fail(400, say(lang, 'Ranked matches are played in the vehicle of the day: a vehicle can only be chosen for /practice.', '排位赛用今日载具，只有练习可以指定飞机。'), 'RANKED_VEHICLE');
  const chosen = wanted ? chosenVehicle(wanted, lang) : null;
  await requireUid(wt, playerId, lang);
  await repo.expireChallenges();
  const period = await runningPeriod(repo, now);
  if (!period) throw fail(409, say(lang, NO_PERIOD, '现在没有进行中的天梯赛期。'), 'NO_PERIOD');
  const vehicle = chosen || vehicleOfDay(period, beijingDate(now));
  if (kind === 'practice' && !ladderMission(period, 'practice')) {
    throw fail(409, say(lang, 'No practice map is set for this ladder period yet. Ask an admin.', '这期天梯还没有设置练习图，请联系管理员。'));
  }
  const mine = await repo.openChallengeOf(playerId);
  if (mine) {
    throw fail(409, say(lang, 'You already have an open challenge. Cancel it first (the Cancel button on its card).', `你已经有一个等待应战的挑战（#${mine.id}），发送「取消排位」可以撤回。`), 'ALREADY_OPEN');
  }
  if (kind === 'ranked') {
    const open = await repo.openLadderMatch(playerId);
    if (open) throw fail(409, say(lang, `Finish your ladder match #${open.id} first: report its score with ${reportHint(lang)}.`, `请先打完你的天梯比赛 #${open.id}：发送${reportHint(lang)}报分。`), 'IN_MATCH');
  }
  const challenge = await repo.insertChallenge({ periodId: period.id, kind, challengerId: playerId, vehicle, minutes: CHALLENGE_TTL_MINUTES });
  const view = await challengeView(fastify.db, challenge, { period, repo, now });
  await announceChallenge(fastify.db, view, from, fastify.log);
  return view;
}

/**
 * Tells the other platform about a new challenge (a `ladder_challenge`
 * notice): the QQ group gets a line to accept it with, Discord a card with
 * the Accept button. The platform it was posted on already shows it.
 */
export async function announceChallenge(db, view, from, log = console) {
  const id = await queueBotNotice(db, {
    kind: 'ladder_challenge',
    tournamentId: view.period?.tournament_id || null,
    text: noticeText.ladderChallenge(view),
    data: { ...view, from },
  }, log);
  if (!id) return null;
  const column = NOTICE_PLATFORMS[from === 'qq' ? 'qq' : 'discord'];
  await db.query(`UPDATE axsuck.bot_notices SET ${column} = NOW() WHERE id = $1`, [id]).catch((err) => log.warn?.({ err }, 'marking a challenge notice failed'));
  return id;
}

/** Cancels the player's own open challenge (without an id: their open one). */
export async function cancelChallenge(fastify, { playerId, challengeId = null }, { repo = LadderSeasonRepo(fastify.db), now = new Date(), lang = 'en' } = {}) {
  const c = challengeId == null ? await repo.openChallengeOf(playerId) : await repo.challenge(challengeId);
  if (!c) throw fail(404, challengeId == null ? say(lang, 'You have no open challenge.', '你没有等待应战的挑战。') : say(lang, 'This challenge no longer exists.', '这个挑战不存在了。'));
  if (c.challenger_id !== playerId) throw fail(403, say(lang, 'Only the player who posted this challenge can cancel it.', '只有发起人可以撤回这个挑战。'), 'NOT_YOURS');
  const done = await repo.cancelChallenge(c.id, playerId);
  return challengeView(fastify.db, done || c, { repo, now });
}

/**
 * Both players must be in the game to start a match (`online(uids)`: WTApi's
 * { uid: true | false | null }): a player who isn't never joins the lobby,
 * and the match sticks. Only a clear "offline" refuses: an unknown status, or
 * WTApi failing to answer, lets the match go ahead.
 */
async function requireOnline(online, { challenger, opponent }, lang, log) {
  if (!online || !challenger || !opponent) return;
  let status;
  try {
    status = (await online([challenger, opponent])) || {};
  } catch (err) {
    log?.warn?.({ err }, 'checking ladder players online failed: not checked');
    return;
  }
  if (status[opponent] === false) {
    throw fail(409, say(lang, 'You are not in War Thunder right now: start the game first, then accept (the lobby invite goes to the game).', '你现在不在游戏里：先上线再接受（房间邀请是发到游戏里的）。'), 'OFFLINE');
  }
  if (status[challenger] === false) {
    throw fail(409, say(lang, 'The challenger is not in War Thunder right now, so the lobby could not start. Try again when they are online.', '发起人现在不在游戏里，开了房间也进不来。等对方上线再接受。'), 'OFFLINE');
  }
}

/**
 * The first player to accept takes the challenge. Ranked: a match in the
 * period's event plus its lobby. Practice: a lobby only. A lobby that fails
 * (WTApi off or refusing) leaves the match standing: the players open a room
 * by hand; the card says why.
 */
export async function acceptChallenge(fastify, { playerId, challengeId }, { repo = LadderSeasonRepo(fastify.db), wt = WtApiRepo(fastify.db), bot = fastify.lobbyBot, online = null, now = new Date(), lang = 'en' } = {}) {
  const c = await repo.challenge(challengeId);
  if (!c) throw fail(404, say(lang, 'This challenge no longer exists.', `挑战 #${challengeId} 不存在。`));
  if (c.challenger_id === playerId) throw fail(409, say(lang, 'This is your own challenge: wait for someone to accept it.', '这是你自己发起的挑战，请等别人应战。'), 'OWN');
  const closed = (v, faster = false) => (v.status === 'accepted'
    ? say(lang, faster ? `${v.opponent || 'Someone'} was faster: this challenge is taken.` : `${v.opponent || 'Someone'} already accepted this challenge.`, `${v.opponent || '别人'}已经接受了挑战 #${v.id}。`)
    : say(lang, 'This challenge is closed.', `挑战 #${v.id} 已经关闭（撤回或超时）。`));
  if (c.status !== 'open' || new Date(c.expires_at) <= now) {
    const v = await challengeView(fastify.db, c, { repo, now });
    throw Object.assign(fail(409, closed(v), 'CLOSED'), { view: v });
  }
  const opponentAccount = await requireUid(wt, playerId, lang);
  const challengerAccount = await requireUid(wt, c.challenger_id, lang, false);
  if (uidOf(opponentAccount) === uidOf(challengerAccount)) throw fail(409, say(lang, 'You both have the same game account.', '你们绑定的是同一个游戏账号。'));
  await requireOnline(online, { challenger: uidOf(challengerAccount), opponent: uidOf(opponentAccount) }, lang, fastify.log);
  const period = await repo.period(c.period_id);
  if (!period) throw fail(409, say(lang, NO_PERIOD, '现在没有进行中的天梯赛期。'), 'NO_PERIOD');
  if (c.kind === 'ranked') {
    for (const id of [playerId, c.challenger_id]) {
      const open = await repo.openLadderMatch(id);
      if (open) {
        throw fail(409, id === playerId
          ? say(lang, `Finish your ladder match #${open.id} first: report its score with ${reportHint(lang)}.`, `请先打完你的天梯比赛 #${open.id}：发送${reportHint(lang)}报分。`)
          : say(lang, 'The challenger is still in another ladder match.', '发起人还有一场天梯比赛没打完。'), 'IN_MATCH');
      }
    }
  }
  const taken = await repo.takeChallenge(c.id, playerId);
  if (!taken) {
    const fresh = await repo.challenge(c.id);
    const v = await challengeView(fastify.db, fresh || c, { repo, now });
    throw Object.assign(fail(409, closed(v, true), 'CLOSED'), { view: v });
  }
  // The vehicle of the day it is played (a challenge posted before midnight
  // gets the new day's), or the plane the practice post chose.
  const vehicle = (c.vehicle?.chosen ? c.vehicle : null) || vehicleOfDay(period, beijingDate(now)) || c.vehicle || null;

  let match = null;
  let eventId;
  try {
    eventId = await repo.ensureEvent(period);
    if (c.kind === 'ranked') {
      match = await repo.createMatch(eventId, c.challenger_id, playerId, vehicle);
      // The lobby notice opens the thread: no separate "ready" notice for this pairing, now or after a later result.
      await claimNotice(fastify.db, match.id, `ready:${match.player1_id}:${match.player2_id}`);
    }
  } catch (err) {
    await repo.reopenChallenge(c.id).catch(() => {});
    throw err;
  }

  const event = { id: eventId, name: ladderEventName(period), game_mode: period.game_mode };
  // The period's jet map for a jet, its prop map for the rest (ladderMission's fallbacks when one isn't set).
  const missionId = ladderMission(period, c.kind, isJetUnit(vehicle?.unit));
  let lobby = null;
  let lobbyError = null;
  if (!bot?.enabled) lobbyError = 'The lobby bot is off on the site: open a custom battle room yourselves.';
  else if (!missionId) lobbyError = 'No ladder map is set: open a custom battle room yourselves.';
  else {
    try {
      const p1 = { ...challengerAccount, id: c.challenger_id };
      const p2 = { ...opponentAccount, id: playerId };
      lobby = await openLobby(fastify, {
        bot, event: c.kind === 'practice' ? { ...event, name: `Practice · ${period.name}` } : event, match, p1, p2, missionId, vehicle,
        noticeData: { ladder: true, best_of: c.kind === 'ranked' ? LADDER_BEST_OF : null },
      });
      if (lobby.status === 'failed') lobbyError = `The lobby could not be opened (${lobby.error}): open a room yourselves.`;
    } catch (err) {
      fastify.log?.warn?.({ err, challenge: c.id }, 'ladder lobby failed');
      lobbyError = 'The lobby could not be opened: open a custom battle room yourselves.';
    }
  }
  // No lobby for a ranked match: the "ready" notice opens its thread instead.
  if (match && (!lobby || lobby.status === 'failed')) {
    const [a, b] = await Promise.all([nameOf(fastify.db, match.player1_id), nameOf(fastify.db, match.player2_id)]);
    await queueBotNotice(fastify.db, {
      kind: 'ready',
      tournamentId: eventId,
      text: noticeText.ladderReady(event.name, a, b),
      mention: [match.player1_id, match.player2_id],
      matchId: match.id,
      data: { event: event.name, a, b, ladder: true },
    }, fastify.log);
  }
  const saved = await repo.setOutcome(c.id, { matchId: match?.id ?? null, lobbyId: lobby?.id ?? null, lobbyError, vehicle });
  return challengeView(fastify.db, saved || taken, { period, repo, now });
}

/** The ladder page's view: the running period, today's and the coming days' vehicles, open challenges, recent matches. */
export async function seasonView(db, { repo = LadderSeasonRepo(db), now = new Date(), admin = false } = {}) {
  const periods = await repo.periods();
  const today = beijingDate(now);
  const period = currentPeriod(periods, today);
  const upcoming = periods.filter((p) => p.starts_on > today).sort((a, b) => a.starts_on.localeCompare(b.starts_on))[0] || null;
  const out = {
    today,
    next_rotation: nextRotation(now).toISOString(),
    period: period || null,
    upcoming,
    vehicle: period ? vehicleOfDay(period, today) : null,
    rotation: period ? rotationFrom(period, today, 7) : [],
    challenges: [],
    matches: [],
    ...(admin ? { periods } : {}),
  };
  if (period) {
    await repo.expireChallenges();
    const [challenges, matches] = await Promise.all([repo.openChallenges(period.id), repo.recentMatches(period.tournament_id, 20)]);
    out.challenges = challenges.map((c) => ({ id: c.id, kind: c.kind, challenger_id: c.challenger_id, expires_at: c.expires_at }));
    out.matches = matches;
  }
  return out;
}

const decided = (m) => (m.status === 'completed' || m.status === 'walkover') && m.winner_id;

/**
 * A period's table from its matches: per player the decided matches, wins,
 * losses and games (rounds) won / lost; most wins first, then win rate,
 * then game difference.
 */
export function periodStandings(matches) {
  const rows = new Map();
  const row = (id) => {
    if (!rows.has(id)) rows.set(id, { player_id: id, played: 0, wins: 0, losses: 0, games_won: 0, games_lost: 0 });
    return rows.get(id);
  };
  for (const m of matches) {
    if (!decided(m)) continue;
    const sides = [[m.player1_id, Number(m.score1) || 0, Number(m.score2) || 0], [m.player2_id, Number(m.score2) || 0, Number(m.score1) || 0]];
    for (const [id, own, other] of sides) {
      if (!id) continue;
      const r = row(id);
      r.played += 1;
      if (m.winner_id === id) r.wins += 1;
      else r.losses += 1;
      r.games_won += own;
      r.games_lost += other;
    }
  }
  const rate = (r) => (r.played ? r.wins / r.played : 0);
  return [...rows.values()].sort((a, b) => b.wins - a.wins || rate(b) - rate(a) || (b.games_won - b.games_lost) - (a.games_won - a.games_lost) || a.player_id.localeCompare(b.player_id));
}

/** A period's public record for the 天梯赛 tab: the period, its matches (newest first) and its table. null when there is no such period. */
export async function periodRecord(db, periodId, { repo = LadderSeasonRepo(db) } = {}) {
  const period = await repo.period(periodId);
  if (!period) return null;
  const matches = await repo.periodMatches(period.tournament_id);
  const { vehicles, mission_id, practice_mission_id, jet_mission_id, practice_jet_mission_id, announced_on, ...shown } = period;
  return { period: shown, matches, standings: periodStandings(matches) };
}

/** Every period, newest first, for the 天梯赛 tab's picker (no vehicles or maps). */
export async function periodList(db, { repo = LadderSeasonRepo(db) } = {}) {
  return (await repo.periods()).map((p) => ({
    id: p.id, name: p.name, game_mode: p.game_mode, vehicle_pool: p.vehicle_pool, starts_on: p.starts_on, ends_on: p.ends_on,
  }));
}

/**
 * Admins: calls off a ladder match that has no result yet (stuck, never
 * played): closes its in-game lobby when one is open, then deletes the match.
 * Nothing is scored, so nobody's MMR changes, and both players can post
 * challenges again.
 */
export async function cancelLadderMatch(fastify, matchId, { repo = LadderSeasonRepo(fastify.db), wt = WtApiRepo(fastify.db), bot = fastify.lobbyBot } = {}) {
  const match = await repo.ladderMatch(matchId);
  if (!match) throw fail(404, '没有这场天梯比赛');
  if (match.status !== 'pending') throw fail(409, '这场比赛已经出结果了，不能取消');
  const lobby = await wt.lobbyOfMatch(match.id);
  let lobbyClosed = false;
  if (lobby && isOpen(lobby) && bot?.enabled) {
    try {
      await bot.close(lobby);
      lobbyClosed = true;
    } catch (err) {
      fastify.log?.warn?.({ err, lobby: lobby.lobby_id }, 'closing the lobby of a called-off ladder match failed');
    }
  }
  const gone = await repo.deletePendingMatch(match.id);
  if (!gone) throw fail(409, '这场比赛已经出结果了，不能取消');
  fastify.tournamentEvents?.emit?.(`update:${match.tournament_id}`, { type: 'matches_cleared' });
  return { id: match.id, player1_id: match.player1_id, player2_id: match.player2_id, lobby_closed: lobbyClosed };
}

/** A battle was played, or a score reported, in the match: the players can't call it off themselves any more. */
export function battlesPlayed(match, lobby) {
  return Boolean(match?.pending_report)
    || Number(match?.score1) > 0 || Number(match?.score2) > 0
    || (Array.isArray(lobby?.results) && lobby.results.length > 0);
}

const NO_MATCH = (lang) => say(lang, 'You have no ladder match in progress.', '你现在没有进行中的天梯比赛。');

/**
 * A player's own match: invites both players to its lobby again (someone
 * missed the invite, or left the room).
 */
export async function reinviteMine(fastify, { playerId }, { repo = LadderSeasonRepo(fastify.db), wt = WtApiRepo(fastify.db), bot = fastify.lobbyBot, lang = 'en' } = {}) {
  const match = await repo.openLadderMatch(playerId);
  if (!match) throw fail(404, NO_MATCH(lang), 'NO_MATCH');
  const lobby = await wt.lobbyOfMatch(match.id);
  if (!lobby || !isOpen(lobby)) {
    throw fail(409, say(lang, `Match #${match.id} has no open lobby. If nobody can play it, cancel it with /cancelmatch.`, `比赛 #${match.id} 没有开着的房间。打不了的话发送「取消比赛」。`), 'NO_LOBBY');
  }
  if (!bot?.enabled) throw fail(409, say(lang, 'The lobby bot is off on the site right now.', '网站的开房机器人现在没开。'), 'BOT_OFF');
  const row = await bot.invite(lobby);
  const invites = Array.isArray(row?.invites) ? row.invites : [];
  return { match_id: match.id, lobby_id: lobby.lobby_id, invited: invites.filter((i) => i.ok).length, failed: invites.filter((i) => !i.ok).length };
}

/**
 * A player calls off their own match while not a single battle has been
 * played (the other player never came): as cancelLadderMatch, nothing
 * scored.
 */
export async function cancelMyMatch(fastify, { playerId }, { repo = LadderSeasonRepo(fastify.db), wt = WtApiRepo(fastify.db), bot = fastify.lobbyBot, lang = 'en' } = {}) {
  const match = await repo.openLadderMatch(playerId);
  if (!match) throw fail(404, NO_MATCH(lang), 'NO_MATCH');
  if (battlesPlayed(match, await wt.lobbyOfMatch(match.id))) {
    throw fail(409, say(lang, `A battle of match #${match.id} was already played: finish it and report the score with ${reportHint(lang)}, or ask an admin.`, `比赛 #${match.id} 已经打过至少一局，不能自己取消：请打完并发送${reportHint(lang)}，或联系管理员。`), 'PLAYED');
  }
  const done = await cancelLadderMatch(fastify, match.id, { repo, wt, bot });
  await queueCancelNotice(fastify, match, 'player', playerId);
  return done;
}

/**
 * The game closed the lobby of a ladder match (someone never joined or got
 * ready in time) before any battle: the match is called off, unscored, and
 * the channel told why. Called by the lobby bot (app.js onAbandoned).
 */
export async function cancelAbandoned(fastify, lobby, { repo = LadderSeasonRepo(fastify.db), wt = WtApiRepo(fastify.db) } = {}) {
  if (!lobby?.match_id) return null;
  const match = await repo.ladderMatch(lobby.match_id);
  if (!match || match.status !== 'pending' || battlesPlayed(match, lobby)) return null;
  // A newer lobby for the match (reopened from the console) keeps it.
  const latest = await wt.lobbyOfMatch(match.id);
  if (latest && latest.id !== lobby.id && isOpen(latest)) return null;
  const gone = await repo.deletePendingMatch(match.id);
  if (!gone) return null;
  fastify.tournamentEvents?.emit?.(`update:${match.tournament_id}`, { type: 'matches_cleared' });
  fastify.log?.info?.({ match: match.id, lobby: lobby.lobby_id }, 'ladder lobby closed before any battle: match called off');
  await queueCancelNotice(fastify, match, 'abandoned');
  return { id: match.id, player1_id: match.player1_id, player2_id: match.player2_id };
}

/** Tells both platforms a ladder match was called off (a `ladder_cancel` notice). */
async function queueCancelNotice(fastify, match, reason, byId = null) {
  const [a, b] = await Promise.all([nameOf(fastify.db, match.player1_id), nameOf(fastify.db, match.player2_id)]);
  const by = byId ? (byId === match.player1_id ? a : b) : null;
  const data = { match_id: match.id, a, b, reason, by };
  return queueBotNotice(fastify.db, {
    kind: 'ladder_cancel',
    tournamentId: match.tournament_id,
    text: noticeText.ladderCancel(data),
    mention: [match.player1_id, match.player2_id],
    data,
  }, fastify.log).catch((err) => fastify.log?.warn?.({ err }, 'queueing a ladder cancel notice failed'));
}
