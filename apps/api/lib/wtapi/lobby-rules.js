// Pure rules of the match lobbies (lib/wtapi/lobby-bot.js): when a match
// can get a lobby, the create command for it, and how a lobby event
// changes what we keep of the lobby (axsuck.match_lobbies, migration 067).

import { Uid } from './lobby-socket.js';

export const DIFFICULTY = { ab: 'arcade', rb: 'realistic', sb: 'hardcore' };
// A waiting lobby closes after this long with nobody in it / with players
// who aren't ready (WTApi's limits: 600 and 900 seconds).
export const EMPTY_TIMEOUT_S = 600;
export const READINESS_TIMEOUT_S = 900;
export const NAME_MAX = 40;
// Respawns: a player who is shot down comes back in the same aircraft
// (rounds of a duel map), as often as needed, at once and for free. The
// game's lobby default allows one deployment per slot.
export const RESPAWN = {
  spawn_limit: -2,
  reuse_vehicle_slots: true,
  allow_backups: true,
  vehicle_cooldown_enabled: false,
  paid_respawns: false,
  reset_crew_skills_on_respawn: false,
  // A respawn costs spawn points in realistic battles; in a duel nobody
  // earns enough for a second plane, so deploying is free.
  personal_spawn_points: false,
  shared_spawn_points: false,
  // As the admins set it when they open the room by hand (Keep destroyed units).
  keep_dead: true,
};

// The rest of a room as the admins open it by hand (their settings screen,
// 2026-12-19), where the duel maps' rounds work. The bot's lobby showed
// "Maximum battle time 0m" and "Join in progress Yes" instead, and there
// the player shot down never got a spawn point again (a duel map's round
// ends when the survivor captures the battle area; our guess is that it
// never did with 0m).
export const ROOM = {
  time_limit_minutes: 360,
  allow_empty_teams: true,
  has_team_designation: true,
};

// Forced start (lobby_preset.start_minutes): the bot starts the battle that
// many minutes after the lobby opens / the last battle ends, with whoever is
// ready (lobby-bot.js). 0 = only when both players are ready. A waiting
// lobby with players closes after READINESS_TIMEOUT_S (900 s), so later than
// 15 minutes never comes.
export const START_MINUTES_MAX = 15;

// How much the bot adds to the mission's own rules (lobby_preset.room_rules):
//   manual  as the admins' hand-made room that works: unlimited respawns,
//           keep destroyed units, 6 h battle time, no join in progress
//   full    everything above in RESPAWN and ROOM (the respawn hunt of
//           2026-12-19, before the mission's own round logic was fixed)
//   map     nothing: the mission's settings only
// 2026-12-20: with `full`, bot rooms on the fixed Sinai Bo5 got stuck before
// the first round (time slowed, no countdown) while hand-made rooms didn't.
export const ROOM_RULES = ['manual', 'full', 'map'];
const MANUAL = { spawn_limit: -2, keep_dead: true, time_limit_minutes: 360 };
const ADDED = [...new Set([...Object.keys(RESPAWN), ...Object.keys(ROOM)])];

/** The bot's session settings for `rules`. */
export function roomSettings(rules = 'manual') {
  if (rules === 'full') return { ...ROOM, ...RESPAWN };
  if (rules === 'map') return {};
  return { ...MANUAL };
}

// Limited ammunition and fuel (lobby_preset.limited_ammo / limited_fuel, on
// by default since 2026-12-26, the admins asked for it): no ammo refill in
// the air and fuel runs out. Sent as false when the console unticks them.
// Lux_ (WTApi) warned that some settings can block the given vehicle's slot:
// if that comes back, untick these first.
const SUPPLY_KEYS = ['is_limited_ammo', 'is_limited_fuel'];

/**
 * A create / settings request with only the rules `rules` allows (slotbar,
 * mission and difficulty stay), plus limited ammunition / fuel.
 */
export function withRoomRules(request, rules = 'manual', { limitedAmmo = true, limitedFuel = true } = {}) {
  if (!request?.session_settings) return request;
  const session = Object.fromEntries(Object.entries(request.session_settings).filter(([k]) => !ADDED.includes(k) && !SUPPLY_KEYS.includes(k)));
  const lobby = request.lobby_settings ? { ...request.lobby_settings } : null;
  if (lobby && rules === 'map') delete lobby.allow_jip;
  return { ...request, ...(lobby ? { lobby_settings: lobby } : {}), session_settings: { ...session, ...roomSettings(rules), is_limited_ammo: limitedAmmo !== false, is_limited_fuel: limitedFuel !== false } };
}

/** The respawn rules plus, with one, the slotbar. */
export function spawnSettings(slotbar = null) {
  return { ...RESPAWN, ...(slotbar ? { slotbar } : {}) };
}
// Lobby statuses after which the lobby is gone.
export const ENDED = new Set(['closing', 'closed', 'failed']);

export const isOpen = (row) => Boolean(row) && !ENDED.has(row.status);

/**
 * The UID to invite: the bound account, else the Statshark ID (Statshark's
 * player id is the game UID; typed by the player, not confirmed).
 */
