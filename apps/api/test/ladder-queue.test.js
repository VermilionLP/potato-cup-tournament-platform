import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  beijingDate, challengeOpen, cleanPeriod, currentPeriod, dayNumber, ladderMission, nextRotation, periodProblem, rotationFrom, vehicleOfDay,
} from '@potato-cup/shared/ladder-season.js';
import { acceptChallenge, cancelChallenge, postChallenge } from '../lib/ladder-queue.js';
import { drawnVehicle } from '../lib/wtapi/match-vehicle.js';
import { noticeText } from '../lib/bot-notices.js';

// Notices are queued only with the bots on.
process.env.BOT_TOKEN = process.env.BOT_TOKEN || 'test-bot-token';

const V = (name) => ({ name, nation: 'USA', br: 4, unit: name.toLowerCase(), premium: false });
const PERIOD = {
  id: 1, name: 'S1', tournament_id: 'ladder-1', game_mode: 'rb', vehicle_pool: 'prop',
  starts_on: '2026-12-20', ends_on: '2026-12-31', vehicles: [V('A'), V('B'), V('C')], mission_id: 'm1', practice_mission_id: null,
};
const period = PERIOD;

test('the day in Beijing turns at 16:00 UTC', () => {
  assert.equal(beijingDate(new Date('2026-12-19T15:59:59Z')), '2026-12-19');
  assert.equal(beijingDate(new Date('2026-12-19T16:00:00Z')), '2026-12-20');
  assert.equal(nextRotation(new Date('2026-12-19T17:00:00Z')).toISOString(), '2026-12-20T16:00:00.000Z');
  assert.equal(dayNumber('2026-02-30'), null);
});

test('one vehicle a day, looping through the cycle inside the period', () => {
  assert.equal(vehicleOfDay(period, '2026-12-19'), null);
  assert.equal(vehicleOfDay(period, '2026-12-20').name, 'A');
  assert.equal(vehicleOfDay(period, '2026-12-22').name, 'C');
  assert.equal(vehicleOfDay(period, '2026-12-23').name, 'A');
  assert.equal(vehicleOfDay(period, '2026-12-31').name, 'C');
  assert.equal(vehicleOfDay(period, '2027-01-01'), null);
  assert.deepEqual(rotationFrom(period, '2026-12-29', 7).map((r) => [r.date, r.vehicle.name]), [
    ['2026-12-29', 'A'], ['2026-12-30', 'B'], ['2026-12-31', 'C'],
  ]);
});

test('the running period is the latest that started', () => {
  const later = { ...period, id: 2, starts_on: '2026-12-25' };
  assert.equal(currentPeriod([period, later], '2026-12-24').id, 1);
  assert.equal(currentPeriod([period, later], '2026-12-26').id, 2);
  assert.equal(currentPeriod([period], '2027-02-01'), null);
});

test('period form checks', () => {
  const ok = cleanPeriod({ ...period, name: '  S1  ' });
  assert.equal(ok.name, 'S1');
  assert.equal(periodProblem(ok), null);
  assert.match(periodProblem(cleanPeriod({ ...period, vehicles: [] })), /载具/);
  assert.match(periodProblem(cleanPeriod({ ...period, ends_on: '2026-12-01' })), /结束日期/);
  assert.match(periodProblem(cleanPeriod({ ...period, vehicle_pool: 'x' })), /比赛类型/);
  assert.equal(challengeOpen({ status: 'open', expires_at: '2026-12-20T00:15:00Z' }, new Date('2026-12-20T00:10:00Z')), true);
  assert.equal(challengeOpen({ status: 'open', expires_at: '2026-12-20T00:15:00Z' }, new Date('2026-12-20T00:16:00Z')), false);
});

