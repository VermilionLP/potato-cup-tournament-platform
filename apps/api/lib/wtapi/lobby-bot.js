// The lobby bot: opens a War Thunder custom lobby for a match through
// WTApi (lib/wtapi/lobby-socket.js), invites the two players into team A
// and team B, and keeps axsuck.match_lobbies up to date from the lobby's
// events (who joined, ready, the battle started / ended) so the match-day
// console shows it live. After each battle WTApi sends its replay as a
// binary frame: the bot reads who won and the scoreboard from it
// (replay-frame.js) into the lobby's `results`, and `onBattle` reports the
// match score from it (auto-score.js). Auto start (the event's console can
// turn it off: lobby_preset.auto_start): once both players are ready the bot
// sends start (readyToStart, a few seconds later), and with a forced start
// (lobby_preset.start_minutes) it sends start that many minutes after the
// lobby opened / the last battle ended. The game's own start timer
// (lobby_settings.match_start_time) is NOT used: tried on 2026-12-20, the
// game then sent only one of two ready players into the battle and the other
// stayed in the lobby, marked ready (no join in progress), so the round never
// began.
//
// Settings (apps/api/.env):
//   WTAPI_KEY      the key, with the ws_custom permission (secret: only in .env)
//   WTAPI_WS_URL   the lobby socket (default wss://wtapi.dev/v1/custom/ws)
//   WTAPI_LOBBIES  off: don't hold the socket (another server holds the key)
// The socket is held only with background jobs on (app.js): one connection
// per key, so the deploy's try-out copy must not take it from production.

import { LobbySocket, Uid } from './lobby-socket.js';
import { applyLobbyEvent, cleanPreset, fromState, isOpen, readyToStart, spawnSettings, withBattle, withRoomRules } from './lobby-rules.js';
import { battleResult, decodeReplayFrame } from './replay-frame.js';
import { wtapiConfig } from './http.js';
import { WtApiRepo } from '../../repositories/wtapi-repo.js';

export const DEFAULT_WS_URL = 'wss://wtapi.dev/v1/custom/ws';

export function lobbyBotConfig(env = process.env) {
  const { key } = wtapiConfig(env);
  return {
    key,
    url: String(env.WTAPI_WS_URL || '').trim() || DEFAULT_WS_URL,
    enabled: Boolean(key) && env.WTAPI_LOBBIES !== 'off',
  };
}

/**
 * @param {{ db: any, repo?: any, log?: any, emit?: (tournamentId: string, matchId: number) => void, socket?: any, config?: any }} opts
 */