export const uidOf = (p) => (p?.wt_uid || p?.statshark_id || null);

/** Why this match can't get a lobby now, or null. */
export function lobbyProblem({ match, p1, p2, open }) {
  if (!match || match.status !== 'pending' || !match.player1_id || !match.player2_id) return '这场比赛现在不能开房';
  if (open) return '这场比赛已经有一个房间，先关掉它再开新的';
  const unbound = [!uidOf(p1) && match.player1_id, !uidOf(p2) && match.player2_id].filter(Boolean);
  if (unbound.length) return `${unbound.join('、')} 还没有填写 Statshark ID（游戏 UID）`;
  if (uidOf(p1) === uidOf(p2)) return '两位选手绑定的是同一个游戏账号';
  return null;
}

/** The lobby's name: "Potato Cup · <event>", cut to NAME_MAX. */
export function lobbyName(event) {
  const name = `PC · ${String(event?.name || '').trim()}`.trim();
  return [...name].slice(0, NAME_MAX).join('');
}

/**
 * The mission: { mission_url } (a map of the site, or a link) or
 * { mission_name } (a built-in mission's id). Exactly one.
 */
export function missionOf({ missionId = null, missionUrl = null, missionName = null, host = '' }) {
  if (missionId) return { mission_url: `http://${host}/api/missions/${encodeURIComponent(missionId)}.blk` };
  const url = String(missionUrl || '').trim();
  if (url) {
    if (!/^https?:\/\/\S+$/i.test(url)) return null;
    return { mission_url: url };
  }
  const name = String(missionName || '').trim();
  if (name && /^[\w./-]{1,200}$/.test(name)) return { mission_name: name };
  return null;
}

/** The create command's data: player 1 in team A, player 2 in team B; `slotbar` gives both the drawn vehicle. */
export function createRequest({ event, p1, p2, mission, slotbar = null, spectators = [] }) {
  const difficulty = DIFFICULTY[event?.game_mode] || 'realistic';
  return {
    lobby_settings: {
      name: lobbyName(event),
      empty_timeout_seconds: EMPTY_TIMEOUT_S,
      readiness_timeout_seconds: READINESS_TIMEOUT_S,
      allow_jip: false,
    },
    session_settings: { ...mission, difficulty, ...ROOM, ...spawnSettings(slotbar) },
    team_a: [new Uid(uidOf(p1))],
    team_b: [new Uid(uidOf(p2))],
    spectators: spectators.filter((uid) => uid && uid !== uidOf(p1) && uid !== uidOf(p2)).map((uid) => new Uid(uid)),
  };
}

/** { uid: { player_id, team } } for the lobby's row: whom we invited where. */
export function rosterOf(p1, p2, spectators = []) {
  const out = {};
  for (const [uid, playerId, name] of spectators) if (uid) out[uid] = { player_id: playerId, team: 0, spectator: true, ...(name ? { name } : {}) };
  out[uidOf(p1)] = { player_id: p1.id, team: 1 };
  out[uidOf(p2)] = { player_id: p2.id, team: 2 };
  return out;
}

const MEMBER_KEYS = ['uid', 'name', 'team', 'ready', 'spectator', 'state', 'is_in_session'];

function member(data) {
  const out = {};
  for (const k of MEMBER_KEYS) if (data?.[k] !== undefined) out[k] = data[k];
  out.uid = String(data?.uid ?? '');
  return out;
}

/**
 * What a lobby event changes: { status?, members?, session?, error?,
 * closed? } to write onto the row (`row`: its current status / members /
 * session), or null when it changes nothing.
 */
export function applyLobbyEvent(row, msg) {
  const data = msg?.data || {};
  const members = Array.isArray(row?.members) ? row.members : [];
  switch (msg?.event) {
    case 'lobby_status': {
      const status = String(data.status || '');
      if (!status) return null;
      return { status, ...(status === 'closed' ? { closed: true } : {}) };
    }
    case 'member_joined':
    case 'member_updated': {
      const m = member(data);
      if (!m.uid) return null;
      const i = members.findIndex((x) => x.uid === m.uid);
      const next = i < 0 ? [...members, m] : members.map((x, j) => (j === i ? { ...x, ...m } : x));
      return { members: next };
    }
    case 'member_left':
    case 'member_kicked': {
      const uid = String(data.uid ?? '');
      return { members: members.filter((x) => x.uid !== uid) };
    }
    case 'lobby_destroyed':
      return { status: 'closed', closed: true };
    case 'session_started': {
      const session = { session_id: String(data.session_id ?? ''), started_at: data.started_at ?? null, ended_at: null };
      return { session, ...(session.session_id ? { results: withBattle(row?.results, session.session_id, session) } : {}) };
    }
    case 'session_finished': {
      const session = {
        session_id: String(data.session_id ?? ''),
        started_at: data.started_at ?? null,
        ended_at: data.ended_at ?? null,
        end_reason: data.end_reason ?? null,
      };
      return { session, ...(session.session_id ? { results: withBattle(row?.results, session.session_id, session) } : {}) };
    }
    case 'auto_start_failed':
    case 'lobby_error':
      return { error: String(data.error || msg.event).slice(0, 300) };
    default:
      return null;
  }
}