test('a match fixed vehicle is the lobby vehicle', () => {
  const v = drawnVehicle({ vehicle: { name: 'P-51D-5', nation: 'USA', unit: 'p-51d-5' } }, {}, { names: {}, premium: [] });
  assert.deepEqual(v, { name: 'P-51D-5', unit: 'p-51d-5', nation: 'USA', br: null, premium: false });
});

// ---- The flow, with an in-memory repository ----

function harness({ uids = { alice: '111', bob: '222', carol: '333' }, lobbyOk = true, period = PERIOD } = {}) {
  const challenges = [];
  const matches = [];
  const queries = [];
  const notices = [];
  const now = new Date('2026-12-21T04:00:00Z'); // 12:00 Beijing, day 2 of the period: vehicle B
  const repo = {
    periods: async () => [period],
    period: async () => period,
    expireChallenges: async () => {},
    openChallengeOf: async (id) => challenges.find((c) => c.challenger_id === id && c.status === 'open') || null,
    openLadderMatch: async (id) => matches.find((m) => m.status === 'pending' && (m.player1_id === id || m.player2_id === id)) || null,
    insertChallenge: async ({ periodId, kind, challengerId, vehicle, minutes }) => {
      const c = { id: challenges.length + 1, period_id: periodId, kind, challenger_id: challengerId, opponent_id: null, status: 'open', vehicle, match_id: null, lobby_id: null, lobby_error: null, expires_at: new Date(now.getTime() + minutes * 60000).toISOString() };
      challenges.push(c);
      return c;
    },
    challenge: async (id) => challenges.find((c) => c.id === Number(id)) || null,
    takeChallenge: async (id, playerId) => {
      const c = challenges.find((x) => x.id === id && x.status === 'open' && x.challenger_id !== playerId);
      if (!c) return null;
      Object.assign(c, { status: 'accepted', opponent_id: playerId });
      return { ...c };
    },
    reopenChallenge: async () => {},
    ensureEvent: async () => 'ladder-1',
    createMatch: async (tid, p1, p2, vehicle) => {
      const m = { id: 100 + matches.length, tournament_id: tid, player1_id: p1, player2_id: p2, vehicle, status: 'pending' };
      matches.push(m);
      return m;
    },
    setOutcome: async (id, { matchId, lobbyId, lobbyError, vehicle }) => {
      const c = challenges.find((x) => x.id === id);
      Object.assign(c, { match_id: matchId ?? c.match_id, lobby_id: lobbyId ?? c.lobby_id, lobby_error: lobbyError, vehicle: vehicle || c.vehicle });
      return { ...c };
    },
    cancelChallenge: async (id, playerId) => {
      const c = challenges.find((x) => x.id === id && x.challenger_id === playerId && x.status === 'open');
      if (!c) return null;
      c.status = 'cancelled';
      return { ...c };
    },
  };
  const wt = { account: async (id) => ({ id, wt_uid: uids[id] || null, statshark_id: null }) };
  const created = [];
  const bot = {
    enabled: true,
    create: async (args) => {
      created.push(args);
      return lobbyOk ? { id: 7, status: 'waiting' } : { id: 7, status: 'failed', error: 'refused' };
    },
  };
  const db = {
    query: async (sql, params = []) => {
      queries.push(sql);
      if (/INSERT INTO axsuck.bot_notices/.test(sql)) {
        notices.push({ kind: params[0], match: params[4], data: JSON.parse(params[5] || 'null') });
        return { rows: [{ id: notices.length }] };
      }
      if (/push_match_notices/.test(sql)) return { rows: [{ match_id: params[0] }], rowCount: 1 };
      if (/FROM axsuck.players WHERE id = \$1/.test(sql)) return { rows: [{ id: params[0] }] };
      if (/qq_bindings|battle_tags FROM axsuck.players WHERE id = ANY/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  const fastify = { db, lobbyBot: bot, log: { warn() {}, error() {} } };
  return { fastify, opts: { repo, wt, bot, now }, challenges, matches, created, notices, queries };
}

test('/queue needs a game UID and a running period; one open challenge at a time', async () => {
  const h = harness({ uids: { alice: null } });
  await assert.rejects(postChallenge(h.fastify, { playerId: 'alice', kind: 'ranked' }, h.opts), (e) => e.code === 'NO_UID' && e.statusCode === 403);
  const g = harness();
  const c = await postChallenge(g.fastify, { playerId: 'alice', kind: 'ranked' }, g.opts);
  assert.equal(c.status, 'open');
  assert.equal(c.best_of, 5);
  assert.equal(c.vehicle.name, 'B');
  await assert.rejects(postChallenge(g.fastify, { playerId: 'alice', kind: 'practice' }, g.opts), (e) => e.code === 'ALREADY_OPEN');
  const late = harness();
  late.opts.now = new Date('2027-03-01T00:00:00Z');
  await assert.rejects(postChallenge(late.fastify, { playerId: 'alice', kind: 'ranked' }, late.opts), (e) => e.code === 'NO_PERIOD');
});

test('the first other player to accept gets a BO5 match with the vehicle of the day and a lobby', async () => {
  const h = harness();
  const c = await postChallenge(h.fastify, { playerId: 'alice', kind: 'ranked' }, h.opts);
  await assert.rejects(acceptChallenge(h.fastify, { playerId: 'alice', challengeId: c.id }, h.opts), (e) => e.code === 'OWN');
  const done = await acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, h.opts);
  assert.equal(done.status, 'accepted');
  assert.equal(done.opponent_id, 'bob');
  assert.equal(done.match_id, 100);
  assert.equal(h.matches[0].player1_id, 'alice');
  assert.equal(h.matches[0].vehicle.name, 'B');
  // The lobby: the period's map, the vehicle handed to both, a lobby notice marked as a ladder match.
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0].missionId, 'm1');
  assert.ok(h.created[0].request.session_settings.slotbar.country_usa);
  assert.deepEqual(h.notices.map((n) => [n.kind, n.data.ladder]), [['ladder_challenge', undefined], ['lobby', true]]);
  // Too late for carol; and bob can't start another while his match is open.
  await assert.rejects(acceptChallenge(h.fastify, { playerId: 'carol', challengeId: c.id }, h.opts), (e) => e.code === 'CLOSED' && e.view.status === 'accepted');
  await assert.rejects(postChallenge(h.fastify, { playerId: 'bob', kind: 'ranked' }, h.opts), (e) => e.code === 'IN_MATCH');
});

