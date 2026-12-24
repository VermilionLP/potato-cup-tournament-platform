// Calls to the Potato Cup website API. The bot routes (/api/bot/...) need
// BOT_TOKEN, the same value as in apps/api/.env.

/** { ok: true } when GET /api/ping answers, else { ok: false, error }. */
export async function pingSite(siteUrl, { timeoutMs = 5000, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(`${siteUrl}/api/ping`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const body = await res.json();
    return body?.pong === true ? { ok: true } : { ok: false, error: 'unexpected reply' };
  } catch (err) {
    return { ok: false, error: err?.name === 'TimeoutError' ? 'timeout' : (err?.code || err?.message || 'error') };
  }
}

/** An error from the site; `status` is the HTTP status, `message` the site's own words. */
export class SiteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createSite({ siteUrl, botToken, timeoutMs = 8000, fetchImpl = fetch }) {
  async function call(method, path, body) {
    const headers = { 'x-bot-token': botToken };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetchImpl(`${siteUrl}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new SiteError(res.status, json.message || json.error || `HTTP ${res.status}`), json.view ? { view: json.view } : {});
    return json.data ?? json;
  }
  const enc = encodeURIComponent;
  const pick = (which, matchId) => ({ ...(which ? { tournament_id: String(which) } : {}), ...(matchId ? { match_id: matchId } : {}) });
  return {
    /** `platform`: qq (the community bot) or discord: each bot marks what it posted. */
    notices: (platform = 'qq') => call('GET', `/bot/notices${platform === 'qq' ? '' : `?platform=${enc(platform)}`}`),
    /** `ids`: the notices one posted message carried. */
    markSent: (ids, platform = 'qq') => call('POST', '/bot/notices/sent', {
      ids: Array.isArray(ids) ? ids : [ids], ...(platform === 'qq' ? {} : { platform }),
    }),
    bind: (code, openid) => call('POST', '/bot/bind', { code, openid }),
    /** This openid was seen in the QQ group: the site @s its player there with it. { bound } */
    seenInGroup: (openid, group) => call('POST', '/bot/seen', { openid, group }),
    /** Signing in on the site: who sent this login code ({ username, name } from Discord). { player_id } or null when new. */
    login: (code, openid, profile = {}) => call('POST', '/bot/login', { code, openid, ...profile }),
    unbind: (openid) => call('DELETE', `/bot/bind/${enc(openid)}`),
    /** The bound player id, or null. */
    whois: async (openid) => {
      try {
        return (await call('GET', `/bot/whois/${enc(openid)}`)).player_id;
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },
    schedule: (playerId) => call('GET', `/bot/players/${enc(playerId)}/schedule`),
    statistics: () => call('GET', '/players/statistics'),
    /** League, MMR and games (newest first) from the ladder, or null without ladder games. */
    ladder: async (playerId) => {
      try {
        return await call('GET', `/ladder/players/${enc(playerId)}`);
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },
    openEvents: (openid) => call('GET', `/bot/open-events${openid ? `?openid=${enc(openid)}` : ''}`),
    register: (openid, tournamentId) => call('POST', '/bot/register', { openid, tournament_id: tournamentId }),
    unregister: (openid, tournamentId) => call('POST', '/bot/unregister', { openid, tournament_id: tournamentId }),
    /** Without a tournament: every event of theirs whose check-in is open. */
    checkin: (openid, tournamentId) => call('POST', '/bot/checkin', { openid, ...(tournamentId ? { tournament_id: tournamentId } : {}) }),
    // Results: the bound player's score (theirs first), the opponent's answer.
    // `which`: what was typed after the command (天梯 / ranked / an event's name), `matchId`: the match of the Discord thread it was sent in.
    report: (openid, mine, theirs, which, matchId) => call('POST', '/bot/report', { openid, mine, theirs, ...pick(which, matchId) }),
    confirm: (openid, which, matchId) => call('POST', '/bot/confirm', { openid, ...pick(which, matchId) }),
    // Ban / Pick for the bound player (the Discord buttons).
    banpick: (openid, matchId) => call('GET', `/bot/banpick?openid=${enc(openid)}${matchId ? `&match_id=${enc(matchId)}` : ''}`),
    banpickAct: (openid, matchId, input) => call('POST', '/bot/banpick', { openid, match_id: matchId, ...input }),
    dispute: (openid, which, matchId) => call('POST', '/bot/dispute', { openid, ...pick(which, matchId) }),
    // A finished match for the Discord result card (players, MMR change, vehicle, bound Discord ids).
    /** An open match (names, Ban / Pick on, players' Discord ids) and its board as anyone sees it: for match threads. */
    openMatch: (matchId) => call('GET', `/bot/match?match_id=${enc(matchId)}`),
    banpickBoard: (matchId) => call('GET', `/bot/banpick?match_id=${enc(matchId)}`),
    matchCard: (matchId) => call('GET', `/bot/match-card?match_id=${enc(matchId)}`),
    // The ranked ladder (lib/ladder-queue.js): /queue, /practice, the Accept and Cancel buttons, /ranked;
    // on QQ 排位 / 练习 / 接受 12 / 取消排位 / 天梯赛 (lang 'zh': the site answers in Chinese).
    ladderSeason: () => call('GET', '/bot/ladder/season'),
    ladderPost: (openid, kind, lang = 'en', vehicle = '') => call('POST', '/bot/ladder/challenges', { openid, kind, lang, ...(vehicle ? { vehicle } : {}) }),
    ladderChallenge: (id) => call('GET', `/bot/ladder/challenges/${enc(id)}`),
    ladderAccept: (openid, id, lang = 'en') => call('POST', `/bot/ladder/challenges/${enc(id)}/accept`, { openid, lang }),
    ladderCancel: (openid, id, lang = 'en') => call('POST', `/bot/ladder/challenges/${enc(id)}/cancel`, { openid, lang }),
    /** Withdraws the player's own open challenge (QQ 取消排位). */
    ladderCancelMine: (openid, lang = 'zh') => call('POST', '/bot/ladder/cancel', { openid, lang }),
    /** Invites both players of the player's ladder match to its lobby again (/invite, 重新邀请). */
    ladderReinvite: (openid, lang = 'en') => call('POST', '/bot/ladder/invite', { openid, lang }),
    /** Calls off the player's ladder match while no battle was played (/cancelmatch, 取消比赛). */
    ladderCancelMatch: (openid, lang = 'en') => call('POST', '/bot/ladder/match/cancel', { openid, lang }),
    // Public data for the ranking cards.
    ladderBoard: () => call('GET', '/ladder'),
    pointsSeasons: () => call('GET', '/points-seasons'),
    points: (season = '') => call('GET', `/points-leaderboard${season ? `?season=${enc(season)}` : ''}`),
    seasonTop: (season) => call('GET', `/seasons/${enc(season)}/top`),
    achievements: (playerId) => call('GET', `/players/${enc(playerId)}/achievements`),
    seasonRecap: (playerId, season = '') => call('GET', `/players/${enc(playerId)}/season-recap${season ? `?season=${enc(season)}` : ''}`),
    headToHead: (a, b) => call('GET', `/players/${enc(a)}/vs/${enc(b)}`),
    /** { exact, alias, similar } for a typed name (the site's sign-in lookup). */
    lookup: (name) => call('GET', `/players/lookup?name=${enc(name)}`),
  };
}
