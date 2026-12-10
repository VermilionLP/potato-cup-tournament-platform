// 选人仪式 (group draft): the groups of a two-stage event are picked by
// their seeds instead of being dealt in snake order. The top G seeds
// (G = number of groups) captain groups A, B, C, …; they take turns picking
// from the remaining players in the order A, then the last group back to B
// (four groups: A → D → C → B), the same order every round, until everyone
// is in a group. There are always four groups (DRAFT_GROUP_COUNT; the group
// size is the number of players ÷ 4). The draft is only a way of forming
// the groups: an admin starts it during registration (it has nothing to do
// with the event's start), sign-ups close when it starts, and the start
// uses the groups it made. Players who leave drop out of their group. The server (apps/api/routes/group-draft.js) and the event page use
// these functions, so both agree on whose turn it is.
//
// The record, stored in tournaments.group_draft:
//   { rev, captains: [playerId per group, A first], picks: [{ player, group, by, at }],
//     started_at }
// `by` is the captain's id, or 'admin' when an admin picked for them.

/** 选人仪式 events always play in four groups (group size = players ÷ 4). */
export const DRAFT_GROUP_COUNT = 4;

/** Group size of a drafted event with `playerCount` players (the larger groups). */
export function draftGroupSize(playerCount) {
  return Math.ceil((Number(playerCount) || 0) / DRAFT_GROUP_COUNT);
}

/** The pick order of G groups as group numbers (1 = A): [1, G, G-1, …, 2]. */
export function draftOrder(groupCount) {
  const g = Math.max(1, Number(groupCount) || 1);
  const order = [1];
  for (let i = g; i >= 2; i -= 1) order.push(i);
  return order;
}

/** Group letter of a group number (1 = A). */
export function draftGroupLabel(group) {
  return String.fromCharCode(64 + Number(group));
}

/** A fresh draft: the captains are the top seeds, one per group. */
export function newDraft(captains, now = new Date()) {
  return {
    rev: 0,
    captains: [...captains].map(String),
    picks: [],
    started_at: new Date(now).toISOString(),
  };
}

/**
 * The draft without picks of players no longer in the event (`playerIds`).
 * Captains stay; `missingCaptains` lists those who left (an admin restarts).
 */
export function draftPrune(draft, playerIds) {
  if (!draft) return draft;
  const ids = new Set(playerIds.map(String));
  return {
    ...draft,
    picks: (draft.picks || []).filter((p) => ids.has(p.player)),
    missingCaptains: (draft.captains || []).filter((c) => !ids.has(c)),
  };
}

/** Players still to be picked, in the order given (`playerIds`: the event's players by seed). */
export function draftPool(draft, playerIds) {
  const taken = new Set([...(draft?.captains || []), ...(draft?.picks || []).map((p) => p.player)]);
  return playerIds.map(String).filter((id) => !taken.has(id));
}

/** The group picking next ({ group, captain, pick, round }), or null when the pool is empty. */
export function draftTurn(draft, playerIds) {
  if (!draft?.captains?.length || draft.missingCaptains?.length) return null;
  if (!draftPool(draft, playerIds).length) return null;
  const order = draftOrder(draft.captains.length);
  const pick = draft.picks.length;
  const group = order[pick % order.length];
  return { group, captain: draft.captains[group - 1], pick: pick + 1, round: Math.floor(pick / order.length) + 1 };
}

/** Members of each group in pick order: [{ group, label, captain, members: [id, …] }]. */
export function draftGroups(draft) {
  const groups = (draft?.captains || []).map((captain, i) => ({
    group: i + 1,
    label: draftGroupLabel(i + 1),
    captain,
    members: [captain],
  }));
  for (const p of draft?.picks || []) groups[p.group - 1]?.members.push(p.player);
  return groups;
}

/** Map player id -> group number, for the bracket generation. */
export function draftAssignment(draft) {
  const map = new Map();
  for (const g of draftGroups(draft)) for (const id of g.members) map.set(id, g.group);
  return map;
}

/** True when the draft covers exactly these players and nobody is left. */
export function draftComplete(draft, playerIds) {
  if (!draft?.captains?.length) return false;
  const ids0 = new Set(playerIds.map(String));
  if (draft.captains.some((c) => !ids0.has(c))) return false;
  const assigned = draftAssignment(draftPrune(draft, playerIds));
  const ids = playerIds.map(String);
  return ids.length === assigned.size && ids.every((id) => assigned.has(id));
}

/**
 * One step of the draft. `action`: 'pick' (with `player`) or 'undo' (the last
 * pick). `who`: { admin, id } of the caller; only the captain on turn or an
 * admin may pick, only an admin may undo. Returns { draft } (a new record,
 * rev + 1) or { error, status }.
 * @param {any} stored
 * @param {{ action: string, player?: any }} step
 * @param {{ playerIds: any[], who?: { admin?: boolean, id?: any }, now?: any }} ctx
 */
export function draftAct(stored, { action, player = null }, { playerIds, who = {}, now = new Date() }) {
  if (!stored?.captains?.length) return { error: '选人仪式还没有开始', status: 400 };
  const { missingCaptains, ...draft } = draftPrune(stored, playerIds);
  if (missingCaptains.length && action === 'pick') {
    return { error: '有种子选手已退出赛事，请管理员重新开始选人', status: 400 };
  }
  const next = { ...draft, picks: [...draft.picks], rev: (Number(draft.rev) || 0) + 1 };
  if (action === 'undo') {
    if (!who.admin) return { error: '只有管理员可以撤销', status: 403 };
    if (!next.picks.length) return { error: '还没有人被选', status: 400 };
    next.picks.pop();
    return { draft: next };
  }
  if (action !== 'pick') return { error: '未知操作', status: 400 };
  const turn = draftTurn(draft, playerIds);
  if (!turn) return { error: '所有选手都已分组', status: 400 };
  if (!who.admin && String(who.id || '') !== turn.captain) {
    return { error: `现在轮到 ${draftGroupLabel(turn.group)} 组的种子选人`, status: 403 };
  }
  const id = String(player ?? '');
  if (!draftPool(draft, playerIds).includes(id)) return { error: '这名选手不在待选名单里', status: 400 };
  next.picks.push({ player: id, group: turn.group, by: who.admin ? 'admin' : turn.captain, at: new Date(now).toISOString() });
  return { draft: next };
}