test('a lobby that fails leaves the match and sends the ready notice instead', async () => {
  const h = harness({ lobbyOk: false });
  const c = await postChallenge(h.fastify, { playerId: 'alice', kind: 'ranked' }, h.opts);
  const done = await acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, h.opts);
  assert.equal(done.match_id, 100);
  assert.match(done.lobby_error, /could not be opened/);
  assert.deepEqual(h.notices.map((n) => n.kind), ['ladder_challenge', 'ready']);
});

test('practice: a lobby on the practice map, no match; only the challenger cancels', async () => {
  const h = harness();
  const c = await postChallenge(h.fastify, { playerId: 'alice', kind: 'practice' }, h.opts);
  assert.equal(c.best_of, null);
  await assert.rejects(cancelChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, h.opts), (e) => e.code === 'NOT_YOURS');
  const done = await acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, h.opts);
  assert.equal(done.match_id, null);
  assert.equal(h.matches.length, 0);
  assert.equal(h.created[0].matchId, null);
  assert.equal(h.created[0].missionId, 'm1', 'no practice map: the ranked map');
  assert.deepEqual(h.notices.map((n) => n.kind), ['ladder_challenge']);
  const again = await postChallenge(h.fastify, { playerId: 'carol', kind: 'practice' }, h.opts);
  const gone = await cancelChallenge(h.fastify, { playerId: 'carol', challengeId: again.id }, h.opts);
  assert.equal(gone.status, 'cancelled');
});

