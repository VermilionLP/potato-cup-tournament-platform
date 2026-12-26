import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import zlib from 'node:zlib';
import { createWtApi, exactAccount, WtApiError } from '../lib/wtapi/http.js';
import { LobbySocket, Uid, commandJson } from '../lib/wtapi/lobby-socket.js';
import { applyLobbyEvent, cleanPreset, createRequest, fromState, isOpen, lobbyName, lobbyProblem, missionOf, readyToStart, rosterOf, START_MINUTES_MAX } from '../lib/wtapi/lobby-rules.js';
import { createLobbyBot } from '../lib/wtapi/lobby-bot.js';
import wtapiRoutes, { hashCode } from '../routes/wtapi.js';
import { buildRoutes } from './helpers/route-harness.js';

const ADMIN = { 'x-admin-token': 'test-admin-token' };
process.env.ADMIN_TOKEN = ADMIN['x-admin-token'];

test('exactAccount: the nick as typed, else the only case-insensitive match', () => {
  const found = { 1: 'Potato', 2: 'potato', 3: 'Potato_2' };
  assert.deepEqual(exactAccount(found, 'Potato'), { uid: '1', nick: 'Potato' });
  assert.equal(exactAccount(found, 'POTATO'), null); // two match without case
  assert.deepEqual(exactAccount(found, 'potato_2'), { uid: '3', nick: 'Potato_2' });
  assert.equal(exactAccount(found, 'Pot'), null);
});

test('WTApi HTTP: key in the header, nick searched, codes and errors', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/v1/game/search')) return { ok: true, status: 200, json: async () => ({ 42: 'Vermilion' }) };
    const body = JSON.parse(init.body);
    if (body.uid === '7') return { ok: true, status: 200, json: async () => ({ error: 'Player offline' }) };
    return { ok: true, status: 200, json: async () => ({ code: '123456', uid: body.uid, nick: 'Vermilion' }) };
  };
  const api = createWtApi({ fetch, config: { key: 'k', base: 'https://wtapi.test', enabled: true } });
  assert.deepEqual(await api.search('Verm'), { 42: 'Vermilion' });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k');
  assert.equal(calls[0].init.headers.nick, 'Verm');
  assert.deepEqual(await api.sendCode('42'), { code: '123456', uid: '42', nick: 'Vermilion' });
  await assert.rejects(api.sendCode('7'), (e) => e instanceof WtApiError && e.code === 'NOT_DELIVERED');
  await assert.rejects(api.search('V'), (e) => e.code === 'BAD_NICK');

  const limited = createWtApi({ fetch: async () => ({ ok: false, status: 429, json: async () => ({}) }), config: { key: 'k', base: 'x', enabled: true } });
  await assert.rejects(limited.search('Verm'), (e) => e.code === 'RATE_LIMITED');
  const status = (n) => createWtApi({ fetch: async () => ({ ok: false, status: n, json: async () => ({}) }), config: { key: 'k', base: 'x', enabled: true } });
  await assert.rejects(status(401).search('Verm'), (e) => e.code === 'BAD_KEY');
  // 403: a valid key without this endpoint's permission (or a non-whitelisted IP), named in the message.
  await assert.rejects(status(403).sendCode('7'), (e) => e.code === 'KEY_FORBIDDEN' && e.message.includes('/v1/authservice/otpviachat'));
  // WTApi's own error text is passed on.
  const said = (n) => createWtApi({ fetch: async () => ({ ok: false, status: n, json: async () => ({ error: 'Access to this endpoint is not allowed' }) }), config: { key: 'k', base: 'x', enabled: true } });
  await assert.rejects(said(403).sendCode('7'), (e) => e.code === 'KEY_FORBIDDEN' && e.message.includes('Access to this endpoint is not allowed'));
  await assert.rejects(said(400).sendCode('7'), (e) => e.code === 'BAD_REQUEST' && e.message.includes('WTApi'));
  const none = createWtApi({ fetch, config: { key: '', base: 'x', enabled: false } });
  await assert.rejects(none.search('Verm'), (e) => e.code === 'NOT_CONFIGURED');
});

test('commands write UIDs as JSON integers, even past 2^53', () => {
  assert.equal(commandJson({ id: 1, data: { team_a: [new Uid('9007199254740993')], name: 'a' } }), '{"id":1,"data":{"team_a":[9007199254740993],"name":"a"}}');
});

test('lobby rules: who can get a lobby and the create command', () => {
  const match = { status: 'pending', player1_id: 'A', player2_id: 'B' };
  const p1 = { id: 'A', wt_uid: '11' };
  const p2 = { id: 'B', wt_uid: '22' };
  assert.equal(lobbyProblem({ match, p1, p2, open: false }), null);
  assert.match(lobbyProblem({ match, p1, p2: { id: 'B' }, open: false }), /B 还没有填写 Statshark ID/);
  assert.match(lobbyProblem({ match, p1, p2, open: true }), /已经有一个房间/);
  assert.match(lobbyProblem({ match: { ...match, status: 'completed' }, p1, p2 }), /不能开房/);
  assert.match(lobbyProblem({ match, p1, p2: { id: 'B', wt_uid: '11' } }), /同一个/);
  // No account bound: the Statshark ID is the game UID.
  assert.equal(lobbyProblem({ match, p1, p2: { id: 'B', statshark_id: '44' }, open: false }), null);
  assert.equal(commandJson(createRequest({ event: {}, p1, p2: { id: 'B', statshark_id: '44' }, mission: { mission_name: 'm' } }).team_b), '[44]');

  assert.deepEqual(missionOf({ missionId: 'joust', host: 'site.test' }), { mission_url: 'http://site.test/api/missions/joust.blk' });
  assert.deepEqual(missionOf({ missionUrl: 'https://x.test/m.blk' }), { mission_url: 'https://x.test/m.blk' });
  assert.deepEqual(missionOf({ missionName: 'avg_stalingrad' }), { mission_name: 'avg_stalingrad' });
  assert.equal(missionOf({ missionUrl: 'ftp://x' }), null);
  assert.equal(missionOf({}), null);

  const req = createRequest({ event: { name: 'Weekly #30', game_mode: 'ab' }, p1, p2, mission: { mission_name: 'm' }, spectators: ['33', '11'] });
  assert.equal(req.session_settings.difficulty, 'arcade');
  // Shot down: back in the same aircraft, as often as needed.
  assert.equal(req.session_settings.spawn_limit, -2);
  assert.equal(req.session_settings.reuse_vehicle_slots, true);
  assert.equal(req.session_settings.personal_spawn_points, false);
  assert.equal(req.session_settings.keep_dead, true);
  // As a hand-made room: 6 h battle time (0 m never ends a duel round), no joining a running battle.
  assert.equal(req.session_settings.time_limit_minutes, 360);
  assert.equal(req.lobby_settings.allow_jip, false);
  assert.equal(req.session_settings.vehicle_cooldown_enabled, false);
  assert.equal(req.lobby_settings.name, 'PC · Weekly #30');
  assert.equal(commandJson(req.team_a), '[11]');
  assert.equal(commandJson(req.spectators), '[33]');
  assert.equal([...lobbyName({ name: 'x'.repeat(100) })].length, 40);
  assert.deepEqual(rosterOf(p1, p2, [['33', 'Admin']]), { 33: { player_id: 'Admin', team: 0, spectator: true }, 11: { player_id: 'A', team: 1 }, 22: { player_id: 'B', team: 2 } });
  assert.equal(rosterOf(p1, p2, [['33', null, 'Caster']])['33'].name, 'Caster');
});

