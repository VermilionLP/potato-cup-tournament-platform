import { readPlayerKeys } from './player/player-key.js';

const BASE = '/api';

async function request(path, options = {}) {
  const headers = { ...options.headers };
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }
  
  // Auto-inject QQ group and player ID from localStorage if present
  if (typeof window !== 'undefined') {
    const qqGroup = localStorage.getItem('suck_qq_group');
    if (qqGroup) {
      headers['x-qq-group'] = encodeURIComponent(qqGroup);
    }
    const playerId = localStorage.getItem('suck_player_id');
    if (playerId) {
      headers['x-player-id'] = encodeURIComponent(playerId);
      // Device key for this ID, unless the caller passes one (key import).
      const key = readPlayerKeys()[playerId];
      if (key && !headers['x-player-key']) headers['x-player-key'] = key;
    }
    const adminToken = sessionStorage.getItem('suck_admin_token');
    if (adminToken) {
      headers['x-admin-token'] = adminToken;
    }
  }

  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    const message =
      res.status === 401
        ? '需要管理员权限，请先点击右上角盾牌图标登录'
        : res.status === 403
          ? err.message || '没有权限执行此操作'
          : err.message || err.error || 'Request failed';
    const error = /** @type {Error & { status?: number, code?: string }} */ (new Error(message));
    error.status = res.status;
    error.code = err.code;
    // The ID is bound to another device: the layout offers to import a key.
    if (err.code === 'PLAYER_KEY_REQUIRED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('player-key-required'));
    }
    throw error;
  }
  if (res.status === 204) return null;
  return res.json();
}

const enc = encodeURIComponent;

