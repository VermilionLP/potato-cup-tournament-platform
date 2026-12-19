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