test('lobby events update members, status and the battle', () => {
  let row = { status: 'waiting', members: [], session: null };
  const apply = (msg) => (row = { ...row, ...applyLobbyEvent(row, msg) });
  apply({ event: 'member_joined', data: { uid: 11, name: 'A', team: 1, ready: false } });
  apply({ event: 'member_joined', data: { uid: 22, name: 'B', team: 2, ready: false } });
  apply({ event: 'member_updated', data: { uid: 11, ready: true } });
  assert.deepEqual(row.members.map((m) => [m.uid, m.ready]), [['11', true], ['22', false]]);
  apply({ event: 'member_left', data: { uid: 22 } });
  assert.deepEqual(row.members.map((m) => m.uid), ['11']);
  apply({ event: 'session_started', data: { session_id: '9', started_at: 't' } });
  assert.equal(row.session.ended_at, null);
  assert.equal(applyLobbyEvent(row, { event: 'lobby_status', data: { status: 'closed' } }).closed, true);
  assert.deepEqual(applyLobbyEvent(row, { event: 'lobby_error', data: { error: 'nope' } }), { error: 'nope' });
  assert.equal(applyLobbyEvent(row, { event: 'something_new', data: {} }), null);
  assert.deepEqual(fromState({ status: 'in_match', members: [{ uid: 5, name: 'x' }], session: { session_id: '1' } }).members, [{ uid: '5', name: 'x' }]);
  assert.equal(isOpen({ status: 'waiting' }), true);
  assert.equal(isOpen({ status: 'closed' }), false);
});

class FakeWs extends EventEmitter {
  static last = null;
  constructor(url, opts) {
    super();
    this.url = url;
    this.opts = opts;
    this.sent = [];
    FakeWs.last = this;
  }
  addEventListener(name, fn) {
    this.on(name, fn);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.emit('close', { code: 1000 });
  }
}

test('lobby socket: replies by id, events, and pending commands fail on disconnect', async () => {
  const sock = new LobbySocket({ url: 'wss://x', key: 'k', WebSocketImpl: FakeWs, log: { warn() {} } });
  const events = [];
  sock.on('event', (e) => events.push(e));
  await assert.rejects(sock.send('lobbies'), /还没有连上/);
  sock.start();
  const ws = FakeWs.last;
  assert.equal(ws.opts.headers.Authorization, 'Bearer k');
  ws.emit('open');
  const reply = sock.send('state', { lobbyId: '5' });
  assert.deepEqual(ws.sent[0], { id: 1, action: 'state', data: {}, lobby_id: '5' });
  ws.emit('message', { data: JSON.stringify({ event: 'member_joined', lobby_id: '5', data: { uid: 1 } }) });
  ws.emit('message', { data: JSON.stringify({ id: 1, data: { status: 'waiting' } }) });
  assert.deepEqual(await reply, { status: 'waiting' });
  assert.equal(events.length, 1);
  const failing = sock.send('start', { lobbyId: '5' });
  ws.emit('message', { data: JSON.stringify({ id: 2, error: 'Lobby not found' }) });
  await assert.rejects(failing, (e) => e.remote && e.message === 'Lobby not found');
  const lost = sock.send('start', { lobbyId: '5' });
  ws.emit('close', { code: 1006 });
  await assert.rejects(lost, /断开/);
  sock.stop();
});

function memoryRepo() {
  const players = { A: { id: 'A', wt_uid: '11' }, B: { id: 'B', wt_uid: '22' }, C: { id: 'C', wt_uid: null } };
  const lobbies = [];
  let codes = {};
  return {
    players, lobbies,
    async account(id) { return players[id] ? { ...players[id] } : null; },
    async playerByUid(uid) { return Object.values(players).find((p) => p.wt_uid === String(uid))?.id || null; },
    async bind(id, uid, nick) { players[id] = { ...players[id], wt_uid: uid, wt_nick: nick }; delete codes[id]; return players[id]; },
    async unbind(id) { players[id].wt_uid = null; },
    async saveCode(id, c) { codes[id] = { ...c, code_hash: c.codeHash, attempts: 0, created_at: new Date() }; },
    async code(id) { return codes[id] || null; },
    async codeAttempt(id) { codes[id].attempts += 1; },
    presets: { t1: {} },
    async preset(tid) { return this.presets[tid] ?? null; },
    async setPreset(tid, p) { this.presets[tid] = p; return p; },
    async lobbiesOf() { return lobbies; },
    async unboundPlayers() { return Object.values(players).filter((p) => !p.wt_uid).map((p) => p.id); },
    async lobby(id) { return lobbies.find((l) => l.id === id) || null; },
    async lobbyByLobbyId(lid) { return lobbies.find((l) => l.lobby_id === lid) || null; },
    async lobbyOfMatch(mid) { return lobbies.filter((l) => l.match_id === mid).at(-1) || null; },
    async openLobbies() { return lobbies.filter((l) => l.lobby_id && isOpen(l)); },
    async insertLobby({ tournamentId, matchId, missionId, roster }) {
      const row = { id: lobbies.length + 1, tournament_id: tournamentId, match_id: matchId, mission_id: missionId, roster, lobby_id: null, status: 'creating', members: [], invites: [], session: null, error: null };
      lobbies.push(row);
      return { ...row };
    },
    async updateLobby(id, patch) {
      const row = lobbies.find((l) => l.id === id);
      const { closed, ...rest } = patch;
      Object.assign(row, rest, closed ? { closed_at: 'now' } : {});
      return { ...row };
    },
    reset() { codes = {}; },
  };
}

function fakeSocket(replies) {
  const s = new EventEmitter();
  s.connected = true;
  s.sent = [];
  s.start = () => {};
  s.stop = () => {};
  s.send = async (action, opts = {}) => {
    s.sent.push({ action, ...opts });
    const r = replies[action];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(opts) : r ?? { ok: true };
  };
  return s;
}

