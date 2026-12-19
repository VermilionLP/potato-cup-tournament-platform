// The WTApi lobby socket (wss://wtapi.dev/v1/custom/ws, needs the key's
// ws_custom permission): JSON commands { id, action, lobby_id, data } with
// replies matched by id, lobby events { event, lobby_id, data }, and binary
// frames carrying a finished battle (lib/wtapi/replay-proto.js).
//
// One connection per key: a new one replaces the previous, so only the
// production server may hold it (lib/wtapi/lobby-bot.js starts it only with
// background jobs on). Lobbies outlive the socket; after a reconnect the
// bot reads their state again. Reconnects back off from 5 s to 2 minutes.

import { EventEmitter } from 'node:events';

const MIN_RETRY_MS = 5_000;
const MAX_RETRY_MS = 120_000;
// A connection that lasted this long resets the back-off.
const STABLE_MS = 60_000;

/** A UID written into a command as a bare JSON integer, digits as given (UIDs can pass 2^53). */
export class Uid {
  constructor(digits) {
    this.digits = String(digits);
  }
}

/** JSON text of a command, with Uid values as integers. */
export function commandJson(msg) {
  return JSON.stringify(msg, (_k, v) => (v instanceof Uid ? `\u0000uid:${v.digits}` : v))
    .replace(/"\\u0000uid:(\d+)"/g, '$1');
}

export class LobbySocket extends EventEmitter {
  /**
   * @param {{ url: string, key: string, WebSocketImpl?: any, timeoutMs?: number, log?: any }} opts
   */
  constructor({ url, key, WebSocketImpl = globalThis.WebSocket, timeoutMs = 60_000, log = console }) {
    super();
    this.url = url;
    this.key = key;
    this.WebSocketImpl = WebSocketImpl;
    this.timeoutMs = timeoutMs;
    this.log = log;
    this.ws = null;
    this.connected = false;
    this.stopped = true;
    this.nextId = 1;
    this.pending = new Map();
    this.retryMs = MIN_RETRY_MS;
    this.timer = null;
    this.openedAt = 0;
    this.lastError = null;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
    try {
      this.ws?.close();
    } catch {
      // already closed
    }
    this.ws = null;
    this.failPending('stopped');
  }

  connect() {
    let ws;
    try {
      ws = new this.WebSocketImpl(this.url, { headers: { Authorization: `Bearer ${this.key}` } });
    } catch (err) {
      this.lastError = err.message;
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.connected = true;
      this.openedAt = Date.now();
      this.lastError = null;
      this.emit('open');
    });
    ws.addEventListener('message', (e) => this.onMessage(e.data));
    ws.addEventListener('error', (e) => {
      this.lastError = e?.message || 'connection error';
    });
    ws.addEventListener('close', (e) => {
      if (this.ws !== ws) return;
      const wasOpen = this.connected;
      this.connected = false;
      this.ws = null;
      this.failPending('disconnected');
      if (wasOpen) this.emit('close', { code: e?.code, reason: e?.reason });
      if (wasOpen && Date.now() - this.openedAt > STABLE_MS) this.retryMs = MIN_RETRY_MS;
      this.scheduleReconnect();
    });
  }

  scheduleReconnect() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    const wait = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
    this.timer = setTimeout(() => this.connect(), wait);
    this.timer.unref?.();
  }

  failPending(reason) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error(reason === 'stopped' ? '机器人已停止' : '和 WTApi 的连接断开了，请稍后再试'));
    }
    this.pending.clear();
  }

  onMessage(data) {
    if (typeof data !== 'string') {
      this.emit('replay', data);
      return;
    }
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (msg && msg.event) {
      this.emit('event', msg);
      return;
    }
    const p = msg && this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(Object.assign(new Error(String(msg.error)), { remote: true }));
    else p.resolve(msg.data ?? { ok: msg.ok ?? true });
  }

  /** Sends a command; resolves with the reply's data (or { ok: true }). */
  send(action, { lobbyId = null, data = {} } = {}) {
    if (!this.connected || !this.ws) return Promise.reject(new Error('机器人还没有连上 WTApi，请稍后再试'));
    const id = this.nextId++;
    const msg = { id, action, data };
    if (lobbyId) msg.lobby_id = String(lobbyId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('WTApi 没有及时回复，请稍后再试'));
      }, this.timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(commandJson(msg));
    });
  }
}