export const API = {
  // Admin
  verifyAdmin: () => request('/admin/session'),

  // Front-end error reports (#lib/error-report.js); admins read them on /errors
  reportClientError: (report) =>
    request('/client-errors', { method: 'POST', body: JSON.stringify(report), keepalive: true }),
  getClientErrors: () => request('/client-errors'),
  getMyActiveEvents: (playerId) => request(`/players/${enc(playerId)}/active-events`),
  getAdminPending: () => request('/admin/pending'),
  getAlertPlayers: () => request('/admin/alert-players'),
  setAlertPlayers: (players) => request('/admin/alert-players', { method: 'PUT', body: JSON.stringify({ players }) }),
  getBackups: () => request('/admin/backups'),
  verifyBackup: (file) => request('/admin/backups/verify', { method: 'POST', body: JSON.stringify({ file }) }),
  runBackup: () => request('/admin/backups/run', { method: 'POST', body: '{}' }),
  getAdminLog: ({ tournament = '', before = '' } = {}) => request(`/admin/log?${new URLSearchParams({ ...(tournament ? { tournament } : {}), ...(before ? { before } : {}) })}`),
  clearClientErrors: () => request('/client-errors', { method: 'DELETE' }),

  // Potato Cup points leaderboard (积分榜); season '' = the latest
  getPointsLeaderboard: (season) => request(`/points-leaderboard${season ? `?season=${enc(season)}` : ''}`),
  getPointsSeasons: () => request('/points-seasons'),
  setCurrentSeason: (season) => request('/points-seasons/current', { method: 'PUT', body: JSON.stringify({ season }) }),
  endSeason: (season, force = false) => request(`/points-seasons/${enc(season)}/end`, { method: 'POST', body: JSON.stringify({ force }) }),
  reopenSeason: (season) => request(`/points-seasons/${enc(season)}/reopen`, { method: 'POST', body: JSON.stringify({}) }),

  // Vehicle pools (one per event type)
  getVehiclePools: () => request('/vehicle-pools'),
  getEventVehiclePool: (id) => request(`/tournaments/${encodeURIComponent(id)}/vehicle-pool`),
  refreshSpaded: (id) => request(`/tournaments/${encodeURIComponent(id)}/spaded/refresh`, { method: "POST" }),
  statsharkQuota: () => request("/statshark/quota"),
  playerSpaded: (id) => request(`/players/${encodeURIComponent(id)}/spaded`),
  refreshPlayerSpaded: (id) => request(`/players/${encodeURIComponent(id)}/spaded/refresh`, { method: "POST" }),
  createVehiclePool: (template) => request('/vehicle-pools', { method: 'POST', body: JSON.stringify(template) }),
  updateVehiclePool: (id, changes) => request(`/vehicle-pools/${enc(id)}`, { method: 'PUT', body: JSON.stringify(changes) }),
  deleteVehiclePool: (id) => request(`/vehicle-pools/${enc(id)}`, { method: 'DELETE' }),

  // 比赛地图 (War Thunder mission files, /maps)
  getMissions: () => request('/missions'),
  getMission: (id) => request(`/missions/${enc(id)}`),
  createMission: (body) => request('/missions', { method: 'POST', body: JSON.stringify(body) }),
  updateMission: (id, changes) => request(`/missions/${enc(id)}`, { method: 'PATCH', body: JSON.stringify(changes) }),
  editMission: (id, body) => request(`/missions/${enc(id)}/content`, { method: 'PUT', body: JSON.stringify(body) }),
  revertMission: (id, version) => request(`/missions/${enc(id)}/revert`, { method: 'POST', body: JSON.stringify({ version }) }),
  deleteMission: (id) => request(`/missions/${enc(id)}`, { method: 'DELETE' }),
  getMissionText: async (id, version = 0) => {
    const res = await fetch(`${BASE}/missions/${enc(id)}.blk${version ? `?v=${version}` : ''}`, {
      headers: typeof window !== 'undefined' && sessionStorage.getItem('suck_admin_token') ? { 'x-admin-token': sessionStorage.getItem('suck_admin_token') } : {},
    });
    if (!res.ok) throw new Error('没有这个地图文件');
    return res.text();
  },
  setEventMissions: (id, missions) => request(`/tournaments/${enc(id)}/missions`, { method: 'PUT', body: JSON.stringify({ missions }) }),
  getEventMissions: (id) => request(`/tournaments/${enc(id)}/missions`),
  uploadMissionImage: (id, data) => request(`/missions/${enc(id)}/image`, { method: 'POST', body: JSON.stringify({ data }) }),
  deleteMissionImage: (id) => request(`/missions/${enc(id)}/image`, { method: 'DELETE' }),

  // Tournaments
  listTournaments: () => request('/tournaments'),
  getTournament: (id) => request(`/tournaments/${enc(id)}`),
  // Live delta after match changes (#lib/live/live-sync.js): changed matches since `since` (a synced_at)
  getTournamentLive: (id, since) => request(`/tournaments/${enc(id)}/live?since=${enc(since)}`),
  createTournament: (data) => request('/tournaments', { method: 'POST', body: JSON.stringify(data) }),
  deleteTournament: (id) => request(`/tournaments/${enc(id)}`, { method: 'DELETE' }),
  updateStatus: (id, status, scheduled_time) => request(`/tournaments/${enc(id)}/status`, { method: 'POST', body: JSON.stringify({ status, scheduled_time }) }),
  updateTournament: (id, data) => request(`/tournaments/${enc(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  setRoundBestOf: (id, key, bestOf) => request(`/tournaments/${enc(id)}/round-best-of`, { method: 'PUT', body: JSON.stringify({ key, best_of: bestOf }) }),
  startPlayoffs: (id) => request(`/tournaments/${enc(id)}/playoffs`, { method: 'POST' }),
  withdrawPlayoffs: (id) => request(`/tournaments/${enc(id)}/playoffs`, { method: 'DELETE' }),
  setSwissRounds: (id, swiss_rounds) => request(`/tournaments/${enc(id)}/swiss-rounds`, { method: 'POST', body: JSON.stringify({ swiss_rounds }) }),
  setSeeds: (id, player_ids) => request(`/tournaments/${enc(id)}/seeds`, { method: 'POST', body: JSON.stringify({ player_ids }) }),
  // by: 'ladder' | 'points' (年度积分榜); omitted = as the event was seeded
  autoSeeds: (id, by = null) => request(`/tournaments/${enc(id)}/seeds/auto`, { method: 'POST', body: JSON.stringify(by ? { by } : {}) }),
  randomizeSeeds: (id, opts = {}) => request(`/tournaments/${enc(id)}/seeds/randomize`, { method: 'POST', body: JSON.stringify(opts) }),
  generateBracket: (id) => request(`/tournaments/${enc(id)}/bracket`, { method: 'POST' }),
  getBracket: (id) => request(`/tournaments/${enc(id)}/bracket`),
  // Live state is per channel (#lib/live/live-channels.js); channel 1 by default.
  setActiveMatch: (id, active_match_id, channel = 1) => request(`/tournaments/${enc(id)}/active-match`, { method: 'POST', body: JSON.stringify({ active_match_id, channel }) }),
  // overlay_stage ("wb:2", "sw:3"...) is left unchanged when omitted.
  // body: { seconds } from now, { end } (ISO time) or { clear: true }.
  // Pause / resume the overlay following the auto-scene script's game state.
  setAutoscenePaused: (id, paused, channel = 1) => request(`/tournaments/${enc(id)}/autoscene`, { method: 'POST', body: JSON.stringify({ paused, channel }) }),
  setCountdown: (id, body, channel = 1) => request(`/tournaments/${enc(id)}/countdown`, { method: 'POST', body: JSON.stringify({ ...body, channel }) }),
  setOverlayState: (id, overlay_scene, overlay_round, overlay_stage, channel = 1) => request(`/tournaments/${enc(id)}/overlay-state`, { method: 'POST', body: JSON.stringify({ overlay_scene, overlay_round, overlay_stage, channel }) }),

  // Ladder
  // mode / pool pick a division (e.g. AB 螺旋桨); omitted = all games.
  /** @param {{ includeInactive?: boolean, days?: number, window?: string, mode?: string, pool?: string }} [opts] */
  getLadder: ({ includeInactive = false, days, window, mode, pool } = {}) => {
    const params = new URLSearchParams();
    if (days) params.set('days', String(days));
    if (window === 'year') params.set('window', 'year');
    if (mode) params.set('mode', mode);
    if (pool) params.set('pool', pool);
    if (includeInactive) params.set('include_inactive', '1');
    const qs = params.toString();
    return request(`/ladder${qs ? `?${qs}` : ''}`);
  },
  /** @param {string} id @param {{ days?: number, window?: string, mode?: string, pool?: string }} [opts] */
  getLadderPlayer: (id, { days, window, mode, pool } = {}) => {
    const params = new URLSearchParams();
    if (days) params.set('days', String(days));
    if (window === 'year') params.set('window', 'year');
    if (mode) params.set('mode', mode);
    if (pool) params.set('pool', pool);
    const qs = params.toString();
    return request(`/ladder/players/${enc(id)}${qs ? `?${qs}` : ''}`);
  },

  // The Discord ranked ladder (天梯赛): the running period, today's vehicle, recent matches; admins also get every period.
  getLadderSeason: () => request('/ladder/season'),
  // The 天梯赛 tab: every period, and one period's matches and table.
  getLadderPeriods: () => request('/ladder/periods'),
  getLadderPeriod: (id) => request(`/ladder/periods/${enc(id)}`),
  /** Admins: call off a ladder match with no result yet (closes its lobby, no MMR). */
  cancelLadderMatch: (id) => request(`/ladder/matches/${enc(id)}`, { method: 'DELETE' }),
  createLadderSeason: (body) => request('/ladder/seasons', { method: 'POST', body: JSON.stringify(body) }),
  updateLadderSeason: (id, body) => request(`/ladder/seasons/${enc(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteLadderSeason: (id) => request(`/ladder/seasons/${enc(id)}`, { method: 'DELETE' }),

  // Players / Registration
  listPlayers: () => request('/players'),
  // { exact, alias, similar }: is a typed name already a player (sign-in help)
  lookupPlayer: (name) => request(`/players/lookup?name=${enc(name)}`),
  // tier: S-D / "none"; kind: major / weekly / qualifier / "none".
  getPlayerStatistics: ({ tier = '', kind = '' } = {}) => {
    const params = new URLSearchParams();
    if (tier) params.set('tier', tier);
    if (kind) params.set('kind', kind);
    const qs = params.toString();
    return request(`/players/statistics${qs ? `?${qs}` : ''}`);
  },
  // Ban / Pick numbers for one event type (default the busiest); player adds theirs.
  // With player and vehicle: that player's record with the vehicle (player.vehicle).
  getBanpickStats: ({ tier = '', kind = '', type = '', player = '', vehicle = '' } = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ tier, kind, type, player, vehicle })) if (v) params.set(k, v);
    const qs = params.toString();
    return request(`/banpick/stats${qs ? `?${qs}` : ''}`);
  },
  // Every finished event's podium and the all-time records.
  getHallOfFame: () => request('/hall-of-fame'),
  // 本场看点 of a finished event: biggest upset, closest match, dark horse.
  getHighlights: (id) => request(`/tournaments/${enc(id)}/highlights`),
  // A player's badges (earned and progress) and one season in numbers.
  getAchievements: (id) => request(`/players/${enc(id)}/achievements`),
  getSeasonRecap: (id, season = '') => request(`/players/${enc(id)}/season-recap${season ? `?season=${enc(season)}` : ''}`),
  // The season's Top 20, revealed a place a day (admins also get the full list to edit).
  // A season at a glance (no season: the current one).
  getSeasonSummary: (season = '') => request(`/season-summary${season ? `?season=${enc(season)}` : ''}`),
  getSeasonTop: (season) => request(`/seasons/${enc(season)}/top`),
  saveSeasonTop: (season, data) => request(`/seasons/${enc(season)}/top`, { method: 'PUT', body: JSON.stringify(data) }),
  getPlayTimes: () => request('/stats/play-times'),
  getPushPublicKey: () => request('/push/public-key'),
  subscribePush: (subscription) =>
    request('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) }),
  unsubscribePush: (endpoint) =>
    request('/push/unsubscribe', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
  testPush: (endpoint) => request('/push/test', { method: 'POST', body: JSON.stringify({ endpoint }) }),
  // What needs this player now (in-page reminders).
  getReminders: (playerId) => request(`/reminders/${enc(playerId)}`),
  // QQ bot binding: a code to send to the official bot, whether this player has bound a QQ account, unbinding.
  createQqBindCode: (playerId) => request(`/players/${enc(playerId)}/qq-bind-code`, { method: 'POST' }),
  getQqBindings: (playerId) => request(`/players/${enc(playerId)}/qq-bindings`),
  deleteQqBindings: (playerId) => request(`/players/${enc(playerId)}/qq-bindings`, { method: 'DELETE' }),
  // Signing in with QQ / Discord through the bots (apps/api routes/login.js).
  createLoginCode: () => request('/login/codes', { method: 'POST', body: JSON.stringify({}) }),
  checkLoginCode: (code, secret) => request(`/login/codes/${enc(code)}/check`, { method: 'POST', body: JSON.stringify({ secret }) }),
  finishLogin: (code, secret, data) => request(`/login/codes/${enc(code)}/finish`, { method: 'POST', body: JSON.stringify({ secret, ...data }) }),
  signOut: () => request('/login/sign-out', { method: 'POST', body: JSON.stringify({}) }),
  getPlayer: (id) => request(`/players/${enc(id)}`),
  updatePlayer: (id, data) => request('/players', { method: 'POST', body: JSON.stringify({ id, ...data }) }),
  // Device key: bind on first use / check a key (pass it to import one).
  claimPlayerKey: (id, key) =>
    request(`/players/${enc(id)}/key`, { method: 'POST', body: JSON.stringify({}), headers: key ? { 'x-player-key': key } : {} }),
  playerKeyStatus: (id) => request(`/players/${enc(id)}/key`),
  resetPlayerKey: (id) => request(`/players/${enc(id)}/key`, { method: 'DELETE' }),
  touchPlayer: (id) => request(`/players/${enc(id)}/touch`, { method: 'POST', body: JSON.stringify({}) }),
  renamePlayer: (oldId, newId) => request(`/players/${enc(oldId)}/change-id`, { method: 'POST', body: JSON.stringify({ newId }) }),
  deletePlayer: (id) => request(`/players/${enc(id)}`, { method: 'DELETE' }),
  // Admins: likely duplicate players and "not the same person"
  getDuplicatePlayers: () => request('/players/duplicates'),
  markNotDuplicate: (a, b) => request('/players/not-duplicates', { method: 'POST', body: JSON.stringify({ a, b }) }),
  mergePlayer: (id, targetId) => request(`/players/${enc(id)}/merge`, { method: 'POST', body: JSON.stringify({ targetId }) }),
  register: (tournamentId, player_id) => request(`/tournaments/${enc(tournamentId)}/register`, { method: 'POST', body: JSON.stringify({ player_id }) }),
  ladderEligibility: (tournamentId, player_id) => request(`/tournaments/${enc(tournamentId)}/ladder-eligibility?player_id=${encodeURIComponent(player_id)}`),
  unregister: (tournamentId, player_id) => request(`/tournaments/${enc(tournamentId)}/register`, { method: 'DELETE', body: JSON.stringify({ player_id }) }),

  // Matches / Results
  // Live score during a match (no winner); nulls clear it
  setLiveScore: (tournamentId, matchId, score1, score2) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/live-score`, { method: 'POST', body: JSON.stringify({ score1, score2 }) }),
  // Ban / Pick on the server: { action, group, vehicle, rev } → { banpick, entry }
  banPick: (tournamentId, matchId, body) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/banpick`, { method: 'POST', body: JSON.stringify(body) }),
  submitResult: (tournamentId, matchId, score1, score2) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/result`, { method: 'POST', body: JSON.stringify({ score1, score2 }) }),
  submitWalkover: (tournamentId, matchId, winner_id) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/walkover`, { method: 'POST', body: JSON.stringify({ winner_id }) }),
  // Reports by players (migration 034): the opponent confirms or disputes;
  // admins confirm any report (which: 'report' or 'counter').
  confirmReport: (tournamentId, matchId, which = 'report') =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/report/confirm`, { method: 'POST', body: JSON.stringify({ which }) }),
  disputeReport: (tournamentId, matchId) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/report/dispute`, { method: 'POST', body: JSON.stringify({}) }),
  withdrawReport: (tournamentId, matchId) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/report`, { method: 'DELETE', body: JSON.stringify({}) }),
  // 管理小组: { count, groups: { playerId: n } | null, rev } → { group_assignment, group_count }
  setGroups: (tournamentId, body) =>
    request(`/tournaments/${enc(tournamentId)}/groups`, { method: 'PUT', body: JSON.stringify(body) }),
  checkIn: (tournamentId, player_id) =>
    request(`/tournaments/${enc(tournamentId)}/checkin`, { method: 'POST', body: JSON.stringify({ player_id }) }),
  // 开始签到 (admins) → { already_open, notified }
  openCheckin: (tournamentId) => request(`/tournaments/${enc(tournamentId)}/checkin/open`, { method: 'POST', body: JSON.stringify({}) }),
  undoCheckIn: (tournamentId, player_id) =>
    request(`/tournaments/${enc(tournamentId)}/checkin`, { method: 'DELETE', body: JSON.stringify({ player_id }) }),
  // Start with check-in: players in `remove` leave, those in `forfeit` lose by walkover.
  startEvent: (tournamentId, { remove = [], forfeit = [] } = {}) =>
    request(`/tournaments/${enc(tournamentId)}/start`, { method: 'POST', body: JSON.stringify({ remove, forfeit }) }),
  rollbackResult: (tournamentId, matchId) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${matchId}/rollback`, { method: 'POST' }),

  // Votes
  getVotes: (id) => request(`/tournaments/${enc(id)}/votes`),
  submitVote: (tournamentId, player_id, proposed_time) =>
    request(`/tournaments/${enc(tournamentId)}/vote`, { method: 'POST', body: JSON.stringify({ player_id, proposed_time }) }),
  removeVote: (tournamentId, player_id, proposed_time) =>
    request(`/tournaments/${enc(tournamentId)}/vote`, { method: 'DELETE', body: JSON.stringify({ player_id, proposed_time }) }),
  deletePastVotes: (tournamentId) =>
    request(`/tournaments/${enc(tournamentId)}/votes/past`, { method: 'DELETE', body: JSON.stringify({}) }),

  // Liquipedia export: { wikiScript, warnings, meta, saved }
  // WTApi (routes/wtapi.js): a player's War Thunder account and the
  // in-game lobbies of an event's matches.
  getWtApiStatus: () => request('/wtapi/status'),
  searchWtAccounts: (nick) => request(`/wtapi/search?nick=${enc(nick)}`),
  sendWtCode: (playerId, uid) => request(`/players/${enc(playerId)}/wt-account/code`, { method: 'POST', body: JSON.stringify({ uid }) }),
  verifyWtCode: (playerId, code) => request(`/players/${enc(playerId)}/wt-account/verify`, { method: 'POST', body: JSON.stringify({ code }) }),
  setWtAccount: (playerId, body) => request(`/players/${enc(playerId)}/wt-account`, { method: 'PUT', body: JSON.stringify(body) }),
  removeWtAccount: (playerId) => request(`/players/${enc(playerId)}/wt-account`, { method: 'DELETE' }),
  getLobbies: (tournamentId) => request(`/tournaments/${enc(tournamentId)}/lobbies`),
  getOnline: (tournamentId, playerIds) => request(`/tournaments/${enc(tournamentId)}/online?players=${playerIds.map(enc).join(',')}`),
  setLobbyPreset: (tournamentId, body) => request(`/tournaments/${enc(tournamentId)}/lobby-preset`, { method: 'PUT', body: JSON.stringify(body) }),
  openLobby: (tournamentId, matchId, body) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${enc(matchId)}/lobby`, { method: 'POST', body: JSON.stringify(body) }),
  lobbyAction: (tournamentId, lobbyId, action, body = {}) =>
    request(`/tournaments/${enc(tournamentId)}/lobbies/${enc(lobbyId)}/${action}`, { method: 'POST', body: JSON.stringify(body) }),

  // War Thunder replays (routes/replays.js): server replay previews and
  // replays attached to matches (`body`: { parts, file_name } or { server }).
  getServerReplay: (id) => request(`/replays/server/${enc(id)}`),
  getReplayCounts: (tournamentId) => request(`/tournaments/${enc(tournamentId)}/replays`),
  getMatchReplays: (tournamentId, matchId) => request(`/tournaments/${enc(tournamentId)}/matches/${enc(matchId)}/replays`),
  attachReplay: (tournamentId, matchId, body) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${enc(matchId)}/replays`, { method: 'POST', body: JSON.stringify(body) }),
  deleteReplay: (tournamentId, matchId, replayId) =>
    request(`/tournaments/${enc(tournamentId)}/matches/${enc(matchId)}/replays/${enc(replayId)}`, { method: 'DELETE' }),

  // TSS (tss.warthunder.com) events exported to Liquipedia (admins).
  getTssExports: () => request('/tss'),
  getTss: (tssId) => request(`/tss/${enc(tssId)}`),
  saveTssWiki: (tssId, settings) => request(`/tss/${enc(tssId)}/wiki`, { method: 'PUT', body: JSON.stringify({ settings }) }),
  getTssLogos: () => request('/tss/logos'),
  addTssLogos: (text) => request('/tss/logos', { method: 'POST', body: JSON.stringify({ text }) }),
  deleteTssLogo: (image) => request(`/tss/logos/${enc(image)}`, { method: 'DELETE' }),
  getWikiScript: (tournamentId) => request(`/tournaments/${enc(tournamentId)}/wiki`),
  saveWikiSettings: (tournamentId, meta) =>
    request(`/tournaments/${enc(tournamentId)}/wiki`, { method: 'PUT', body: JSON.stringify({ meta }) }),
};
