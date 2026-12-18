// 「管理小组」 on the event page: the groups of a two-stage event as an admin
// placed them (they start empty; @potato-cup/shared/group-assign.js, stored
// in `group_assignment`), who is still 未分配, and why the event can't
// start with them yet.

import { cleanAssignment, eventGroupCount, groupSizes, resolveGroups, snakeGroups, unplacedIds } from "@potato-cup/shared/group-assign.js";
import { groupBracketProblem, groupLabel, isAutoRounds, roundRobinRounds } from "#lib/event/tournament.js";

export { DEFAULT_GROUP_COUNT, MAX_GROUP_COUNT, deleteGroup } from "@potato-cup/shared/group-assign.js";

/**
 * Number of groups of a two-stage event as the page shows it: once the groups exist (preview or started) the groups the players are in;
 * else the count set in 「管理小组」 (two by default).
 */
export function groupCountOf(t) {
  const players = t?.players || [];
  const played = Math.max(0, ...players.map((p) => Number(p.swiss_group) || 0));
  if (t?.status !== "registration" && t?.status !== "voting" && played) return played;
  return eventGroupCount(t, players.length);
}

/** Player ids in seed order. */
const idsBySeed = (players = []) =>
  [...players].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9)).map((p) => p.id);

/**
 * The groups so far: { count, placed, unplaced, groups: [{ group, label,
 * members: [id] }], sizes }. `placed`: { id: n }; `unplaced`: ids in seed
 * order not in a group yet. `assignment` overrides the stored one.
 */
export function groupsView(t, assignment = t?.group_assignment) {
  const ids = idsBySeed(t?.players);
  const count = eventGroupCount(t, ids.length);
  const placed = cleanAssignment(assignment?.groups, ids, count);
  const map = resolveGroups(ids, count, assignment);
  const groups = Array.from({ length: count }, (_, i) => ({ group: i + 1, label: groupLabel(i + 1), members: /** @type {string[]} */ ([]) }));
  for (const [id, g] of map) groups[g - 1].members.push(id);
  return { count, placed, unplaced: unplacedIds(ids, count, assignment), groups, sizes: groupSizes(map, count) };
}

/** Everyone in snake order by seed (「按种子自动分组」): { id: n }. */
export function snakeAssignment(t, count) {
  return Object.fromEntries(snakeGroups(idsBySeed(t?.players), count));
}

/** Why the groups (hand-placed ones can be uneven) can't be played, or null (before the start); mirrors the server. */
export function assignedGroupsMessage(t) {
  if (!t?.playoff_format) return null;
  if (t.status !== "registration" && t.status !== "voting") return null;
  const { sizes, unplaced } = groupsView(t);
  if (unplaced.length) return `还有 ${unplaced.length} 名选手没有分组，请先在「管理小组」里分配`;
  const k = Number(t.advance_per_group) || 0;
  for (let i = 0; i < sizes.length; i += 1) {
    const size = sizes[i];
    const label = groupLabel(i + 1);
    if (size < 2) return `${label} 组只有 ${size} 人，每组至少需要 2 人`;
    if (t.format === "swiss") {
      if (k > size) return `每组晋级 ${k} 人，但 ${label} 组只有 ${size} 人`;
      if (!isAutoRounds(t.swiss_rounds) && Number(t.swiss_rounds) > roundRobinRounds(size)) {
        return `${label} 组只有 ${size} 人，最多只能打 ${roundRobinRounds(size)} 轮瑞士轮（当前设置 ${t.swiss_rounds} 轮）`;
      }
    } else {
      const problem = groupBracketProblem(t.format, size, k);
      if (problem) return `${label} 组（${size} 人）：${problem}`;
    }
  }
  return null;
}
