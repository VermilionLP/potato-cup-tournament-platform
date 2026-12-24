// Routes for the QQ bots (apps/bot), behind BOT_TOKEN (lib/bot-auth.js),
// and the site side of binding a QQ account to a player.
//
// The Discord bot reads the same notices with ?platform=discord (and marks
// them with platform: 'discord'); it passes "discord-<user id>" as the openid.
// Community bot: GET /bot/notices (messages, each with the ids of the
// notices it carries) -> post each in the group -> POST /bot/notices/sent
// {ids} (lib/bot-notices.js queues, orders and merges them).
// Official bot: a player gets a code on the site (POST
// /players/:id/qq-bind-code, 10 minutes) and sends "绑定 <code>" to the bot,
// which calls POST /bot/bind with the openid QQ gave it for that person;
// afterwards GET /bot/whois/:openid tells the bot who is asking and GET
// /bot/players/:id/schedule what that player has coming up.
// Registration: the bot acts only for the player bound to the openid it
// passes (POST /bot/register, /bot/unregister, /bot/checkin), with the same
// rules as the site (lib/registration.js); GET /bot/open-events lists the
// events taking sign-ups, in the order the bot numbers them.
// Results: POST /bot/report (the bound player's score, theirs first),
// /bot/confirm and /bot/dispute (the opponent's answer), with the site's
// rules (lib/player-reports.js, lib/match-reports.js).
// Ban / Pick (Discord buttons): GET /bot/banpick?openid=&match_id= shows
// the bound player's match, POST /bot/banpick {openid, match_id, action,
// group, rev} acts for them with the site's rules (lib/banpick-action.js).
// A binding code works for two openids (a group and a private chat: QQ
// gives a person a different openid in each) within its 10 minutes.

import { randomInt } from 'crypto';
import { requireBot } from '../lib/bot-auth.js';
import { BIND_MESSAGES, NOTICE_PLATFORMS, REGISTER_MESSAGES, RESULT_MESSAGES, pendingNotices } from '../lib/bot-notices.js';
import { checkinState } from '../lib/checkin.js';
import { registerPlayer, setCheckin, unregisterPlayer } from '../lib/registration.js';
import { confirmReport, disputeReport, rejectGroupEditDuringPlayoffs, requireOpenMatch, submitReport } from '../lib/player-reports.js';
import { canConfirm, canDispute, scoreProblem } from '../lib/match-reports.js';
import { MatchRepo } from '../repositories/match-repo.js';
import { requireSelfOrAdmin } from '../lib/admin.js';
import { attentionItems } from '../lib/attention.js';
import { BotRepo } from '../repositories/bot-repo.js';
import { banpickView, runBanpick } from '../lib/banpick-action.js';
import { matchCard } from '../lib/match-card.js';
import { discordIdsOf } from '../lib/bot-notices.js';
import { pickOpenMatch } from '../lib/bot-match-pick.js';
import { availableGroups, availableVehicles, banTurn, bannedBy, canConfirm as canConfirmDraw, rerollsLeft } from '@potato-cup/shared/banpick.js';

export const BIND_CODE_TTL_MINUTES = 10;
// One code binds a QQ group, a QQ private chat (different openids) and Discord.
export const BIND_CODE_USES = 3;

// What the bot's cards show as an event's tags (as the site's event list:
// tier and kind, mode, vehicle pool, format).
const eventTags = (t) => ({
  game_mode: t.game_mode || null,
  format: t.format || null,
  two_stage: Boolean(t.playoff_format),
  vehicle_pool: t.vehicle_pool || null,
  tier: t.tier || null,
  event_kind: t.event_kind || null,
});
const OPENID = /^[A-Za-z0-9_-]{8,128}$/;

function openidOf(fastify, value) {
  const openid = String(value || '').trim();
  if (!OPENID.test(openid)) throw fastify.httpErrors.badRequest('openid is missing or malformed');
  return openid;
}