test('lobby bot: create, events from the socket, close', async () => {
  const repo = memoryRepo();
  const emitted = [];
  const socket = fakeSocket({ create: { lobby_id: '858', invites: [{ uid: 11, ok: true }, { uid: 22, error: 'offline' }] } });
  const bot = createLobbyBot({ repo, socket, emit: (t, m) => emitted.push([t, m]), log: {} });
  const row = await bot.create({ tournamentId: 't1', matchId: 3, request: { x: 1 }, roster: {} });
  assert.equal(row.lobby_id, '858');
  assert.equal(row.status, 'waiting');
  assert.deepEqual(row.invites, [{ uid: '11', ok: true, error: null }, { uid: '22', ok: false, error: 'offline' }]);
  await bot.onEvent({ event: 'member_joined', lobby_id: '858', data: { uid: 11, name: 'A', team: 1 } });
  assert.equal(repo.lobbies[0].members.length, 1);
  await bot.close(repo.lobbies[0]);
  assert.equal(repo.lobbies[0].status, 'closed');
  assert.equal(socket.sent.at(-1).action, 'close');
  assert.ok(emitted.every(([t, m]) => t === 't1' && m === 3));

  const refused = createLobbyBot({ repo, socket: fakeSocket({ create: Object.assign(new Error('bad mission'), { remote: true }) }), log: {} });
  const failed = await refused.create({ tournamentId: 't1', matchId: 4, request: {}, roster: {} });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'bad mission');
});

test('readyToStart: both players of the roster ready, lobby waiting, no battle running', () => {
  const roster = { 11: { player_id: 'A', team: 1 }, 22: { player_id: 'B', team: 2 }, 55: { player_id: 'C', team: 0, spectator: true } };
  const ready = [{ uid: '11', ready: true }, { uid: '22', ready: true }];
  assert.equal(readyToStart({ status: 'waiting', roster, members: ready }), true);
  assert.equal(readyToStart({ status: 'waiting', roster, members: [ready[0], { uid: '22', ready: false }] }), false);
  assert.equal(readyToStart({ status: 'waiting', roster, members: [ready[0]] }), false);
  assert.equal(readyToStart({ status: 'in_match', roster, members: ready }), false);
  assert.equal(readyToStart({ status: 'waiting', roster, members: ready, session: { session_id: '9', ended_at: null } }), false);
  // After a battle: ready again → the next one.
  assert.equal(readyToStart({ status: 'waiting', roster, members: ready, session: { session_id: '9', ended_at: 1 } }), true);
  // The spectator's readiness doesn't matter; a roster without both players never starts.
  assert.equal(readyToStart({ status: 'waiting', roster: { 11: roster[11] }, members: ready }), false);
});

test('lobby bot: the bot starts the battle once both players are ready, and at the forced start; no game timer', async () => {
  const repo = memoryRepo();
  const socket = fakeSocket({ create: { lobby_id: '858', invites: [] } });
  const tick = () => new Promise((r) => setImmediate(r));
  let release = () => {};
  const bot = createLobbyBot({ repo, socket, log: {}, wait: () => new Promise((r) => { release = r; }) });
  const roster = { 11: { player_id: 'A', team: 1 }, 22: { player_id: 'B', team: 2 } };
  await bot.create({ tournamentId: 't1', matchId: 3, request: { session_settings: { mission_url: 'x' } }, roster });
  const created = socket.sent.find((s) => s.action === 'create').data;
  assert.equal(created.lobby_settings?.match_start_time, undefined);
  assert.equal(created.session_settings.match_start_time, undefined);
  const starts = () => socket.sent.filter((s) => s.action === 'start').length;
  await bot.onEvent({ event: 'member_joined', lobby_id: '858', data: { uid: 11, team: 1, ready: true } });
  await bot.onEvent({ event: 'member_joined', lobby_id: '858', data: { uid: 22, team: 2, ready: false } });
  await tick();
  assert.equal(starts(), 0);
  // Both ready: started a moment later.
  await bot.onEvent({ event: 'member_updated', lobby_id: '858', data: { uid: 22, ready: true } });
  release();
  await tick(); await tick();
  assert.equal(starts(), 1);
  // Already running by then: nothing more.
  repo.lobbies[0].status = 'waiting';
  repo.lobbies[0].session = null;
  await bot.onEvent({ event: 'member_updated', lobby_id: '858', data: { uid: 11, ready: true } });
  repo.lobbies[0].status = 'in_match';
  release();
  await tick(); await tick();
  assert.equal(starts(), 1);

  // A forced start: that many minutes after the lobby opens and after each battle.
  repo.presets.t3 = { start_minutes: 5 };
  const timers = [];
  const socket3 = fakeSocket({ create: { lobby_id: '860', invites: [] } });
  const forced = createLobbyBot({ repo, socket: socket3, log: {}, wait: () => new Promise(() => {}), later: (ms, fn) => { timers.push({ ms, fn }); return timers.length; }, cancel: () => {} });
  await forced.create({ tournamentId: 't3', matchId: 5, request: { session_settings: {} }, roster });
  assert.deepEqual(timers.map((t) => t.ms), [300_000]);
  await timers[0].fn();
  await tick(); await tick();
  assert.equal(socket3.sent.filter((s) => s.action === 'start').length, 1);
  const row3 = repo.lobbies.find((l) => l.lobby_id === '860');
  row3.status = 'waiting';
  await forced.onEvent({ event: 'session_finished', lobby_id: '860', data: { session_id: '9', ended_at: 2 } });
  assert.equal(timers.length, 2);
  // Not while a battle runs.
  row3.session = { session_id: '10', ended_at: null };
  await timers[1].fn();
  await tick(); await tick();
  assert.equal(socket3.sent.filter((s) => s.action === 'start').length, 1);
  assert.equal(cleanPreset({ start_minutes: 999 }).start_minutes, START_MINUTES_MAX);
  assert.equal(cleanPreset({ start_minutes: -3 }).start_minutes, 0);

  // Turned off for the event: no start.
  repo.presets.t2 = { auto_start: false };
  const socket2 = fakeSocket({ create: { lobby_id: '859', invites: [] } });
  const off = createLobbyBot({ repo, socket: socket2, log: {}, wait: async () => {} });
  await off.create({ tournamentId: 't2', matchId: 4, request: { session_settings: {} }, roster });
  await off.onEvent({ event: 'member_joined', lobby_id: '859', data: { uid: 11, ready: true } });
  await off.onEvent({ event: 'member_joined', lobby_id: '859', data: { uid: 22, ready: true } });
  await tick(); await tick();
  assert.equal(socket2.sent.filter((s) => s.action === 'start').length, 0);
});

