// 选人仪式 (group draft) on the event page: the rules shared with the server
// (@potato-cup/shared/group-draft.js) plus what the page shows: the groups as
// picked, the pool, whose turn it is and why the event can't start yet.

import {
  draftComplete,
  draftGroupLabel,
  draftGroups,
  draftOrder,
  draftPool,
  draftPrune,
  draftTurn,
} from "@potato-cup/shared/group-draft.js";

export { draftGroupLabel, draftOrder };

/** Whether the event forms its groups by 选人仪式. */
export const usesGroupDraft = (t) => Boolean(t?.group_draft_enabled && t?.playoff_format);

/** "A → D → C → B" for G groups. */
export const draftOrderText = (groupCount) => draftOrder(groupCount).map(draftGroupLabel).join(" → ");

/**
 * The draft as the page shows it, or null before it starts. `players`: the
 * event's players (with `seed`). Returns { groups, pool, turn, complete,
 * missingCaptains, order, rev, picks }.
 */
export function draftView(t, players = t?.players || []) {
  const stored = t?.group_draft;
  if (!stored?.captains?.length) return null;
  const bySeed = [...players].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9));
  const ids = bySeed.map((p) => p.id);
  const draft = draftPrune(stored, ids);
  return {
    rev: stored.rev,
    picks: draft.picks,
    order: draftOrderText(draft.captains.length),
    groups: draftGroups(draft),
    pool: draftPool(draft, ids),
    turn: draftTurn(draft, ids),
    complete: draftComplete(stored, ids),
    missingCaptains: draft.missingCaptains,
  };
}

/** Why the event can't start yet because of the draft, or null (mirrors the server). */
export function draftStartMessage(t) {
  if (!usesGroupDraft(t)) return null;
  const view = draftView(t);
  if (!view) return "这场赛事用选人仪式分组，请先开始并完成选人";
  if (view.missingCaptains.length) return "有种子选手已不在赛事中，请重新开始选人";
  if (!view.complete) return `选人仪式还没有完成（还有 ${view.pool.length} 人未分组）`;
  return null;
}