/**
 * Whether both players of the match (the roster's team 1 and 2, not
 * spectators) are in the waiting lobby and ready with no battle running.
 * The game's timer should start the battle then; if it hasn't a little
 * later (a spectator not ready, say), the bot sends start itself.
 */
export function readyToStart(row) {
  if (!row || row.status !== 'waiting') return false;
  if (row.session && row.session.session_id && !row.session.ended_at) return false;
  const players = Object.entries(row.roster || {}).filter(([, r]) => !r?.spectator && (r?.team === 1 || r?.team === 2));
  if (players.length < 2) return false;
  const members = Array.isArray(row.members) ? row.members : [];
  return players.every(([uid]) => members.some((m) => String(m.uid) === String(uid) && m.ready === true && !m.spectator));
}

/** Battles kept per lobby (the oldest are dropped). */
export const MAX_BATTLES = 30;

/**
 * The lobby's battles with one battle's fields merged in (added at the end
 * when new): [{ session_id, started_at, ended_at, end_reason, result }].
 */
export function withBattle(results, sessionId, patch) {
  const list = Array.isArray(results) ? results : [];
  const id = String(sessionId);
  const i = list.findIndex((b) => String(b.session_id) === id);
  const next = i < 0
    ? [...list, { session_id: id, started_at: null, ended_at: null, end_reason: null, result: null, ...patch }]
    : list.map((b, j) => (j === i ? { ...b, ...patch } : b));
  return next.slice(-MAX_BATTLES);
}

/** The fields of a `state` reply we keep. */
export function fromState(data) {
  const members = Array.isArray(data?.members) ? data.members.map(member).filter((m) => m.uid) : [];
  const status = String(data?.status || '');
  return {
    ...(status ? { status } : {}),
    members,
    session: data?.session || null,
    ...(status === 'closed' ? { closed: true } : {}),
  };
}

// ------------------------------------------------------------ preset

/** Spectators an event's lobby preset can hold. */
export const PRESET_SPECTATORS_MAX = 10;
const CUSTOM_MAX = 500;

/**
 * An event's lobby defaults (tournaments.lobby_preset), cleaned: { mission_id,
 * mission_custom, spectate, give_vehicle, auto_score, auto_start, start_minutes, room_rules, limited_ammo, limited_fuel, spectators: [{ uid, name, player_id }] }.
 * Spectators must already be resolved to UIDs (unknown entries are dropped).
 */
export function cleanPreset(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set();
  const spectators = [];
  for (const s of Array.isArray(p.spectators) ? p.spectators : []) {
    const uid = String(s?.uid ?? '').trim();
    if (!/^[0-9]{1,20}$/.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    spectators.push({ uid, name: s.name ? String(s.name).slice(0, 64) : null, player_id: s.player_id ? String(s.player_id) : null });
    if (spectators.length >= PRESET_SPECTATORS_MAX) break;
  }
  return {
    mission_id: p.mission_id ? String(p.mission_id) : null,
    mission_custom: String(p.mission_custom ?? '').trim().slice(0, CUSTOM_MAX),
    spectate: Boolean(p.spectate),
    give_vehicle: p.give_vehicle !== false,
    auto_score: p.auto_score !== false,
    auto_start: p.auto_start !== false,
    room_rules: ROOM_RULES.includes(p.room_rules) ? p.room_rules : 'manual',
    limited_ammo: p.limited_ammo !== false,
    limited_fuel: p.limited_fuel !== false,
    start_minutes: Math.min(START_MINUTES_MAX, Math.max(0, Math.round(Number(p.start_minutes) || 0))),
    spectators,
  };
}

// ------------------------------------------------------------ score

/**
 * The match score a battle's result (replay-frame.js battleResult) gives:
 * { score1, score2 }, or null when it can't tell (a draw, a player missing
 * from the scoreboard, both on one team). Players are found by their UID in
 * the lobby's roster, so a player who switched teams still counts. Each
 * round of a duel ends with a player shot down, so a player's rounds won are
 * the opponent's deaths; the winner gets at least one more than the loser.
 */
export function battleScore(match, row, result) {
  if (!match || !result || result.draw || !result.winner_team) return null;
  const side = (playerId) => {
    const uids = Object.entries(row?.roster || {}).filter(([, r]) => r.player_id === playerId && !r.spectator).map(([uid]) => uid);
    const p = (result.players || []).find((x) => uids.includes(String(x.uid)));
    return p ? { team: Number(p.team), deaths: Math.max(0, Number(p.deaths) || 0) } : null;
  };
  const a = side(match.player1_id);
  const b = side(match.player2_id);
  if (!a || !b || a.team === b.team) return null;
  if (a.team !== result.winner_team && b.team !== result.winner_team) return null;
  const aWon = a.team === result.winner_team;
  const [won, lost] = aWon ? [a, b] : [b, a];
  const loser = won.deaths;
  const winner = Math.max(lost.deaths, loser + 1);
  return aWon ? { score1: winner, score2: loser } : { score1: loser, score2: winner };
}