test('lobby bot: the game closing a match lobby before any battle calls the hook; our own close and played lobbies do not', async () => {
  const repo = memoryRepo();
  const abandoned = [];
  const bot = createLobbyBot({ repo, socket: fakeSocket({ create: { lobby_id: '870', invites: [] } }), log: {}, onAbandoned: async (row) => abandoned.push(row.lobby_id) });
  await bot.create({ tournamentId: 't1', matchId: 3, request: {}, roster: {} });
  await bot.onEvent({ event: 'lobby_destroyed', lobby_id: '870' });
  assert.deepEqual(abandoned, ['870']);
  await bot.onEvent({ event: 'lobby_status', lobby_id: '870', data: { status: 'closed' } }); // already closed
  assert.equal(abandoned.length, 1);

  const bot2 = createLobbyBot({ repo, socket: fakeSocket({ create: { lobby_id: '871', invites: [] } }), log: {}, onAbandoned: async (row) => abandoned.push(row.lobby_id) });
  const row = await bot2.create({ tournamentId: 't1', matchId: 4, request: {}, roster: {} });
  await bot2.close(row);
  await bot2.onEvent({ event: 'lobby_destroyed', lobby_id: '871' });
  assert.equal(abandoned.length, 1);

  const bot3 = createLobbyBot({ repo, socket: fakeSocket({ create: { lobby_id: '872', invites: [] } }), log: {}, onAbandoned: async (row) => abandoned.push(row.lobby_id) });
  await bot3.create({ tournamentId: 't1', matchId: 5, request: {}, roster: {} });
  await bot3.onEvent({ event: 'session_started', lobby_id: '872', data: { session_id: '9' } });
  await bot3.onEvent({ event: 'lobby_destroyed', lobby_id: '872' });
  assert.equal(abandoned.length, 1);
});

test('room rules: manual (like the hand-made room) by default, full or the map only per event', async () => {
  const { withRoomRules, roomSettings } = await import('../lib/wtapi/lobby-rules.js');
  const req = createRequest({ event: { name: 'Cup', game_mode: 'rb' }, p1: { wt_uid: '1' }, p2: { wt_uid: '2' }, mission: { mission_url: 'u' }, slotbar: { country_usa: [] } });
  const manual = withRoomRules(req);
  assert.deepEqual(Object.keys(manual.session_settings).sort(), ['difficulty', 'is_limited_ammo', 'is_limited_fuel', 'keep_dead', 'mission_url', 'slotbar', 'spawn_limit', 'time_limit_minutes']);
  assert.equal(manual.lobby_settings.allow_jip, false);
  const full = withRoomRules(req, 'full');
  assert.equal(full.session_settings.personal_spawn_points, false);
  assert.equal(full.session_settings.allow_empty_teams, true);
  const map = withRoomRules(req, 'map');
  assert.deepEqual(Object.keys(map.session_settings).sort(), ['difficulty', 'is_limited_ammo', 'is_limited_fuel', 'mission_url', 'slotbar']);
  assert.equal(map.lobby_settings.allow_jip, undefined);
  assert.deepEqual(roomSettings('nope'), { spawn_limit: -2, keep_dead: true, time_limit_minutes: 360 });
  assert.equal(cleanPreset({ room_rules: 'full' }).room_rules, 'full');
  assert.equal(cleanPreset({ room_rules: 'x' }).room_rules, 'manual');

  // The bot opens with the event's rules, and a vehicle change keeps them.
  const repo = memoryRepo();
  repo.presets.t9 = { room_rules: 'map' };
  const socket = fakeSocket({ create: { lobby_id: '990', invites: [] } });
  const bot = createLobbyBot({ repo, socket, log: {} });
  const row = await bot.create({ tournamentId: 't9', matchId: 1, request: req, roster: {} });
  assert.equal(socket.sent[0].data.session_settings.spawn_limit, undefined);
  await bot.setVehicle(row, { name: 'X' }, { country_usa: [] });
  assert.deepEqual(Object.keys(socket.sent.at(-1).data.session_settings), ['slotbar', 'is_limited_ammo', 'is_limited_fuel']);
});

test('limited ammunition and fuel: on by default, off when the event unticks them, on create and on a vehicle change', async () => {
  const { withRoomRules } = await import('../lib/wtapi/lobby-rules.js');
  const req = createRequest({ event: { name: 'Cup', game_mode: 'ab' }, p1: { wt_uid: '1' }, p2: { wt_uid: '2' }, mission: { mission_url: 'u' } });
  assert.equal(withRoomRules(req).session_settings.is_limited_ammo, true);
  assert.equal(withRoomRules(req).session_settings.is_limited_fuel, true);
  const off = withRoomRules(req, 'map', { limitedAmmo: false, limitedFuel: false }).session_settings;
  assert.equal(off.is_limited_ammo, false);
  assert.equal(off.is_limited_fuel, false);
  assert.deepEqual([cleanPreset({}).limited_ammo, cleanPreset({}).limited_fuel], [true, true]);
  assert.deepEqual([cleanPreset({ limited_ammo: false }).limited_ammo, cleanPreset({ limited_fuel: false }).limited_fuel], [false, false]);

  const repo = memoryRepo();
  repo.presets.t9 = { limited_fuel: false };
  const socket = fakeSocket({ create: { lobby_id: '991', invites: [] } });
  const bot = createLobbyBot({ repo, socket, log: {} });
  const row = await bot.create({ tournamentId: 't9', matchId: 1, request: req, roster: {} });
  assert.equal(socket.sent[0].data.session_settings.is_limited_ammo, true);
  assert.equal(socket.sent[0].data.session_settings.is_limited_fuel, false);
  assert.equal(socket.sent[0].data.session_settings.spawn_limit, -2);
  await bot.setVehicle(row, { name: 'X' }, { country_usa: [] });
  assert.equal(socket.sent.at(-1).data.session_settings.is_limited_ammo, true);
  assert.equal(socket.sent.at(-1).data.session_settings.is_limited_fuel, false);
});

