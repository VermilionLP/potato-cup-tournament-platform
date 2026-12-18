// 「管理小组」 on the event page: the groups of a two-stage event (not 选人仪式,
// see #lib/group-draft.js) as the server will form them, automatically in
// snake order by seed or placed by hand (@potato-cup/shared/group-assign.js,
// stored in `group_assignment`), and why hand-placed groups can't be played.

import { cleanAssignment, groupSizes, resolveGroups } from "@potato-cup/shared/group-assign.js";
import { groupBracketProblem, groupCountFor, groupLabel, isAutoRounds, roundRobinRounds } from "#lib/tournament.js";

/** Player ids in seed order. */
const idsBySeed = (players = []) =>
  [...players].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9)).map((p) => p.id);

/**
 * The groups as the start would make them: { count, manual, placed, groups:
 * [{ group, label, members: [id] }] }. `placed`: { id: n } placed by hand
 * (everyone else is added automatically). `assignment` overrides the stored one.
 */
export function groupsView(t, assignment = t?.group_assignment) {
  const ids = idsBySeed(t?.players);
  const count = groupCountFor(ids.length, t?.swiss_group_size);
  const placed = cleanAssignment(assignment?.groups, ids, count);
  const map = resolveGroups(ids, count, assignment);
  const groups = Array.from({ length: count }, (_, i) => ({ group: i + 1, label: groupLabel(i + 1), members: /** @type {string[]} */ ([]) }));
  for (const id of ids) groups[(map.get(id) || 1) - 1].members.push(id);
  return { count, manual: Object.keys(placed).length > 0, placed, groups, sizes: groupSizes(map, count) };
}

/** Why hand-placed groups (uneven sizes) can't be played, or null (before the start); mirrors the server. */
export function assignedGroupsMessage(t) {
  if (!t?.playoff_format || t.group_draft_enabled || !t.group_assignment) return null;
  if (t.status !== "registration" && t.status !== "voting") return null;
  const { sizes } = groupsView(t);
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
