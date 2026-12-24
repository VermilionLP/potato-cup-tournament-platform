// WTApi (wtapi.dev, by Spectra) over HTTP: finding a War Thunder account by
// its nick and sending a player a one-time code in the game chat, to bind
// the account to a player of the site (routes/wtapi.js).
//
//   POST /v1/game/search          header nick: <prefix>  → { "<uid>": "<nick>", ... } (up to ~20)
//   POST /v1/authservice/otpviachat { uid } | { nick }    → { code, uid, nick } or { error }
//
// The key (WTAPI_KEY in apps/api/.env, never in the repo) goes in
// Authorization: Bearer. 429 means the key's rate limit; 502 / 503 the
// game's servers are unavailable for a moment.

export const DEFAULT_BASE = 'https://wtapi.dev';
/** UIDs per /v1/game/online request. */
export const ONLINE_BATCH = 10;
const TIMEOUT_MS = 15_000;

export class WtApiError extends Error {
  /** @param {string} message @param {string} code */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

export function wtapiConfig(env = process.env) {
  const key = String(env.WTAPI_KEY || '').trim();
  const base = String(env.WTAPI_URL || '').trim().replace(/\/+$/, '') || DEFAULT_BASE;
  return { key, base, enabled: Boolean(key) };
}

/** A War Thunder nick as typed: trimmed, at most 64 characters. */
export function cleanNick(nick) {
  return String(nick ?? '').trim().slice(0, 64);
}

/**
 * The exact account among search candidates ({ uid: nick }): the nick as
 * typed, else the only one that matches without case. null when none or
 * ambiguous.
 */
export function exactAccount(candidates, nick) {
  const entries = Object.entries(candidates || {});
  const want = cleanNick(nick);
  const same = entries.filter(([, n]) => n === want);
  if (same.length === 1) return { uid: same[0][0], nick: same[0][1] };
  const loose = entries.filter(([, n]) => String(n).toLowerCase() === want.toLowerCase());
  if (loose.length === 1) return { uid: loose[0][0], nick: loose[0][1] };
  return null;
}

export function createWtApi({ fetch: fetchImpl = globalThis.fetch, config = wtapiConfig() } = {}) {
  async function call(path, { body, headers = {} } = {}) {
    if (!config.key) throw new WtApiError('服务器没有配置 WTAPI_KEY', 'NOT_CONFIGURED');
    let res;
    try {
      res = await fetchImpl(`${config.base}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.key}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new WtApiError('连不上 WTApi，请稍后再试', 'UNAVAILABLE');
    }
    // 401: the key itself is wrong; 403: the key is fine but may not use this
    // endpoint (its permissions) or this server's IP isn't on its whitelist.
    // WTApi's own { error } text goes along, so a refusal says why.
    const detail = async () => {
      const text = await res.json().then((d) => d?.error, () => null);
      return text ? ` (WTApi: ${String(text).slice(0, 200)})` : '';
    };
    if (res.status === 401) throw new WtApiError('WTApi 不认服务器的 Key（无效或已过期）' + (await detail()), 'BAD_KEY');
    if (res.status === 403) throw new WtApiError(`服务器的 WTApi Key 没有 ${path} 的权限，或服务器 IP 不在 Key 的白名单里` + (await detail()), 'KEY_FORBIDDEN');
    if (res.status === 400) throw new WtApiError('WTApi 拒绝了这个请求' + (await detail()), 'BAD_REQUEST');
    if (res.status === 429) throw new WtApiError('请求太频繁，请稍后再试', 'RATE_LIMITED');
    if (res.status >= 500) throw new WtApiError('游戏服务器暂时不可用，请稍后再试', 'UNAVAILABLE');
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || typeof data !== 'object') throw new WtApiError('WTApi 返回了无法识别的结果', 'BAD_RESPONSE');
    return data;
  }

  return {
    enabled: config.enabled,

    /** { uid: nick } of accounts whose nick starts with `prefix` (2+ characters). */
    async search(prefix) {
      const nick = cleanNick(prefix);
      if (nick.length < 2) throw new WtApiError('游戏昵称至少 2 个字符', 'BAD_NICK');
      // HTTP headers are Latin-1: other characters go percent-encoded.
      return call('/v1/game/search', { headers: { nick: /^[\x20-\x7e]*$/.test(nick) ? nick : encodeURIComponent(nick) } });
    },

    /** Online or not, per UID: { uid: true | false } (at most ONLINE_BATCH UIDs). */
    async online(uids) {
      const list = uids.map(String).slice(0, ONLINE_BATCH);
      if (!list.length) return {};
      const data = await call('/v1/game/online', { body: list });
      return Object.fromEntries(list.map((uid) => [uid, data[uid] === true ? true : data[uid] === false ? false : null]));
    },

    /** Sends a code to the player in the game chat: { code, uid, nick }. */
    async sendCode(uid) {
      const data = await call('/v1/authservice/otpviachat', { body: { uid: String(uid) } });
      if (!data.code) {
        throw new WtApiError(data.error ? `验证码没有发出去：${data.error}（请先登录游戏）` : '验证码没有发出去，请先登录游戏', 'NOT_DELIVERED');
      }
      return { code: String(data.code), uid: String(data.uid || uid), nick: data.nick || null };
    },
  };
}