test('routes: binding by code and opening a lobby', async () => {
  const repo = memoryRepo();
  const sentCodes = [];
  const wtapi = {
    enabled: true,
    async search() { return { 77: 'NewGuy', 11: 'Ace' }; },
    async sendCode(uid) { sentCodes.push(uid); return { code: '654321', uid, nick: 'NewGuy' }; },
  };
  const socket = fakeSocket({ create: (o) => ({ lobby_id: '900', invites: o.data.team_a.map((u) => ({ uid: u.digits, ok: true })) }) });
  const lobbyBot = createLobbyBot({ repo, socket, log: {} });
  const db = {
    query: async (sql) => {
      if (/FROM axsuck\.matches/.test(sql)) return { rows: [{ id: 3, tournament_id: 't1', status: 'pending', player1_id: 'A', player2_id: 'B' }] };
      if (/FROM axsuck\.tournaments/.test(sql)) return { rows: [{ id: 't1', name: 'Cup', game_mode: 'rb' }] };
      if (/FROM axsuck\.missions/.test(sql)) return { rows: [{ id: 'joust' }] };
      return { rows: [] };
    },
  };
  const { inject } = await buildRoutes([(f) => wtapiRoutes(f, { repo, wtapi, lobbyBot })], db);
  const me = { 'x-player-id': 'C' };

  // Someone else's account: refused.
  assert.equal((await inject({ method: 'POST', url: '/players/C/wt-account/code', headers: me, body: { nick: 'Ace' } })).statusCode, 409);
  assert.equal((await inject({ method: 'POST', url: '/players/C/wt-account/code', headers: me, body: { uid: '11' } })).statusCode, 409);
  assert.equal((await inject({ method: 'POST', url: '/players/C/wt-account/code', headers: me, body: { uid: '7a' } })).statusCode, 400);
  assert.equal(sentCodes.length, 0);
  // The page sends the numeric UID; the nick comes back from WTApi.
  const sent = await inject({ method: 'POST', url: '/players/C/wt-account/code', headers: me, body: { uid: '77' } });
  assert.equal(sent.payload.data.nick, 'NewGuy');
  assert.equal(sent.payload.data.uid, '77');
  assert.equal(sentCodes.length, 1);
  // A second code within a minute is refused.
  assert.notEqual((await inject({ method: 'POST', url: '/players/C/wt-account/code', headers: me, body: { nick: 'NewGuy' } })).statusCode, 200);
  assert.equal((await inject({ method: 'POST', url: '/players/C/wt-account/verify', headers: me, body: { code: '000000' } })).statusCode, 400);
  const ok = await inject({ method: 'POST', url: '/players/C/wt-account/verify', headers: me, body: { code: '654321' } });
  assert.equal(ok.statusCode, 200);
  assert.equal(repo.players.C.wt_uid, '77');
  assert.equal(hashCode('C', ' 1 '), hashCode('C', '1'));

  // The console's lobby defaults: admins only; a nick is looked up once.
  const presetUrl = '/tournaments/t1/lobby-preset';
  const preset = { mission_id: 'joust', give_vehicle: false, spectators: [{ nick: 'Ace' }, { uid: '55', name: 'Caster' }, { uid: '55' }] };
  assert.equal((await inject({ method: 'PUT', url: presetUrl, headers: me, body: preset })).statusCode, 401);
  assert.equal((await inject({ method: 'PUT', url: '/tournaments/nope/lobby-preset', headers: ADMIN, body: preset })).statusCode, 404);
  assert.equal((await inject({ method: 'PUT', url: presetUrl, headers: ADMIN, body: { spectators: [{ uid: 'x' }] } })).statusCode, 400);
  const saved = await inject({ method: 'PUT', url: presetUrl, headers: ADMIN, body: preset });
  assert.equal(saved.statusCode, 200, saved.error?.message);
  assert.deepEqual(saved.payload.data, {
    mission_id: 'joust', mission_custom: '', spectate: false, give_vehicle: false, auto_score: true, auto_start: true, start_minutes: 0, room_rules: 'manual', limited_ammo: true, limited_fuel: true,
    spectators: [{ uid: '11', name: 'Ace', player_id: 'A' }, { uid: '55', name: 'Caster', player_id: null }],
  });
  const listed = await inject({ method: 'GET', url: '/tournaments/t1/lobbies' });
  assert.equal(listed.payload.meta.preset.mission_id, 'joust');

  // Opening a lobby: admins only, with a map.
  const url = '/tournaments/t1/matches/3/lobby';
  assert.equal((await inject({ method: 'POST', url, headers: me, body: { mission_id: 'joust' } })).statusCode, 401);
  assert.equal((await inject({ method: 'POST', url, headers: ADMIN, body: {} })).statusCode, 400);
  const opened = await inject({ method: 'POST', url, headers: { ...ADMIN, host: 'site.test' }, body: { mission_id: 'joust' } });
  assert.equal(opened.statusCode, 200, opened.error?.message);
  assert.equal(opened.payload.data.lobby_id, '900');
  const create = socket.sent.find((s) => s.action === 'create');
  assert.equal(create.data.session_settings.mission_url, 'http://site.test/api/missions/joust.blk');
  assert.equal(create.data.session_settings.difficulty, 'realistic');
  // The preset's spectators watch (Ace plays this match, so not as a spectator).
  assert.deepEqual(create.data.spectators.map((u) => u.digits), ['55']);
  assert.deepEqual(repo.lobbies[0].roster['55'], { player_id: null, team: 0, spectator: true, name: 'Caster' });
  // One open lobby per match.
  assert.equal((await inject({ method: 'POST', url, headers: ADMIN, body: { mission_id: 'joust' } })).statusCode, 409);
  const started = await inject({ method: 'POST', url: '/tournaments/t1/lobbies/1/start', headers: ADMIN });
  assert.equal(started.statusCode, 200);
  assert.equal((await inject({ method: 'POST', url: '/tournaments/t1/lobbies/1/chat', headers: ADMIN, body: { text: ' ' } })).statusCode, 400);
});

test('the drawn vehicle goes to both players through the slotbar', async () => {
  const { countryOf, drawnVehicle, slotbarFor } = await import('../lib/wtapi/match-vehicle.js');
  assert.equal(countryOf('Germany'), 'country_germany');
  assert.equal(countryOf('Great Britain'), 'country_britain');
  assert.equal(countryOf('Atlantis'), null);
  const setup = {
    event: { vehicle_pool: 'prop', game_mode: 'rb', vehicle_template: 'p1' },
    templates: [{ id: 'p1', event_type: 'prop', vehicles: [
      { name: 'Bf 109 F-4', group: 'Bf 109', nation: 'Germany', wiki: 'bf-109f-4' },
      { name: 'Spitfire', group: 'Spit', nation: 'Britain' },
    ] }],
  };
  const done = (vehicle) => ({ banpick: { state: { phase: 'done', group: 'Bf 109', vehicle } } });
  const v = drawnVehicle(done('Bf 109 F-4'), setup, { names: {} });
  assert.deepEqual(v, { name: 'Bf 109 F-4', unit: 'bf-109f-4', nation: 'Germany', br: null, premium: false });
  // A premium (pack, gift, event) vehicle: the lobby can't give it, players use their own lineups.
  const prem = drawnVehicle(done('Bf 109 F-4'), setup, { names: {}, premium: ['bf-109f-4'] });
  assert.equal(prem.premium, true);
  assert.equal(slotbarFor(prem), null);
  // One slot (several copies made the vehicle unavailable after a death).
  const bar = slotbarFor(v).country_germany;
  assert.equal(bar.length, 1);
  assert.ok(bar.every((s) => s.unit === 'bf-109f-4' && s.crew === 100 && s.qualification === 2 && s.all_mods && s.all_weapons));
  assert.equal(drawnVehicle({ banpick: { state: { phase: 'drawVehicle', vehicle: 'Bf 109 F-4' } } }, setup), null);
  assert.equal(drawnVehicle(done('Spitfire'), setup, { names: {} }), null); // no unit id
  assert.equal(drawnVehicle({}, setup), null);
  const req = createRequest({ event: {}, p1: { wt_uid: '1' }, p2: { wt_uid: '2' }, mission: { mission_name: 'm' }, slotbar: slotbarFor(v) });
  assert.equal(req.session_settings.slotbar.country_germany[0].unit, 'bf-109f-4');
  assert.equal(req.session_settings.custom_rules, undefined);
});

