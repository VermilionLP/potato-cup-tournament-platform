// 「管理小组」: the groups of a two-stage event, like
// Challonge: how many there are (tournaments.group_count, migration 065;
// admins add and delete groups) and who is in which group
// (tournaments.group_assignment, migration 064: NULL = nobody placed yet;
// else { rev, groups: { playerId: n } }; the groups start empty).
// Rules in @potato-cup/shared/group-assign.js; the bracket preview and the
// start build the groups from it (repositories/match/generation.js).

import { MAX_GROUP_COUNT, assignmentProblem, cleanAssignment, eventGroupCount, groupSizes, resolveGroups, unplacedIds } from '@potato-cup/shared/group-assign.js';
import { assignedGroupsProblem } from '../lib/group-stage.js';
import { inTransaction } from '../lib/transaction.js';
import { MatchRepo } from './match-repo.js';

/**
 * Why the groups can't be played, or null: someone isn't in a group yet, or
 * a group is too small. `t`: the event row; `idsBySeed`: who will play, in
 * seed order.
 */
export function assignedStartProblem(t, idsBySeed) {
  if (!t?.playoff_format) return null;
  const count = eventGroupCount(t, idsBySeed.length);
  const waiting = unplacedIds(idsBySeed, count, t.group_assignment).length;
  if (waiting) return `还有 ${waiting} 名选手没有分组，请先在「管理小组」里分配`;
  const groups = resolveGroups(idsBySeed, count, t.group_assignment);
  return assignedGroupsProblem(groupSizes(groups, count), {
    format: t.format,
    rounds: t.swiss_rounds,
    perGroup: t.advance_per_group,
  });
}

/** The event's player ids in seed order. */
export async function seededIds(db, tournamentId) {
  const res = await db.query(
    `SELECT player_id FROM axsuck.tournament_players WHERE tournament_id = $1
     ORDER BY seed IS NULL, seed ASC, registered_at ASC`,
    [tournamentId],
  );
  return res.rows.map((r) => r.player_id);
}

export function GroupAssignRepo(db) {
  const matches = MatchRepo(db);

  /**
   * Save the groups: `count` (the number of groups; undefined keeps it) and
   * who is in which group (`groups`: { playerId: n }, or null to empty them). Returns { group_assignment, group_count } or { error, status }
   * (409 with the current record when `rev` is stale).
   */
  async function set(tournamentId, { groups, count: newCount = undefined, rev = null }) {
    const out = await inTransaction(db, async (client) => {
      const t = (await client.query(
        `SELECT status, playoff_format, swiss_group_size, group_count, group_assignment
           FROM axsuck.tournaments WHERE id = $1 FOR UPDATE`,
        [tournamentId],
      )).rows[0];
      if (!t) return { error: 'Tournament not found', status: 404 };
      if (!t.playoff_format) return { error: '只有小组赛 + 淘汰赛的赛事才有小组', status: 400 };
      if (t.status !== 'registration' && t.status !== 'voting') return { error: '开赛后不能再改分组', status: 400 };
      const current = t.group_assignment;
      if (current && rev !== null && rev !== undefined && Number(rev) !== Number(current.rev)) {
        return { error: '分组刚刚有了变化，已刷新为最新状态', status: 409, group_assignment: current };
      }
      const ids = await seededIds(client, tournamentId);
      let count = eventGroupCount(t, ids.length);
      if (newCount !== undefined && newCount !== null) {
        const n = Number(newCount);
        if (!Number.isInteger(n) || n < 1 || n > MAX_GROUP_COUNT) return { error: `小组数必须是 1–${MAX_GROUP_COUNT}`, status: 400 };
        count = n;
      }
      const problem = assignmentProblem(groups, ids, count);
      if (problem) return { error: problem, status: 400 };
      const placed = groups === null ? {} : cleanAssignment(groups, ids, count);
      const next = Object.keys(placed).length
        ? { rev: (Number(current?.rev) || 0) + 1, groups: placed }
        : null;
      await client.query(
        'UPDATE axsuck.tournaments SET group_assignment = $2::jsonb, group_count = $3 WHERE id = $1',
        [tournamentId, next && JSON.stringify(next), count],
      );
      return { group_assignment: next, group_count: count };
    });
    // The bracket preview follows the groups.
    if (!out.error) await matches.generateBracket(tournamentId).catch(() => {});
    return out;
  }

  return { set };
}