test('practice in a plane chosen by name: the lobby hands it out whatever the day; unknown, premium and ranked refused', async () => {
  const h = harness();
  await assert.rejects(postChallenge(h.fastify, { playerId: 'alice', kind: 'ranked', vehicleName: 'Re.2005 Serie 0' }, h.opts), (e) => e.code === 'RANKED_VEHICLE');
  await assert.rejects(postChallenge(h.fastify, { playerId: 'alice', kind: 'practice', vehicleName: 'spitfire' }, h.opts), (e) => e.code === 'NO_VEHICLE' && /Spitfire Mk/.test(e.message));
  await assert.rejects(postChallenge(h.fastify, { playerId: 'alice', kind: 'practice', vehicleName: 'a-26c' }, h.opts), (e) => e.code === 'PREMIUM');
  const c = await postChallenge(h.fastify, { playerId: 'alice', kind: 'practice', vehicleName: 're2005' }, h.opts);
  assert.equal(c.vehicle.unit, 're_2005_serie0');
  await acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, h.opts);
  assert.equal(h.created[0].vehicle.unit, 're_2005_serie0');
  assert.equal(h.created[0].request.session_settings.slotbar.country_italy[0].unit, 're_2005_serie0');
});

test('ladder maps: jets get the jet map, props the prop map, each falling back to the other', () => {
  const p = { mission_id: 'prop', jet_mission_id: 'jet', practice_mission_id: 'prop-p', practice_jet_mission_id: 'jet-p' };
  assert.equal(ladderMission(p, 'ranked'), 'prop');
  assert.equal(ladderMission(p, 'ranked', true), 'jet');
  assert.equal(ladderMission(p, 'practice'), 'prop-p');
  assert.equal(ladderMission(p, 'practice', true), 'jet-p');
  assert.equal(ladderMission({ mission_id: 'prop', jet_mission_id: 'jet' }, 'practice', true), 'jet', 'no jet practice map: the jet ranked map');
  assert.equal(ladderMission({ mission_id: 'prop' }, 'ranked', true), 'prop', 'no jet map: the prop one');
  assert.equal(ladderMission({ jet_mission_id: 'jet' }, 'practice'), 'jet');
  assert.equal(ladderMission({}, 'ranked'), null);
});

test('a practice in a jet opens on the period\'s jet practice map', async () => {
  const h = harness({ period: { ...PERIOD, jet_mission_id: 'jm', practice_jet_mission_id: 'jpm', practice_mission_id: 'pm' } });
  const c = await postChallenge(h.fastify, { playerId: 'alice', kind: 'practice', vehicleName: 'F-86A-5' }, h.opts);
  await acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, h.opts);
  assert.equal(h.created[0].missionId, 'jpm');
  const d = await postChallenge(h.fastify, { playerId: 'carol', kind: 'practice', vehicleName: 'Bf 109 F-4' }, h.opts);
  await acceptChallenge(h.fastify, { playerId: 'alice', challengeId: d.id }, h.opts);
  assert.equal(h.created[1].missionId, 'pm');
});