// ---- replays and spectators

/** A tiny protobuf writer for test frames: fields [[number, value]], value a number (varint), string, bytes or nested fields. */
function pb(fields) {
  const parts = [];
  const varint = (n) => {
    const out = [];
    let v = BigInt(n);
    do {
      let byte = Number(v & 0x7fn);
      v >>= 7n;
      if (v) byte |= 0x80;
      out.push(byte);
    } while (v);
    return out;
  };
  for (const [n, v] of fields) {
    if (typeof v === 'number' || typeof v === 'boolean') parts.push(...varint((n << 3) | 0), ...varint(Number(v)));
    else {
      const bytes = typeof v === 'string' ? [...Buffer.from(v)] : Array.isArray(v) ? [...pb(v)] : [...v];
      parts.push(...varint((n << 3) | 2), ...varint(bytes.length), ...bytes);
    }
  }
  return Uint8Array.from(parts);
}

const player = (uid, name, team, kills, deaths, unit) => [[1, 0], [2, uid], [3, name], [5, team], [7, kills], [10, deaths], [12, kills * 100],
  [16, [[1, true], [2, unit], [3, unit.toUpperCase()]]], [16, [[1, false], [2, 'spare']]]];
const light = (id) => [[1, id], [4, 'Joust'], [7, 312], [13, 2], [14, 1], [18, 'completed'],
  [23, player('11', 'Ace', 1, 1, 3, 'bf-109f-4')], [23, player('22', 'Bob', 2, 3, 1, 'bf-109f-4')]];
const frame = (body, kind = 'full', schema = 3) => zlib.zstdCompressSync(pb([[1, schema], [2, kind], [3, body]]));

test('replay frames: the header of a full or light replay, other schemas left alone', async () => {
  const { decodeReplayFrame, battleResult } = await import('../lib/wtapi/replay-frame.js');
  const full = decodeReplayFrame(frame(pb([[1, light('77')], [2, 100], [6, [[1, '11']]]])));
  assert.equal(full.light.session_id, '77');
  assert.equal(full.light.winner_team, 2);
  const r = battleResult(full.light);
  assert.equal(r.winner_team, 2);
  assert.equal(r.mission, 'Joust');
  assert.deepEqual(r.players.map((p) => [p.uid, p.team, p.air_kills, p.deaths, p.units]), [['11', 1, 1, 3, ['BF-109F-4']], ['22', 2, 3, 1, ['BF-109F-4']]]);
  assert.equal(decodeReplayFrame(frame(pb(light('78')), 'light')).light.session_id, '78');
  assert.equal(decodeReplayFrame(frame(pb(light('79')), 'light', 4)).light, null);
  assert.throws(() => decodeReplayFrame(Buffer.from('nope')));
  const draw = battleResult(decodeReplayFrame(frame(pb([[1, '80'], [12, true]]), 'light')).light);
  assert.equal(draw.winner_team, 0);
  assert.equal(draw.draw, true);
});

test('lobby bot: battles are kept and the replay fills in who won', async () => {
  const repo = memoryRepo();
  repo.lobbyBySession = async (sid) => repo.lobbies.find((l) => l.session?.session_id === sid || (l.results || []).some((b) => b.session_id === sid)) || null;
  const socket = fakeSocket({ create: { lobby_id: '858', invites: [] } });
  const bot = createLobbyBot({ repo, socket, log: {} });
  await bot.create({ tournamentId: 't1', matchId: 3, request: {}, roster: {} });
  await bot.onEvent({ event: 'session_started', lobby_id: '858', data: { session_id: '77', started_at: 's' } });
  await bot.onEvent({ event: 'session_finished', lobby_id: '858', data: { session_id: '77', started_at: 's', ended_at: 'e', end_reason: 'session_finished' } });
  socket.emit('replay', frame(pb([[1, light('77')]])));
  await new Promise((r) => setTimeout(r, 10));
  const [battle] = repo.lobbies[0].results;
  assert.equal(battle.ended_at, 'e');
  assert.equal(battle.result.winner_team, 2);
  // A second battle in the same lobby is added after it.
  await bot.onEvent({ event: 'session_started', lobby_id: '858', data: { session_id: '78', started_at: 's2' } });
  assert.deepEqual(repo.lobbies[0].results.map((b) => b.session_id), ['77', '78']);
  // Someone else's battle: ignored.
  assert.equal(await bot.onReplay(frame(pb(light('99')), 'light')), null);
});

