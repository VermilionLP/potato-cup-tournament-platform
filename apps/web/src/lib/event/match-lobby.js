// The in-game lobbies of an event's matches (WTApi, routes/wtapi.js) as the
// match-day console shows them.

export const LOBBY_STATUS = {
  creating: "正在开房",
  waiting: "等待进房",
  starting: "正在开始",
  in_match: "对局中",
  closing: "正在关闭",
  closed: "已关闭",
  failed: "开房失败",
};

const ENDED = new Set(["closing", "closed", "failed"]);
export const lobbyOpen = (lobby) => Boolean(lobby) && !ENDED.has(lobby.status);

/** The newest lobby of each match: Map matchId → lobby (the list is newest first). */
export function lobbiesByMatch(lobbies) {
  const out = new Map();
  for (const l of lobbies || []) if (!out.has(l.match_id)) out.set(l.match_id, l);
  return out;
}

/**
 * The two players of the match in the lobby: [{ playerId, team, member,
 * invite }] in team order, `member` the lobby member (null when not in),
 * `invite` the failed invitation's error (null when it went out).
 */
export function lobbySides(lobby, match) {
  const roster = Object.entries(lobby?.roster || {});
  const members = lobby?.members || [];
  return [match.player1_id, match.player2_id].map((playerId, i) => {
    const uid = roster.find(([, r]) => r.player_id === playerId && !r.spectator)?.[0] || null;
    const member = uid ? members.find((m) => String(m.uid) === uid) || null : null;
    const failed = uid ? (lobby?.invites || []).find((x) => String(x.uid) === uid && !x.ok) : null;
    return { playerId, team: i + 1, uid, member, invite: failed ? failed.error || "邀请失败" : null };
  });
}

/** The mission to open a lobby with: { mission_id } | { mission_url } | { mission_name } | null. */
export function missionChoice(choice, custom) {
  if (choice && choice !== "custom") return { mission_id: choice };
  const text = String(custom || "").trim();
  if (!text) return null;
  return /^https?:\/\//i.test(text) ? { mission_url: text } : { mission_name: text };
}

/**
 * The map the console starts with from the event's saved lobby defaults
 * (meta.preset of GET /tournaments/:id/lobbies): { pick, custom }. A saved
 * map that is no longer the event's falls back to its first map.
 */
export function presetPick(preset, missions = []) {
  const custom = String(preset?.mission_custom || "");
  if (preset?.mission_id && missions.some((m) => m.id === preset.mission_id)) return { pick: preset.mission_id, custom };
  if (custom && !preset?.mission_id) return { pick: "custom", custom };
  return { pick: missions[0]?.id || "custom", custom };
}

/** The body of PUT /tournaments/:id/lobby-preset from the console's choices. */
export function presetBody({ pick, custom, spectate, giveVehicle, autoScore = true, autoStart = true, startMinutes = 0, roomRules = "manual", limitedAmmo = true, limitedFuel = true, spectators = [] }) {
  return {
    mission_id: pick && pick !== "custom" ? pick : null,
    mission_custom: String(custom || "").trim(),
    spectate: Boolean(spectate),
    give_vehicle: giveVehicle !== false,
    auto_score: autoScore !== false,
    auto_start: autoStart !== false,
    start_minutes: Math.max(0, Math.round(Number(startMinutes) || 0)),
    room_rules: ["manual", "full", "map"].includes(roomRules) ? roomRules : "manual",
    limited_ammo: limitedAmmo !== false,
    limited_fuel: limitedFuel !== false,
    spectators: spectators.map((s) => (s.uid ? { uid: String(s.uid), name: s.name || null } : { nick: s.nick })),
  };
}

/** The people invited to watch: [{ uid, playerId, name, member, invite }]. */
export function lobbySpectators(lobby) {
  const members = lobby?.members || [];
  return Object.entries(lobby?.roster || {})
    .filter(([, r]) => r.spectator)
    .map(([uid, r]) => {
      const member = members.find((m) => String(m.uid) === uid) || null;
      const failed = (lobby?.invites || []).find((x) => String(x.uid) === uid && !x.ok);
      return { uid, playerId: r.player_id || null, name: r.name || member?.name || null, member, invite: failed ? failed.error || "邀请失败" : null };
    });
}

/**
 * The lobby's battles, oldest first, as the console shows them:
 * [{ n, sessionId, running, result, winnerTeam, draw, winnerId, lines }],
 * `result` false while the replay hasn't come, `winnerId` our player who
 * won (by UID, so a player who changed team still counts), `lines` each
 * player of the scoreboard with our player id when we know the UID.
 */
export function lobbyBattles(lobby, match) {
  const roster = lobby?.roster || {};
  const ours = (uid) => {
    const r = roster[String(uid)];
    if (r && !r.spectator && r.player_id) return r.player_id;
    return null;
  };
  return (lobby?.results || []).map((b, i) => {
    const r = b.result || null;
    const lines = (r?.players || []).map((p) => ({ ...p, playerId: ours(p.uid) }));
    const winners = r && r.winner_team ? lines.filter((p) => p.team === r.winner_team && p.playerId) : [];
    const winnerId = winners.length === 1 && [match?.player1_id, match?.player2_id].includes(winners[0].playerId) ? winners[0].playerId : null;
    return {
      n: i + 1,
      sessionId: b.session_id,
      running: Boolean(b.started_at && !b.ended_at),
      endReason: b.end_reason || null,
      result: Boolean(r),
      draw: Boolean(r?.draw),
      winnerTeam: r?.winner_team || null,
      winnerId,
      duration: r?.duration ?? null,
      lines,
      raw: b,
    };
  });
}

/** "3:12" from seconds. */
export const battleLength = (s) => (s == null ? "" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);
