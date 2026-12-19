// The lobby bot: opens a War Thunder custom lobby for a match through
// WTApi (lib/wtapi/lobby-socket.js), invites the two players into team A
// and team B, and keeps axsuck.match_lobbies up to date from the lobby's
// events (who joined, ready, the battle started / ended) so the match-day
// console shows it live. Results are still reported on the site.
//
// Settings (apps/api/.env):
//   WTAPI_KEY      the key, with the ws_custom permission (secret: only in .env)
//   WTAPI_WS_URL   the lobby socket (default wss://wtapi.dev/v1/custom/ws)
//   WTAPI_LOBBIES  off: don't hold the socket (another server holds the key)
// The socket is held only with background jobs on (app.js): one connection
// per key, so the deploy's try-out copy must not take it from production.

import { LobbySocket, Uid } from './lobby-socket.js';
import { applyLobbyEvent, fromState, isOpen, RESPAWN } from './lobby-rules.js';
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
export function createLobbyBot({ db, repo = WtApiRepo(db), log = console, emit = () => {}, socket = null, config = lobbyBotConfig() }) {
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
    await write(row, applyLobbyEvent(row, msg));
  }

  // After (re)connecting: missed events aren't resent, so read each open lobby again.
  async function resync() {
    for (const row of await repo.openLobbies()) {
      try {
        await write(row, fromState(await ws.send('state', { lobbyId: row.lobby_id })));
      } catch (err) {
        if (err.remote) await write(row, { status: 'closed', closed: true, error: String(err.message).slice(0, 300) });
        else log.warn?.({ err, lobby: row.lobby_id }, 'reading a lobby failed');
      }
    }
  }

  if (ws) {
    ws.on('event', (msg) => onEvent(msg).catch((err) => log.error?.({ err }, 'lobby event failed')));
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

    /**
     * Opens the lobby: `request` from lobby-rules createRequest, `roster`
     * from rosterOf. Returns the row (status failed with the error when
     * WTApi refused).
     */
    async create({ tournamentId, matchId, missionId = null, vehicle = null, request, roster, createdBy = null }) {
      const sock = requireSocket();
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

    /** Gives both players another vehicle (between battles): `slotbar` from match-vehicle.js. */
    async setVehicle(row, vehicle, slotbar) {
      await requireSocket().send('settings', { lobbyId: row.lobby_id, data: { session_settings: { ...RESPAWN, slotbar } } });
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
  };
}