test('lobby replays: the frame goes with the match as a wtapi replay, scoreboard, winner and kills', async () => {
  const { decodeReplayFrame } = await import('../lib/wtapi/replay-frame.js');
  const { attachLobbyReplay, lobbyReplaySummary } = await import('../lib/wtapi/lobby-replay.js');
  const kill = (by, victim, ms, crashed = false) => [[1, by], [2, 'bf-109f-4'], [6, 'MG 151'], [7, victim], [8, 'bf-109f-4'], ...(crashed ? [[11, true]] : []), [12, ms]];
  const raw = frame(pb([[1, [...light('77'), [8, 'levels/avg_egypt_sinai.bin']]], [6, kill('22', '11', 61500)], [6, kill('0', '22', 9000, true)]]));
  const decoded = decodeReplayFrame(raw);
  const s = lobbyReplaySummary(decoded);
  assert.equal(s.kind, 'wtapi');
  assert.equal(s.sessionId, '77');
  assert.equal(s.level, 'avg_egypt_sinai');
  assert.equal(s.winner, 2);
  assert.equal(s.duration, 312);
  assert.deepEqual(s.teams.map((t) => [t.team, t.players[0].name, t.totals.kills]), [[1, 'Ace', 1], [2, 'Bob', 3]]);
  assert.deepEqual(s.teams[0].players[0].vehicles[0], { unit: 'bf-109f-4', type: null, main: true });
  assert.deepEqual(s.kills.map((k) => [k.time, k.killer?.name ?? null, k.victim.name, k.weapon]), [[9, null, 'Bob', 'MG 151'], [61.5, 'Bob', 'Ace', 'MG 151']]);

  const saved = [];
  let synced = null;
  const repo = { async save(r) { saved.push(r); return { id: 1, ...r }; }, async syncTiming(id) { synced = id; } };
  await attachLobbyReplay(null, { tournament_id: 't1', match_id: 3 }, decoded, raw, { repo });
  assert.equal(saved[0].kind, 'wtapi');
  assert.equal(saved[0].matchId, 3);
  assert.ok(Buffer.isBuffer(saved[0].frame) && saved[0].frame.length === raw.length);
  assert.equal(synced, 3);
  // Practice lobbies (no match) keep nothing.
  assert.equal(await attachLobbyReplay(null, { tournament_id: 't1', match_id: null }, decoded, raw, { repo }), null);

  // The lobby bot hands each replay over.
  const lobbies = memoryRepo();
  lobbies.lobbyBySession = async (sid) => lobbies.lobbies.find((l) => (l.results || []).some((b) => b.session_id === sid)) || null;
  const kept = [];
  const bot = createLobbyBot({ repo: lobbies, socket: fakeSocket({ create: { lobby_id: '880', invites: [] } }), log: {}, keepReplay: async (row, d, f) => kept.push([row.match_id, d.light.session_id, f.length]) });
  await bot.create({ tournamentId: 't1', matchId: 3, request: {}, roster: {} });
  await bot.onEvent({ event: 'session_started', lobby_id: '880', data: { session_id: '77' } });
  await bot.onReplay(raw);
  assert.deepEqual(kept, [[3, '77', raw.length]]);
});

test('routes: inviting a spectator by nick, UID or the admin own account', async () => {
  const repo = memoryRepo();
  const wtapi = { enabled: true, async search() { return { 55: 'Caster' }; } };
  const socket = fakeSocket({ create: { lobby_id: '900', invites: [] }, invite: (o) => (o.data.uid.digits === '66' ? Promise.reject(Object.assign(new Error('offline'), { remote: true })) : { ok: true }) });
  const lobbyBot = createLobbyBot({ repo, socket, log: {} });
  await lobbyBot.create({ tournamentId: 't1', matchId: 3, request: {}, roster: { 11: { player_id: 'A', team: 1 }, 22: { player_id: 'B', team: 2 } } });
  const { inject } = await buildRoutes([(f) => wtapiRoutes(f, { repo, wtapi, lobbyBot })], { query: async () => ({ rows: [] }) });
  const url = '/tournaments/t1/lobbies/1/spectator';
  assert.equal((await inject({ method: 'POST', url, headers: { 'x-player-id': 'C' }, body: { nick: 'Caster' } })).statusCode, 401);
  const byNick = await inject({ method: 'POST', url, headers: ADMIN, body: { nick: 'Caster' } });
  assert.equal(byNick.statusCode, 200, byNick.error?.message);
  assert.deepEqual(byNick.payload.data.roster['55'], { player_id: null, team: 0, spectator: true, name: 'Caster' });
  const sent = socket.sent.find((s) => s.action === 'invite');
  assert.equal(sent.data.spectator, true);
  assert.equal(sent.data.team, 0);
  // A player of the match can't be made a spectator.
  assert.equal((await inject({ method: 'POST', url, headers: ADMIN, body: { uid: '11' } })).statusCode, 409);
  assert.equal((await inject({ method: 'POST', url, headers: ADMIN, body: { uid: 'abc' } })).statusCode, 400);
  // A refused invite is shown, not an error.
  const failed = await inject({ method: 'POST', url, headers: ADMIN, body: { uid: '66' } });
  assert.equal(failed.statusCode, 200);
  assert.deepEqual(failed.payload.data.invites.at(-1), { uid: '66', ok: false, error: 'offline' });
  // The admin's own account (player C has none yet).
  assert.equal((await inject({ method: 'POST', url, headers: { ...ADMIN, 'x-player-id': 'C' }, body: { me: true } })).statusCode, 400);
  repo.players.C.wt_uid = '33';
  const mine = await inject({ method: 'POST', url, headers: { ...ADMIN, 'x-player-id': 'C' }, body: { me: true } });
  assert.equal(mine.payload.data.roster['33'].player_id, 'C');
  // The settings WTApi holds, to check what the game got.
  socket.sent.length = 0;
  const replies = { state: { status: 'waiting', members: [], settings: { session_settings: { spawn_limit: -2 } } } };
  const prev = socket.send;
  socket.send = async (action, o) => (action === 'state' ? replies.state : prev(action, o));
  const read = await inject({ method: 'POST', url: '/tournaments/t1/lobbies/1/settings', headers: ADMIN, body: {} });
  assert.equal(read.statusCode, 200);
  assert.equal(read.payload.meta.settings.session_settings.spawn_limit, -2);
});

test('routes: whether players are online, by their game UID, cached', async () => {
  const repo = memoryRepo();
  repo.players.D = { id: 'D', wt_uid: null, statshark_id: '44' };
  const asked = [];
  const wtapi = { enabled: true, async online(uids) { asked.push(uids); return Object.fromEntries(uids.map((u) => [u, u === '11'])); } };
  const lobbyBot = createLobbyBot({ repo, socket: fakeSocket({}), log: {} });
  const { inject } = await buildRoutes([(f) => wtapiRoutes(f, { repo, wtapi, lobbyBot })], { query: async () => ({ rows: [] }) });
  const url = '/tournaments/t1/online';
  const query = { players: 'A,B,C,D' };
  assert.equal((await inject({ method: 'GET', url, query, headers: { 'x-player-id': 'A' } })).statusCode, 401);
  const r = await inject({ method: 'GET', url, query, headers: ADMIN });
  assert.equal(r.statusCode, 200, r.error?.message);
  // C has no UID; D's Statshark ID stands in for it.
  assert.deepEqual(r.payload.data, { A: true, B: false, C: null, D: false });
  assert.deepEqual(asked, [['11', '22', '44']]);
  await inject({ method: 'GET', url, query, headers: ADMIN });
  assert.equal(asked.length, 1, 'asked again within 30 s: cached');
  const many = Array.from({ length: 65 }, (_, i) => `p${i}`).join(',');
  assert.equal((await inject({ method: 'GET', url, query: { players: many }, headers: ADMIN })).statusCode, 400);
});