export function createLobbyBot({
  db, repo = WtApiRepo(db), log = console, emit = () => {}, onBattle = null, onAbandoned = null, keepReplay = null, socket = null, config = lobbyBotConfig(), decode = decodeReplayFrame,
  startFallbackMs = 3_000, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
  later = (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancel = (t) => clearTimeout(t),
}) {
  const ws = socket || (config.enabled ? new LobbySocket({ url: config.url, key: config.key, log }) : null);

  async function write(row, patch) {
    if (!patch) return row;
    const next = await repo.updateLobby(row.id, patch);
    if (next) emit(next.tournament_id, next.match_id);
    return next;
  }

  async function onEvent(msg) {
    if (!msg?.lobby_id) return;
    const row = await repo.lobbyByLobbyId(msg.lobby_id);
    if (!row) return;
    const wasOpen = isOpen(row);
    const next = await write(row, applyLobbyEvent(row, msg));
    await closedByGame(wasOpen, next);
    if (!isOpen(next)) disarm(next?.lobby_id);
    else if (msg.event === 'session_finished') await armForcedStart(next);
    else if (readyToStart(next) && !watching.has(next.lobby_id)) {
      watching.add(next.lobby_id);
      fallbackStart(next.lobby_id)
        .catch((err) => log.error?.({ err, lobby: next.lobby_id }, 'auto start check failed'))
        .finally(() => watching.delete(next.lobby_id));
    }
  }

  /**
   * The game closed a match's lobby (it was open before this event: our own
   * close() marks the row first). With no battle played the hook calls the
   * match off (app.js: ladder matches).
   */
  async function closedByGame(wasOpen, after) {
    if (!onAbandoned || !wasOpen || !after?.match_id || isOpen(after)) return;
    if (Array.isArray(after.results) && after.results.length) return;
    try {
      await onAbandoned(after);
    } catch (err) {
      log.error?.({ err, lobby: after.lobby_id }, 'handling a lobby closed before any battle failed');
    }
  }

  const autoStartOn = async (tournamentId) => cleanPreset(await repo.preset(tournamentId)).auto_start;

  // Forced starts waiting: lobby id → timer (lost on a restart; the next battle's end sets it again).
  const forced = new Map();
  function disarm(lobbyId) {
    if (lobbyId && forced.has(lobbyId)) {
      cancel(forced.get(lobbyId));
      forced.delete(lobbyId);
    }
  }
  /** With a forced start set for the event: start the lobby's next battle that many minutes from now. */
  async function armForcedStart(row) {
    if (!ws || !row?.lobby_id || !isOpen(row)) return;
    const preset = cleanPreset(await repo.preset(row.tournament_id));
    disarm(row.lobby_id);
    if (!preset.auto_start || !(preset.start_minutes > 0)) return;
    forced.set(row.lobby_id, later(preset.start_minutes * 60_000, () => {
      forced.delete(row.lobby_id);
      forceStart(row.lobby_id).catch((err) => log.warn?.({ err, lobby: row.lobby_id }, 'forced start failed'));
    }));
  }
  async function forceStart(lobbyId) {
    const row = await repo.lobbyByLobbyId(lobbyId);
    if (!ws || !row || row.status !== 'waiting' || (row.session?.session_id && !row.session.ended_at)) return false;
    if (!(await autoStartOn(row.tournament_id))) return false;
    await ws.send('start', { lobbyId });
    log.info?.({ lobby: lobbyId }, 'forced start: the battle started with whoever was ready');
    return true;
  }

  // Lobbies whose start we're waiting on (one wait each).
  const watching = new Set();

  /** Both players are ready: a few seconds later (someone may still change vehicle), start the battle if it still waits. */
  async function fallbackStart(lobbyId) {
    await wait(startFallbackMs);
    const row = await repo.lobbyByLobbyId(lobbyId);
    if (!ws || !readyToStart(row) || !(await autoStartOn(row.tournament_id))) return false;
    try {
      await ws.send('start', { lobbyId: row.lobby_id });
      log.info?.({ lobby: row.lobby_id }, 'both players ready: started by the bot');
      await write(row, { error: null });
      return true;
    } catch (err) {
      log.warn?.({ err, lobby: row.lobby_id }, 'auto start failed');
      await write(row, { error: `自动开始失败：${String(err?.message || err).slice(0, 200)}` });
      return false;
    }
  }

  // A battle's replay: its header says who won. The frame names the battle
  // (session id), not the lobby.
  async function onReplay(data) {
    const frame = decode(data);
    if (!frame.light) {
      log.warn?.({ schema: frame.schema }, 'WTApi replay of an unknown schema version, not read');
      return null;
    }
    const sessionId = frame.light.session_id;
    const row = sessionId ? await repo.lobbyBySession(sessionId) : null;
    if (!row) {
      log.info?.({ session: sessionId }, 'WTApi replay of a battle not in our lobbies');
      return null;
    }
    const result = battleResult(frame.light);
    const next = await write(row, { results: withBattle(row.results, sessionId, { result }) });
    // The whole replay with the match's replays (app.js: lobby-replay.js).
    if (keepReplay) {
      try {
        await keepReplay(next || row, frame, data);
      } catch (err) {
        log.error?.({ err, lobby: row.lobby_id }, 'saving a lobby battle replay failed');
      }
    }
    if (onBattle) {
      try {
        await onBattle(next || row, result);
      } catch (err) {
        log.error?.({ err, lobby: row.lobby_id }, 'reporting a lobby battle score failed');
      }
    }
    return next;
  }

  // After (re)connecting: missed events aren't resent, so read each open lobby again.
  async function resync() {
    for (const row of await repo.openLobbies()) {
      try {
        await closedByGame(isOpen(row), await write(row, fromState(await ws.send('state', { lobbyId: row.lobby_id }))));
      } catch (err) {
        if (err.remote) await closedByGame(isOpen(row), await write(row, { status: 'closed', closed: true, error: String(err.message).slice(0, 300) }));
        else log.warn?.({ err, lobby: row.lobby_id }, 'reading a lobby failed');
      }
    }
  }

  if (ws) {
    ws.on('event', (msg) => onEvent(msg).catch((err) => log.error?.({ err }, 'lobby event failed')));
    ws.on('replay', (data) => onReplay(data).catch((err) => log.error?.({ err }, 'reading a WTApi replay failed')));
    ws.on('open', () => {
      log.info?.('WTApi lobby socket connected');
      resync().catch((err) => log.error?.({ err }, 'lobby resync failed'));
    });
    ws.on('close', (e) => log.warn?.({ code: e?.code, reason: e?.reason }, 'WTApi lobby socket closed'));
  }

  const requireSocket = () => {
    if (!ws) throw Object.assign(new Error('服务器没有开启开房机器人（WTAPI_KEY）'), { code: 'NOT_CONFIGURED' });
    return ws;
  };

  return {
    enabled: Boolean(ws),

    /** Holds the socket (app.js, background jobs on). */
    connect() {
      ws?.start();
    },

    disconnect() {
      ws?.stop();
    },

    status() {
      return { enabled: Boolean(ws), connected: Boolean(ws?.connected), error: ws?.connected ? null : ws?.lastError || null };
    },

    onEvent,
    onReplay,

    /**
     * Opens the lobby: `request` from lobby-rules createRequest, `roster`
     * from rosterOf. Returns the row (status failed with the error when
     * WTApi refused).
     */
    async create({ tournamentId, matchId, missionId = null, vehicle = null, request, roster, createdBy = null }) {
      const sock = requireSocket();
      // The event's room rules (lobby_preset.room_rules, lobby-rules.js ROOM_RULES).
      const preset = cleanPreset(await repo.preset(tournamentId));
      request = withRoomRules(request, preset.room_rules, { limitedAmmo: preset.limited_ammo, limitedFuel: preset.limited_fuel });
      let row = await repo.insertLobby({ tournamentId, matchId, missionId, vehicle, roster, createdBy });
      emit(tournamentId, matchId);
      let data;
      try {
        data = await sock.send('create', { data: request });
      } catch (err) {
        return write(row, { status: 'failed', error: String(err.message).slice(0, 300), closed: true });
      }
      const lobbyId = String(data?.lobby_id ?? '');
      const invites = Array.isArray(data?.invites) ? data.invites.map((x) => ({ uid: String(x.uid ?? ''), ok: x.ok !== false && !x.error, error: x.error || null })) : [];
      try {
        const saved = await write(row, { lobby_id: lobbyId, status: 'waiting', invites });
        await armForcedStart(saved).catch((err) => log.warn?.({ err, lobby: lobbyId }, 'setting the forced start failed'));
        return saved;
      } catch (err) {
        // Not kept here: don't leave the lobby open in the game.
        log.error?.({ err, lobby: lobbyId }, 'saving a new lobby failed');
        sock.send('close', { lobbyId }).catch(() => {});
        await write(row, { status: 'failed', error: '房间开好了但没能保存，已关闭，请重新开房', closed: true }).catch(() => {});
        throw err;
      }
    },

    /** Invites everyone of the lobby's roster again (someone missed it). */
    async invite(row) {
      const sock = requireSocket();
      const invites = [];
      for (const [uid, r] of Object.entries(row.roster || {})) {
        try {
          await sock.send('invite', { lobbyId: row.lobby_id, data: { uid: new Uid(uid), team: r.team || 0, spectator: Boolean(r.spectator) } });
          invites.push({ uid, ok: true, error: null });
        } catch (err) {
          if (!err.remote) throw err;
          invites.push({ uid, ok: false, error: String(err.message).slice(0, 200) });
        }
      }
      return write(row, { invites });
    },

    /**
     * Invites someone to watch ({ uid, playerId, name }); kept in the
     * roster so 重新邀请 invites them again.
     */
    async inviteSpectator(row, { uid, playerId = null, name = null }) {
      const id = String(uid);
      let invite = { uid: id, ok: true, error: null };
      try {
        await requireSocket().send('invite', { lobbyId: row.lobby_id, data: { uid: new Uid(id), team: 0, spectator: true } });
      } catch (err) {
        if (!err.remote) throw err;
        invite = { uid: id, ok: false, error: String(err.message).slice(0, 200) };
      }
      const roster = { ...(row.roster || {}), [id]: { player_id: playerId, team: 0, spectator: true, ...(name ? { name } : {}) } };
      const invites = [...(row.invites || []).filter((x) => String(x.uid) !== id), invite];
      return write(row, { roster, invites });
    },

    /** Gives both players another vehicle (between battles): `slotbar` from match-vehicle.js. */
    async setVehicle(row, vehicle, slotbar) {
      const preset = cleanPreset(await repo.preset(row.tournament_id));
      await requireSocket().send('settings', { lobbyId: row.lobby_id, data: withRoomRules({ session_settings: spawnSettings(slotbar) }, preset.room_rules, { limitedAmmo: preset.limited_ammo, limitedFuel: preset.limited_fuel }) });
      return write(row, { vehicle, error: null });
    },

    async start(row) {
      await requireSocket().send('start', { lobbyId: row.lobby_id });
      return write(row, { error: null });
    },

    async chat(row, text) {
      await requireSocket().send('send_chat', { lobbyId: row.lobby_id, data: { text } });
      return row;
    },

    async close(row) {
      disarm(row.lobby_id);
      if (row.lobby_id && isOpen(row)) {
        try {
          await requireSocket().send('close', { lobbyId: row.lobby_id });
        } catch (err) {
          if (!err.remote) throw err;
        }
      }
      return write(row, { status: 'closed', closed: true });
    },

    /** Reads the lobby from WTApi now. */
    async refresh(row) {
      return write(row, fromState(await requireSocket().send('state', { lobbyId: row.lobby_id })));
    },

    /** The lobby's settings as WTApi holds them (state.data.settings), to check what the game got. */
    async settings(row) {
      const data = await requireSocket().send('state', { lobbyId: row.lobby_id });
      return { row: await write(row, fromState(data)), settings: data?.settings ?? null };
    },
  };
}