test('QQ: Chinese messages, a challenge announced on Discord only, cancel without an id', async () => {
  const h = harness({ uids: { alice: null } });
  await assert.rejects(postChallenge(h.fastify, { playerId: 'alice', kind: 'ranked', from: 'qq' }, { ...h.opts, lang: 'zh' }), (e) => e.code === 'NO_UID' && /Statshark ID/.test(e.message));
  const g = harness();
  const c = await postChallenge(g.fastify, { playerId: 'alice', kind: 'ranked', from: 'qq' }, { ...g.opts, lang: 'zh' });
  // Announced for the other platform: the QQ copy is marked sent, the text tells QQ how to accept.
  assert.equal(g.notices[0].kind, 'ladder_challenge');
  assert.equal(g.notices[0].data.from, 'qq');
  assert.equal(g.notices[0].data.id, c.id);
  assert.ok(g.queries.some((q) => /UPDATE axsuck.bot_notices SET sent_at = NOW\(\)/.test(q)));
  assert.match(noticeText.ladderChallenge({ ...c, from: 'discord' }), new RegExp(`接受 ${c.id}.*来自 Discord`, 's'));
  await assert.rejects(acceptChallenge(g.fastify, { playerId: 'alice', challengeId: c.id }, { ...g.opts, lang: 'zh' }), (e) => e.code === 'OWN' && /自己发起/.test(e.message));
  await assert.rejects(cancelChallenge(g.fastify, { playerId: 'bob' }, { ...g.opts, lang: 'zh' }), (e) => e.statusCode === 404 && /没有等待应战/.test(e.message));
  const gone = await cancelChallenge(g.fastify, { playerId: 'alice' }, { ...g.opts, lang: 'zh' });
  assert.equal(gone.status, 'cancelled');
  // From Discord: the Discord copy is the one marked sent.
  const d = harness();
  await postChallenge(d.fastify, { playerId: 'alice', kind: 'practice' }, d.opts);
  assert.ok(d.queries.some((q) => /SET discord_sent_at = NOW\(\)/.test(q)));
});

test('a period table: wins first, then win rate, then games; open matches left out', async () => {
  const { periodStandings } = await import('../lib/ladder-queue.js');
  const m = (id, a, b, s1, s2, status = 'completed') => ({ id, player1_id: a, player2_id: b, score1: s1, score2: s2, status, winner_id: status === 'completed' ? (s1 > s2 ? a : b) : null });
  const table = periodStandings([m(1, 'A', 'B', 3, 1), m(2, 'A', 'C', 3, 2), m(3, 'C', 'B', 3, 0), m(4, 'B', 'C', 0, 0, 'pending')]);
  assert.deepEqual(table.map((r) => [r.player_id, r.played, r.wins, r.losses, r.games_won, r.games_lost]), [
    ['A', 2, 2, 0, 6, 3],
    ['C', 2, 1, 1, 5, 3],
    ['B', 2, 0, 2, 1, 6],
  ]);
});

test('a period record hides the vehicles and maps, and 404s an unknown period', async () => {
  const { periodRecord } = await import('../lib/ladder-queue.js');
  const repo = {
    period: async (id) => (id === 1 ? { id: 1, name: 'S1', tournament_id: 'ladder-1', vehicles: [{ name: 'X' }], mission_id: 5, practice_mission_id: 6, announced_on: null } : null),
    periodMatches: async (t) => (t === 'ladder-1' ? [{ id: 9, player1_id: 'A', player2_id: 'B', score1: 3, score2: 0, status: 'completed', winner_id: 'A' }] : []),
  };
  const r = await periodRecord(null, 1, { repo });
  assert.deepEqual(r.period, { id: 1, name: 'S1', tournament_id: 'ladder-1' });
  assert.equal(r.matches.length, 1);
  assert.equal(r.standings[0].player_id, 'A');
  assert.equal(await periodRecord(null, 2, { repo }), null);
});