test('the WTApi client asks /v1/game/online in batches of at most 10', async () => {
  const { createWtApi } = await import('../lib/wtapi/http.js');
  const calls = [];
  const api = createWtApi({
    config: { key: 'k', base: 'https://x', enabled: true },
    fetch: async (url, o) => { calls.push([url, JSON.parse(o.body)]); return { ok: true, status: 200, json: async () => ({ 1: true, 2: false }) }; },
  });
  assert.deepEqual(await api.online(['1', '2', '3']), { 1: true, 2: false, 3: null });
  assert.equal(calls[0][0], 'https://x/v1/game/online');
  assert.deepEqual(calls[0][1], ['1', '2', '3']);
  assert.equal((await api.online(Array.from({ length: 12 }, (_, i) => String(i)))) && calls[1][1].length, 10);
});

test('the score a battle gives: rounds won are the opponent deaths, players found by UID', async () => {
  const { battleScore } = await import('../lib/wtapi/lobby-rules.js');
  const match = { player1_id: 'A', player2_id: 'B' };
  const row = { roster: { 11: { player_id: 'A', team: 1 }, 22: { player_id: 'B', team: 2 }, 33: { player_id: 'C', team: 0, spectator: true } } };
  const players = (aTeam, aDeaths, bDeaths) => [{ uid: '11', team: aTeam, deaths: aDeaths }, { uid: '22', team: 3 - aTeam, deaths: bDeaths }, { uid: '33', team: 2, deaths: 0 }];
  // B won 2 : 1 (A died twice, B once).
  assert.deepEqual(battleScore(match, row, { winner_team: 2, players: players(1, 2, 1) }), { score1: 1, score2: 2 });
  // A switched to team 2 and won without dying.
  assert.deepEqual(battleScore(match, row, { winner_team: 2, players: players(2, 0, 2) }), { score1: 2, score2: 0 });
  // The winner always ends ahead (e.g. the loser crashed on its own).
  assert.deepEqual(battleScore(match, row, { winner_team: 1, players: players(1, 1, 0) }), { score1: 2, score2: 1 });
  assert.equal(battleScore(match, row, { winner_team: 0, draw: true, players: players(1, 1, 1) }), null);
  assert.equal(battleScore(match, row, { winner_team: 1, players: [{ uid: '11', team: 1, deaths: 0 }] }), null, 'B missing');
  assert.equal(battleScore(match, row, { winner_team: 1, players: [{ uid: '11', team: 2 }, { uid: '22', team: 2 }] }), null, 'same team');
});

test('a battle result becomes the lobby bot score report, when the event wants it', async () => {
  const { reportBattle } = await import('../lib/wtapi/auto-score.js');
  const { LOBBY_BOT_REPORTER, reportIsFor } = await import('@potato-cup/shared/reporters.js');
  const { canConfirm, canDispute, playerReport } = await import('../lib/match-reports.js');
  const row = { tournament_id: 't1', match_id: 3, roster: { 11: { player_id: 'A', team: 1 }, 22: { player_id: 'B', team: 2 } } };
  const result = { winner_team: 1, players: [{ uid: '11', team: 1, deaths: 0 }, { uid: '22', team: 2, deaths: 2 }] };
  let match = { id: 3, status: 'pending', player1_id: 'A', player2_id: 'B', pending_report: null };
  let preset = {};
  const sent = [];
  const deps = {
    repo: { preset: async () => preset },
    matches: { getById: async () => match },
    submit: async (f, tid, m, by, report) => { sent.push([tid, m.id, by, report]); return { report: 'pending' }; },
    ladder: async () => false,
  };
  assert.deepEqual(await reportBattle({}, row, result, deps), { report: 'pending' });
  assert.deepEqual(sent[0], ['t1', 3, LOBBY_BOT_REPORTER, { kind: 'score', score1: 2, score2: 0 }]);
  // Not when the console turned it off, a player already reported, or the match is over.
  preset = { auto_score: false };
  assert.equal(await reportBattle({}, row, result, deps), null);
  preset = {};
  match = { ...match, pending_report: { kind: 'score', by: 'B' } };
  assert.equal(await reportBattle({}, row, result, deps), null);
  match = { ...match, pending_report: null, status: 'completed' };
  assert.equal(await reportBattle({}, row, result, deps), null);
  assert.equal(sent.length, 1);

  // A ladder match: the result counts at once (settled by the system), over a player's waiting report.
  const applied = [];
  let afters = 0;
  const ladderDeps = {
    ...deps,
    ladder: async () => true,
    apply: async (db, tid, id, report, settledBy) => { applied.push([tid, id, report.score1, report.score2, report.by, settledBy]); return { match: { id } }; },
    after: async () => { afters += 1; },
  };
  match = { ...match, status: 'pending', pending_report: { kind: 'score', by: 'B', score1: 0, score2: 2 } };
  assert.equal((await reportBattle({}, row, result, ladderDeps)).report, 'recorded');
  assert.deepEqual(applied, [['t1', 3, 2, 0, LOBBY_BOT_REPORTER, 'system']]);
  assert.equal(afters, 1);
  assert.equal(sent.length, 1, 'no report to confirm');

  // Either player confirms or disputes the bot's score; the same score from a player confirms it.
  const m = { player1_id: 'A', player2_id: 'B', pending_report: { kind: 'score', score1: 2, score2: 0, by: LOBBY_BOT_REPORTER, disputed: false } };
  assert.ok(canConfirm(m, 'A') && canConfirm(m, 'B') && canDispute(m, 'B'));
  assert.ok(!canConfirm(m, 'C'));
  assert.equal(playerReport(m, 'B', { kind: 'score', score1: 2, score2: 0 }).action, 'confirm');
  assert.equal(playerReport(m, 'B', { kind: 'score', score1: 1, score2: 2 }).action, 'dispute');
  assert.ok(reportIsFor(m, 'A', 'B') && !reportIsFor(m, 'A', 'A'));
});

test('lobby bot: each battle result goes to onBattle', async () => {
  const repo = memoryRepo();
  repo.lobbyBySession = async (sid) => repo.lobbies.find((l) => l.session?.session_id === sid || (l.results || []).some((b) => b.session_id === sid)) || null;
  const socket = fakeSocket({ create: { lobby_id: '858', invites: [] } });
  const seen = [];
  const bot = createLobbyBot({ repo, socket, log: {}, onBattle: async (row, result) => { seen.push([row.match_id, result.winner_team]); throw new Error('ignored'); } });
  await bot.create({ tournamentId: 't1', matchId: 3, request: {}, roster: {} });
  await bot.onEvent({ event: 'session_started', lobby_id: '858', data: { session_id: '77', started_at: 's' } });
  const next = await bot.onReplay(frame(pb([[1, light('77')]])));
  assert.deepEqual(seen, [[3, 2]]);
  assert.equal(next.results[0].result.winner_team, 2, 'saved even when onBattle fails');
});