export default async function botRoutes(fastify) {
  const repo = BotRepo(fastify.db);
  // The player bound to this openid, or 403 with code NOT_BOUND.
  async function boundPlayer(openid) {
    const playerId = await repo.playerOf(openid);
    if (playerId) return playerId;
    const err = fastify.httpErrors.forbidden(REGISTER_MESSAGES.notBound);
    err.code = 'NOT_BOUND';
    throw err;
  }
  const eventId = (value) => {
    const id = String(value || '').trim();
    if (!id) throw fastify.httpErrors.badRequest('tournament_id is required');
    return id;
  };

  const platformOf = (value) => {
    const p = String(value || 'qq');
    if (!NOTICE_PLATFORMS[p]) throw fastify.httpErrors.badRequest('platform is qq or discord');
    return p;
  };

  fastify.get('/bot/notices', async (req) => {
    requireBot(fastify, req);
    return { data: await pendingNotices(fastify.db, 20, platformOf(req.query?.platform)) };
  });

  fastify.post('/bot/notices/sent', async (req) => {
    requireBot(fastify, req);
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
    if (!ids.length || ids.length > 100 || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) throw fastify.httpErrors.badRequest('Bad notice ids');
    await repo.markSent(ids, NOTICE_PLATFORMS[platformOf(req.body?.platform)]);
    return { data: { ids } };
  });

  fastify.post('/bot/notices/:id/sent', async (req) => {
    requireBot(fastify, req);
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw fastify.httpErrors.badRequest('Bad notice id');
    await repo.markSent([id]);
    return { data: { id } };
  });

  // ---- Binding: the site side ----

  fastify.post('/players/:id/qq-bind-code', async (req) => {
    const playerId = String(req.params.id);
    await requireSelfOrAdmin(fastify, req, playerId);
    if (!(await repo.playerExists(playerId))) throw fastify.httpErrors.notFound('Player not found');
    await repo.clearCodes(playerId);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const row = await repo.addCode(code, playerId, BIND_CODE_TTL_MINUTES);
      if (row) return { data: { code: row.code, expires_at: row.expires_at } };
    }
    throw fastify.httpErrors.serviceUnavailable('Could not make a code, please try again');
  });

  fastify.get('/players/:id/qq-bindings', async (req, reply) => {
    const playerId = String(req.params.id);
    await requireSelfOrAdmin(fastify, req, playerId);
    const rows = await repo.bindingsOf(playerId);
    reply.header('Cache-Control', 'no-store');
    return { data: { count: rows.length, last_bound_at: rows[0]?.bound_at ?? null } };
  });

  fastify.delete('/players/:id/qq-bindings', async (req) => {
    const playerId = String(req.params.id);
    await requireSelfOrAdmin(fastify, req, playerId);
    await repo.unbindPlayer(playerId);
    return { data: { ok: true } };
  });

  // ---- Binding: the bot side ----

  fastify.post('/bot/bind', async (req) => {
    requireBot(fastify, req);
    const openid = openidOf(fastify, req.body?.openid);
    const code = String(req.body?.code || '').trim();
    if (!/^\d{6}$/.test(code)) throw fastify.httpErrors.badRequest(BIND_MESSAGES.badCode);
    const playerId = await repo.useCode(code, BIND_CODE_USES);
    if (!playerId) throw fastify.httpErrors.notFound(BIND_MESSAGES.unknownCode);
    await repo.bind(openid, playerId);
    return { data: { player_id: playerId } };
  });

  // The official bot saw this openid in the QQ group: that is the one it can
  // @ there (lib/bot-notices.js qqOpenidsOf). { bound }
  fastify.post('/bot/seen', async (req) => {
    requireBot(fastify, req);
    return { data: { bound: (await repo.seenInGroup(openidOf(fastify, req.body?.openid))) > 0 } };
  });

  fastify.delete('/bot/bind/:openid', async (req) => {
    requireBot(fastify, req);
    const openid = openidOf(fastify, req.params.openid);
    return { data: { removed: await repo.unbind(openid) } };
  });

  fastify.get('/bot/whois/:openid', async (req) => {
    requireBot(fastify, req);
    const openid = openidOf(fastify, req.params.openid);
    const playerId = await repo.playerOf(openid);
    if (!playerId) throw fastify.httpErrors.notFound('Not bound');
    return { data: { player_id: playerId } };
  });

  // What a player has coming up: their unfinished events, and what each of
  // their playable matches needs now (lib/attention.js kinds).
  fastify.get('/bot/players/:id/schedule', async (req) => {
    requireBot(fastify, req);
    const playerId = String(req.params.id);
    const events = await repo.unfinishedEvents(playerId);
    const running = events.filter((e) => e.status === 'in_progress').map((e) => e.id);
    const matches = await repo.pendingMatches(playerId, running);
    const others = [...new Set(matches.flatMap((m) => [m.player1_id, m.player2_id]).filter((id) => id !== playerId))];
    const names = await repo.names(others);
    return {
      data: {
        player_id: playerId,
        events: events.map((e) => ({
          id: e.id,
          name: e.name,
          status: e.status,
          scheduled_time: e.scheduled_time,
          checkin_enabled: Boolean(e.checkin_enabled),
          checkin_open: e.status === 'registration' && Boolean(e.checkin_enabled) && checkinState(e).open,
          checked_in: Boolean(e.checked_in_at),
          ...eventTags(e),
        })),
        now: attentionItems(playerId, { events, matches, names }).filter((i) => ['confirm', 'ban', 'ready'].includes(i.kind)),
      },
    };
  });

  // Events taking sign-ups, soonest first; with ?openid= also whether the
  // bound player is in each and checked in.
  fastify.get('/bot/open-events', async (req) => {
    requireBot(fastify, req);
    const openid = req.query?.openid ? openidOf(fastify, req.query.openid) : null;
    const bound = openid ? await repo.playerOf(openid) : null;
    const rows = await repo.openEvents(bound);
    return {
      data: {
        player_id: bound,
        events: rows.map((t) => ({
          id: t.id,
          name: t.name,
          scheduled_time: t.scheduled_time,
          player_count: t.player_count,
          player_capacity: t.player_capacity,
          checkin_enabled: Boolean(t.checkin_enabled),
          checkin_open: checkinState(t).open,
          registered: Boolean(t.registered),
          checked_in: Boolean(t.checked_in_at),
          ...eventTags(t),
        })),
      },
    };
  });

  fastify.post('/bot/register', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(openidOf(fastify, req.body?.openid));
    const tournamentId = eventId(req.body?.tournament_id);
    const t = await registerPlayer(fastify, { tournamentId, playerId });
    return { data: { player_id: playerId, tournament_id: tournamentId, name: t.name, scheduled_time: t.scheduled_time || '', checkin_enabled: Boolean(t.checkin_enabled) } };
  });

  fastify.post('/bot/unregister', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(openidOf(fastify, req.body?.openid));
    const tournamentId = eventId(req.body?.tournament_id);
    const removed = await unregisterPlayer(fastify, { tournamentId, playerId, onlyOpen: true });
    return { data: { player_id: playerId, tournament_id: tournamentId, removed } };
  });

  // Checks the bound player in to one event, or (no tournament_id) to every
  // event of theirs whose check-in is open now.
  fastify.post('/bot/checkin', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(openidOf(fastify, req.body?.openid));
    let ids;
    if (req.body?.tournament_id) {
      ids = [eventId(req.body.tournament_id)];
    } else {
      const rows = await repo.checkinEvents(playerId);
      ids = rows.filter((t) => checkinState(t).open).map((t) => t.id);
    }
    const done = [];
    for (const tournamentId of ids) {
      await setCheckin(fastify, { tournamentId, playerId, checkedIn: true });
      done.push(tournamentId);
    }
    return { data: { player_id: playerId, checked_in: done } };
  });

  // ---- Results ----

  // The bound player's open matches (both players known, in running events),
  // with names for the replies.
  async function openMatchesOf(playerId) {
    const rows = await repo.openMatches(playerId);
    const ids = [...new Set(rows.flatMap((m) => [m.player1_id, m.player2_id]))];
    const names = await repo.names(ids);
    return rows.map((m) => ({ ...m, names }));
  }
  const nameOf = (m, id) => m.names.get(id) || id;
  // A match as the bot words it: the asking player first.
  const view = (m, me, extra = {}) => {
    const first = m.player1_id === me;
    const opp = first ? m.player2_id : m.player1_id;
    const r = m.pending_report;
    return {
      match_id: m.id,
      tournament_id: m.tournament_id,
      tournament: m.tournament_name,
      me: nameOf(m, me),
      opponent: nameOf(m, opp),
      report: r ? {
        kind: r.kind,
        mine: r.kind === 'score' ? (first ? r.score1 : r.score2) : null,
        theirs: r.kind === 'score' ? (first ? r.score2 : r.score1) : null,
        by_me: r.by === me,
        disputed: Boolean(r.disputed),
      } : null,
      ...extra,
    };
  };
  const notFoundMatch = (msg) => {
    const err = fastify.httpErrors.notFound(msg);
    err.code = 'NO_MATCH';
    return err;
  };
  // With several open matches, one has to be picked (lib/bot-match-pick.js).
  function pickMatch(list, which, what, matchId = null) {
    const out = pickOpenMatch(list, { which, matchId, none: what });
    if (out.match) return out.match;
    const err = out.status === 404 ? notFoundMatch(out.message) : fastify.httpErrors.conflict(out.message);
    if (out.status !== 404) err.code = out.code;
    throw err;
  }

  // "报分 2:1": the bound player's own score first.
  fastify.post('/bot/report', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(openidOf(fastify, req.body?.openid));
    const mine = Number(req.body?.mine);
    const theirs = Number(req.body?.theirs);
    const problem = scoreProblem(mine, theirs);
    if (problem) throw fastify.httpErrors.badRequest(problem);
    const m = pickMatch(await openMatchesOf(playerId), req.body?.tournament_id, RESULT_MESSAGES.noMatch, req.body?.match_id);
    requireOpenMatch(fastify, m);
    await rejectGroupEditDuringPlayoffs(fastify, m);
    const first = m.player1_id === playerId;
    const out = await submitReport(fastify, m.tournament_id, m, playerId, { kind: 'score', score1: first ? mine : theirs, score2: first ? theirs : mine });
    return { data: view(m, playerId, { result: out.report, mine, theirs }) };
  });

  // The opponent's answer to a pending score: confirm it or dispute it.
  async function answer(req, action) {
    requireBot(fastify, req);
    const playerId = await boundPlayer(openidOf(fastify, req.body?.openid));
    const allowed = action === 'confirm' ? canConfirm : canDispute;
    const list = (await openMatchesOf(playerId)).filter((m) => allowed(m, playerId));
    const m = pickMatch(list, req.body?.tournament_id, action === 'confirm' ? RESULT_MESSAGES.nothingToConfirm : RESULT_MESSAGES.nothingToDispute, req.body?.match_id);
    if (action === 'confirm') await confirmReport(fastify, m.tournament_id, m, { by: playerId });
    else await disputeReport(fastify, m.tournament_id, m, { by: playerId });
    const after = await MatchRepo(fastify.db).getById(m.id);
    return { data: view(m, playerId, { result: action === 'confirm' ? 'confirmed' : 'disputed', status: after?.status || null }) };
  }
  fastify.post('/bot/confirm', (req) => answer(req, 'confirm'));

  // ---- Ban / Pick ----

  // A match's Ban / Pick as the bot shows it: whose turn, the groups (with
  // who banned which), the drawn group and vehicle, what can be done now.
  const vehicleOut = (v) => (v ? { name: v.name, unit: v.unit || null, br: v.br ?? null, nation: v.nation || null } : null);
  // The drawn vehicle's pool entry (in the drawn group first), or just its name.
  const drawnOf = (grouped, state) => {
    const all = grouped.flatMap((g) => g.vehicles.map((v) => ({ ...v, group: g.group })));
    return all.find((v) => v.name === state.vehicle && v.group === state.group) || all.find((v) => v.name === state.vehicle) || { name: state.vehicle };
  };
  function banpickOut(m, record, grouped, me) {
    const state = record.state;
    const side = m.player1_id === me ? 'A' : m.player2_id === me ? 'B' : null;
    const open = new Set(availableGroups(state, grouped));
    return {
      match_id: m.id,
      tournament_id: m.tournament_id,
      tournament: m.tournament_name || null,
      a: nameOf(m, m.player1_id),
      b: nameOf(m, m.player2_id),
      side,
      rev: record.rev,
      phase: state.phase,
      turn: banTurn(state),
      rules: state.rules,
      bans: state.bans.map((x) => ({ by: x.by, group: x.group })),
      group: state.group,
      group_confirmed: Boolean(state.groupConfirmed),
      vehicle: state.vehicle,
      can_confirm: canConfirmDraw(state),
      rerolls: rerollsLeft(state),
      // `preview`: a few of the group's vehicles (wiki unit id for the picture, BR) for the board card.
      groups: grouped.map((g) => ({ group: g.group, count: g.vehicles.length, banned_by: bannedBy(state, g.group), available: open.has(g.group), preview: g.vehicles.slice(0, 3).map(vehicleOut) })),
      vehicles: state.group ? availableVehicles(state, grouped, state.group) : [],
      drawn: state.vehicle ? vehicleOut(drawnOf(grouped, state)) : null,
    };
  }
  // The bound player's open match (match_id, or the only one with a Ban / Pick).
  async function banpickMatch(playerId, matchId) {
    const list = await openMatchesOf(playerId);
    if (matchId) {
      const m = list.find((x) => x.id === Number(matchId));
      if (!m) throw notFoundMatch('这场比赛不是你的，或者已经结束了');
      return m;
    }
    const withBp = [];
    for (const m of list) {
      const t = (await fastify.db.query('SELECT banpick_enabled FROM axsuck.tournaments WHERE id = $1', [m.tournament_id])).rows[0];
      if (t?.banpick_enabled) withBp.push(m);
    }
    return pickMatch(withBp, null, '你现在没有需要 Ban/Pick 的比赛。');
  }

  // An open match by id, for the Discord bot's per-match threads (no openid:
  // the bot token only). 404 once the match is played or the event is over.
  async function openMatchById(matchId) {
    const id = Number(matchId);
    const m = Number.isInteger(id) && id > 0 ? await repo.openMatch(id) : null;
    if (!m) throw notFoundMatch('这场比赛不是你的，或者已经结束了');
    return { ...m, names: await repo.names([m.player1_id, m.player2_id]) };
  }
  fastify.get('/bot/match', async (req) => {
    requireBot(fastify, req);
    const m = await openMatchById(req.query?.match_id);
    const discord = await discordIdsOf(fastify.db, [m.player1_id, m.player2_id]);
    return {
      data: {
        match_id: m.id,
        tournament_id: m.tournament_id,
        event: m.tournament_name,
        a: nameOf(m, m.player1_id),
        b: nameOf(m, m.player2_id),
        banpick: Boolean(m.banpick_enabled),
        // Each side's bound Discord user ids (to @ them in the thread).
        discord: [...(discord.get(m.player1_id) || []), ...(discord.get(m.player2_id) || [])],
      },
    };
  });

  fastify.get('/bot/banpick', async (req) => {
    requireBot(fastify, req);
    // Without an openid: the board of one open match as anyone sees it (side null), for the match's thread.
    if (!req.query?.openid && req.query?.match_id) {
      const m = await openMatchById(req.query.match_id);
      const { record, grouped } = await banpickView(fastify, m.tournament_id, m);
      return { data: banpickOut(m, record, grouped, null) };
    }
    const playerId = await boundPlayer(openidOf(fastify, req.query?.openid));
    const m = await banpickMatch(playerId, req.query?.match_id);
    const { record, grouped } = await banpickView(fastify, m.tournament_id, m);
    return { data: banpickOut(m, record, grouped, playerId) };
  });

  fastify.post('/bot/banpick', async (req) => {
    requireBot(fastify, req);
    const playerId = await boundPlayer(openidOf(fastify, req.body?.openid));
    const m = await banpickMatch(playerId, req.body?.match_id);
    const { action, group = null, rev = null } = req.body || {};
    // Players only: no reset, and undo only of their own ban (the shared rules).
    await runBanpick(fastify, { tournamentId: m.tournament_id, match: m, input: { action, group, rev }, requester: playerId });
    const fresh = { ...m, banpick: (await MatchRepo(fastify.db).getById(m.id))?.banpick };
    const { record, grouped } = await banpickView(fastify, m.tournament_id, fresh);
    return { data: banpickOut(fresh, record, grouped, playerId) };
  });
  fastify.post('/bot/dispute', (req) => answer(req, 'dispute'));

  // A finished match for the Discord result card (lib/match-card.js): public
  // results plus the players' bound Discord ids, so the bot token only.
  fastify.get('/bot/match-card', async (req) => {
    requireBot(fastify, req);
    const card = await matchCard(fastify.db, req.query?.match_id);
    if (!card) throw fastify.httpErrors.notFound('没有这场比赛的结果');
    return { data: card };
  });
}
