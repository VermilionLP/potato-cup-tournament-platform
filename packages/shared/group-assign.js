// Groups of a two-stage event (小组赛 + 淘汰赛), the way the 「管理小组」
// tab of the event page forms them (the server's match generation and the
// page use these functions, so the preview and the start agree):
// - automatically: players in seed order dealt to the groups in snake order
//   (A B C D D C B A …);
// - by hand: an admin puts players into groups (`tournaments.group_assignment`,
//   `{ rev, groups: { playerId: groupNumber } }`); players nobody placed
//   (late sign-ups, or the admin placed only some) are added in seed order to
//   the group with the fewest players (the first such group on a tie).
// 选人仪式 events form their groups by the draft instead (group-draft.js).
//
// How many groups (like Challonge): admins add and delete groups in
// 「管理小组」 (`tournaments.group_count`, migration 065); the bracket
// settings only say how many advance from each group. A new event has two
// groups (A, B). Events from before migration 065 that still have a group
// size (`swiss_group_size`) and no count get ceil(players / size).

/** Groups when nothing was set (Challonge starts with A and B). */
export const DEFAULT_GROUP_COUNT = 2;
/** Most groups an event can have (A–Z). */
export const MAX_GROUP_COUNT = 26;

/**
 * Number of groups of a two-stage event (not 选人仪式, which always has
 * four) with `playerCount` players: `t` = { group_count, swiss_group_size }.
 */
export function eventGroupCount(t, playerCount) {
  const stored = Number(t?.group_count);
  if (Number.isInteger(stored) && stored >= 1) return Math.min(stored, MAX_GROUP_COUNT);
  const size = Number(t?.swiss_group_size) || 0;
  const n = Number(playerCount) || 0;
  if (size && n > 0) return Math.max(1, Math.ceil(n / size));
  return DEFAULT_GROUP_COUNT;
}

/**
 * The placements after deleting group `group` (1-based) of `count`: its
 * players are no longer placed (they join the smallest group again) and the
 * groups after it move up a letter. Returns the new { playerId: n }.
 */
export function deleteGroup(groups, group, count) {
  const out = {};
  for (const [id, g] of Object.entries(groups || {})) {
    const n = Number(g);
    if (n === group || n < 1 || n > count) continue;
    out[id] = n > group ? n - 1 : n;
  }
  return out;
}

/** Players (ids, in seed order) to groups in snake order. Returns Map id -> group (1-based). */
export function snakeGroups(idsBySeed, groupCount) {
  const count = Math.max(1, Number(groupCount) || 1);
  const result = new Map();
  idsBySeed.forEach((id, i) => {
    const row = Math.floor(i / count);
    const col = i % count;
    result.set(String(id), row % 2 === 0 ? col + 1 : count - col);
  });
  return result;
}

/**
 * The hand-placed groups that still apply: players still in the event, in a
 * group 1..groupCount. Returns { playerId: group } (possibly empty).
 */
export function cleanAssignment(groups, playerIds, groupCount) {
  const ids = new Set(playerIds.map(String));
  const count = Math.max(1, Number(groupCount) || 1);
  const out = {};
  for (const [id, g] of Object.entries(groups || {})) {
    const n = Number(g);
    if (ids.has(id) && Number.isInteger(n) && n >= 1 && n <= count) out[id] = n;
  }
  return out;
}

/**
 * The groups the event will play: `assignment` is the stored record (or null
 * for automatic groups). Returns Map id -> group for every player.
 */
export function resolveGroups(idsBySeed, groupCount, assignment) {
  const ids = idsBySeed.map(String);
  const count = Math.max(1, Number(groupCount) || 1);
  const placed = cleanAssignment(assignment?.groups, ids, count);
  if (!assignment || !Object.keys(placed).length) return snakeGroups(ids, count);
  const result = new Map();
  const sizes = Array(count).fill(0);
  for (const id of ids) {
    if (placed[id] === undefined) continue;
    result.set(id, placed[id]);
    sizes[placed[id] - 1] += 1;
  }
  for (const id of ids) {
    if (result.has(id)) continue;
    let best = 0;
    for (let g = 1; g < count; g += 1) if (sizes[g] < sizes[best]) best = g;
    result.set(id, best + 1);
    sizes[best] += 1;
  }
  return result;
}

/** Group sizes [size of A, size of B, …] of a resolved Map. */
export function groupSizes(groups, groupCount) {
  const sizes = Array(Math.max(1, Number(groupCount) || 1)).fill(0);
  for (const g of groups.values()) if (sizes[g - 1] !== undefined) sizes[g - 1] += 1;
  return sizes;
}

/**
 * Checks a hand assignment sent by an admin: `groups` must map players of the
 * event to whole group numbers 1..groupCount. Returns an error text or null.
 */
export function assignmentProblem(groups, playerIds, groupCount) {
  if (groups === null) return null;
  if (typeof groups !== 'object' || Array.isArray(groups)) return '分组格式不对';
  const ids = new Set(playerIds.map(String));
  for (const [id, g] of Object.entries(groups)) {
    if (!ids.has(id)) return `选手 ${id} 没有报名这场赛事`;
    const n = Number(g);
    if (!Number.isInteger(n) || n < 1 || n > groupCount) return `组号必须是 1–${groupCount}`;
  }
  return null;
}