test('admins call off a stuck ladder match: its open lobby closes, the match goes, nothing scored', async () => {
  const { cancelLadderMatch } = await import('../lib/ladder-queue.js');
  const matches = { 7: { id: 7, tournament_id: 'ladder-1', status: 'pending', player1_id: 'A', player2_id: 'B' }, 8: { id: 8, tournament_id: 'ladder-1', status: 'completed' } };
  const repo = {
    async ladderMatch(id) { return matches[Number(id)] || null; },
    async deletePendingMatch(id) { const m = matches[id]; if (!m || m.status !== 'pending') return null; delete matches[id]; return { id }; },
  };
  const closed = [];
  const wt = { async lobbyOfMatch(id) { return id === 7 ? { lobby_id: '858', status: 'waiting' } : null; } };
  const bot = { enabled: true, async close(row) { closed.push(row.lobby_id); return row; } };
  const emitted = [];
  const fastify = { tournamentEvents: { emit: (...a) => emitted.push(a) }, log: {} };

  const res = await cancelLadderMatch(fastify, '7', { repo, wt, bot });
  assert.deepEqual(res, { id: 7, player1_id: 'A', player2_id: 'B', lobby_closed: true });
  assert.deepEqual(closed, ['858']);
  assert.equal(matches[7], undefined);
  assert.equal(emitted[0][0], 'update:ladder-1');
  await assert.rejects(cancelLadderMatch(fastify, 8, { repo, wt, bot }), { statusCode: 409 });
  await assert.rejects(cancelLadderMatch(fastify, 99, { repo, wt, bot }), { statusCode: 404 });
  // A lobby that won't close doesn't keep the match.
  matches[9] = { id: 9, tournament_id: 'ladder-1', status: 'pending', player1_id: 'A', player2_id: 'C' };
  const stuck = { enabled: true, async close() { throw new Error('socket down'); } };
  const wt9 = { async lobbyOfMatch() { return { lobby_id: '900', status: 'waiting' } } };
  assert.equal((await cancelLadderMatch(fastify, 9, { repo, wt: wt9, bot: stuck })).lobby_closed, false);
  assert.equal(matches[9], undefined);
});

test('accepting needs both players in the game; an unknown status or a WTApi error lets it through', async () => {
  const offline = (who) => async (uids) => Object.fromEntries(uids.map((u) => [u, u !== who]));
  const h = harness();
  const c = await postChallenge(h.fastify, { playerId: 'alice', kind: 'ranked' }, h.opts);
  await assert.rejects(acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, { ...h.opts, online: offline('222') }), (e) => e.code === 'OFFLINE' && /not in War Thunder/.test(e.message));
  await assert.rejects(acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, { ...h.opts, online: offline('111'), lang: 'zh' }), (e) => e.code === 'OFFLINE' && /发起人现在不在游戏里/.test(e.message));
  // Still open after a refusal.
  assert.equal(h.challenges[0].status, 'open');
  const broken = async () => { throw new Error('403'); };
  const done = await acceptChallenge(h.fastify, { playerId: 'bob', challengeId: c.id }, { ...h.opts, online: broken });
  assert.equal(done.status, 'accepted');
  const g = harness();
  const d = await postChallenge(g.fastify, { playerId: 'alice', kind: 'ranked' }, g.opts);
  const unknown = async (uids) => Object.fromEntries(uids.map((u) => [u, null]));
  assert.equal((await acceptChallenge(g.fastify, { playerId: 'bob', challengeId: d.id }, { ...g.opts, online: unknown })).status, 'accepted');
});

function matchHarness({ lobby = { id: 5, lobby_id: '858', status: 'waiting', results: [], match_id: 7 }, match = {} } = {}) {
  const matches = { 7: { id: 7, tournament_id: 'ladder-1', status: 'pending', player1_id: 'A', player2_id: 'B', score1: 0, score2: 0, pending_report: null, ...match } };
  const repo = {
    async openLadderMatch(id) { return Object.values(matches).find((m) => m.status === 'pending' && (m.player1_id === id || m.player2_id === id)) || null; },
    async ladderMatch(id) { return matches[Number(id)] || null; },
    async deletePendingMatch(id) { const m = matches[id]; if (!m || m.status !== 'pending') return null; delete matches[id]; return { id }; },
  };
  const wt = { async lobbyOfMatch(id) { return matches[id] || id === 7 ? lobby : null; } };
  const calls = [];
  const bot = {
    enabled: true,
    async invite(row) { calls.push(['invite', row.lobby_id]); return { ...row, invites: [{ uid: '1', ok: true }, { uid: '2', ok: false }] }; },
    async close(row) { calls.push(['close', row.lobby_id]); return row; },
  };
  const notices = [];
  const db = {
    async query(sql, params = []) {
      if (/INSERT INTO axsuck.bot_notices/.test(sql)) { notices.push({ kind: params[0], match: params[4], data: JSON.parse(params[5] || 'null') }); return { rows: [{ id: notices.length }] }; }
      if (/FROM axsuck.players WHERE id = \$1/.test(sql)) return { rows: [{ id: params[0] }] };
      return { rows: [] };
    },
  };
  const fastify = { db, lobbyBot: bot, tournamentEvents: { emit() {} }, log: { warn() {}, error() {}, info() {} } };
  return { fastify, opts: { repo, wt, bot }, matches, calls, notices };
}

