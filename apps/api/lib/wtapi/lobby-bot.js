// The lobby bot: opens a War Thunder custom lobby for a match through
// WTApi (lib/wtapi/lobby-socket.js), invites the two players into team A
// and team B, and keeps axsuck.match_lobbies up to date from the lobby's
// events (who joined, ready, the battle started / ended) so the match-day
// console shows it live. After each battle WTApi sends its replay as a
// binary frame: the bot reads who won and the scoreboard from it
// (replay-frame.js) into the lobby's `results`, and `onBattle` reports the
// match score from it (auto-score.js). Auto start (the event's console can
// turn it off: lobby_preset.auto_start): the lobby gets the game's own start
// timer (match_start_time, startDeadline), set again after every battle, so
// the game starts as soon as everyone is ready; if both players are ready and
// it still hasn't started a little later, the bot sends start (readyToStart).
//
// Settings (apps/api/.env):
//   WTAPI_KEY      the key, with the ws_custom permission (secret: only in .env)
//   WTAPI_WS_URL   the lobby socket (default wss://wtapi.dev/v1/custom/ws)
//   WTAPI_LOBBIES  off: don't hold the socket (another server holds the key)
// The socket is held only with background jobs on (app.js): one connection
// per key, so the deploy's try-out copy must not take it from production.

import { LobbySocket, Uid } from './lobby-socket.js';
import { applyLobbyEvent, cleanPreset, fromState, isOpen, readyToStart, spawnSettings, startDeadline, withBattle } from './lobby-rules.js';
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
  startFallbackMs = 15_000, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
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
    if (msg.event === 'session_finished') await rearmTimer(next);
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
  /** The game timer's session setting for the event's lobbies, or null with auto start off. */
  async function timerOf(tournamentId) {
    const preset = cleanPreset(await repo.preset(tournamentId));
    return preset.auto_start ? { match_start_time: startDeadline(preset.start_minutes) } : null;
  }

  /** After a battle: the game's start timer again, for the next one. */
  async function rearmTimer(row) {
    const timer = ws && row && isOpen(row) ? await timerOf(row.tournament_id) : null;
    if (!timer) return;
    try {
      await ws.send('settings', { lobbyId: row.lobby_id, data: { lobby_settings: timer } });
    } catch (err) {
      log.warn?.({ err, lobby: row.lobby_id }, 'setting the start timer failed');
    }
  }

  // Lobbies whose start we're waiting on (one wait each).
  const watching = new Set();

  /**
   * Both players are ready: the game's timer should start the battle now.
   * If the lobby is still waiting with both ready a little later, start it.
   */
  async function fallbackStart(lobbyId) {
    await wait(startFallbackMs);
    const row = await repo.lobbyByLobbyId(lobbyId);
    if (!ws || !readyToStart(row) || !(await autoStartOn(row.tournament_id))) return false;
    try {
      await ws.send('start', { lobbyId: row.lobby_id });
      log.info?.({ lobby: row.lobby_id }, 'both players ready but the game timer did not start: started by the bot');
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
      // Auto start: the game's own timer (see the top of this file).
      const timer = request?.session_settings ? await timerOf(tournamentId) : null;
      if (timer) request = { ...request, lobby_settings: { ...request.lobby_settings, ...timer } };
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
        return await write(row, { lobby_id: lobbyId, status: 'waiting', invites });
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
      const timer = isOpen(row) ? await timerOf(row.tournament_id) : null;
      await requireSocket().send('settings', { lobbyId: row.lobby_id, data: { session_settings: spawnSettings(slotbar), ...(timer ? { lobby_settings: timer } : {}) } });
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