test('a player re-sends the lobby invite of their own ladder match', async () => {
  const { reinviteMine } = await import('../lib/ladder-queue.js');
  const h = matchHarness();
  assert.deepEqual(await reinviteMine(h.fastify, { playerId: 'B' }, h.opts), { match_id: 7, lobby_id: '858', invited: 1, failed: 1 });
  assert.deepEqual(h.calls, [['invite', '858']]);
  await assert.rejects(reinviteMine(h.fastify, { playerId: 'Z' }, h.opts), { code: 'NO_MATCH', statusCode: 404 });
  const closed = matchHarness({ lobby: { id: 5, lobby_id: '858', status: 'closed' } });
  await assert.rejects(reinviteMine(closed.fastify, { playerId: 'A' }, closed.opts), { code: 'NO_LOBBY' });
});

test('a player calls off their match only before any battle; both platforms are told', async () => {
  const { cancelMyMatch } = await import('../lib/ladder-queue.js');
  const h = matchHarness();
  const res = await cancelMyMatch(h.fastify, { playerId: 'A' }, h.opts);
  assert.equal(res.id, 7);
  assert.equal(h.matches[7], undefined);
  assert.deepEqual(h.calls, [['close', '858']]);
  assert.deepEqual(h.notices.map((n) => [n.kind, n.match, n.data.reason, n.data.by]), [['ladder_cancel', null, 'player', 'A']]);
  const played = matchHarness({ lobby: { id: 5, lobby_id: '858', status: 'waiting', results: [{ session_id: '1' }] } });
  await assert.rejects(cancelMyMatch(played.fastify, { playerId: 'A' }, played.opts), { code: 'PLAYED' });
  const reported = matchHarness({ match: { pending_report: { by: 'A' } } });
  await assert.rejects(cancelMyMatch(reported.fastify, { playerId: 'B', }, { ...reported.opts, lang: 'zh' }), (e) => e.code === 'PLAYED' && /不能自己取消/.test(e.message));
});

test('the game closing a ladder lobby before any battle calls the match off', async () => {
  const { cancelAbandoned } = await import('../lib/ladder-queue.js');
  const lobby = { id: 5, lobby_id: '858', status: 'closed', results: [], match_id: 7 };
  const h = matchHarness({ lobby });
  assert.equal((await cancelAbandoned(h.fastify, lobby, h.opts)).id, 7);
  assert.equal(h.matches[7], undefined);
  assert.equal(h.notices[0].data.reason, 'abandoned');
  // Already gone, a tournament lobby, a battle played, or a newer open lobby: nothing.
  assert.equal(await cancelAbandoned(h.fastify, lobby, h.opts), null);
  assert.equal(await cancelAbandoned(h.fastify, { ...lobby, match_id: null }, h.opts), null);
  const played = matchHarness({ lobby });
  assert.equal(await cancelAbandoned(played.fastify, { ...lobby, results: [{ session_id: '1' }] }, played.opts), null);
  const reopened = matchHarness({ lobby: { id: 6, lobby_id: '900', status: 'waiting', match_id: 7 } });
  assert.equal(await cancelAbandoned(reopened.fastify, lobby, reopened.opts), null);
  assert.ok(reopened.matches[7]);
});
