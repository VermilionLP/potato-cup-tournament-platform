// 「管理小组」: groups of a two-stage event placed by hand (not 选人仪式
// events). Stored in tournaments.group_assignment (migration 064):
// NULL = automatic (snake order by seed), else { rev, groups: { playerId: n } }.
// Rules in @potato-cup/shared/group-assign.js; the bracket preview and the
// start build the groups from it (repositories/match/generation.js).

import { assignmentProblem, cleanAssignment, groupSizes, resolveGroups } from '@potato-cup/shared/group-assign.js';
import { assignedGroupsProblem, groupCountFor } from '../lib/group-stage.js';
import { inTransaction } from '../lib/transaction.js';
import { MatchRepo } from './match-repo.js';

/**
 * Why hand-placed groups can't be played, or null. `t`: the event row;
 * `idsBySeed`: who will play, in seed order.
 */
export function assignedStartProblem(t, idsBySeed) {
  if (!t?.playoff_format || t.group_draft_enabled || !t.group_assignment) return null;
  const count = groupCountFor(idsBySeed.length, t.swiss_group_size);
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
   * Save the hand-placed groups (`groups`: { playerId: n }, or null for
   * automatic groups). Returns { group_assignment } or { error, status }
   * (409 with the current record when `rev` is stale).
   */
  async function set(tournamentId, { groups, rev = null }) {
    const out = await inTransaction(db, async (client) => {
      const t = (await client.query(
        `SELECT status, playoff_format, swiss_group_size, group_draft_enabled, group_assignment
           FROM axsuck.tournaments WHERE id = $1 FOR UPDATE`,
        [tournamentId],
      )).rows[0];
      if (!t) return { error: 'Tournament not found', status: 404 };
      if (!t.playoff_format) return { error: '只有小组赛 + 淘汰赛的赛事才有小组', status: 400 };
      if (t.group_draft_enabled) return { error: '这场赛事用选人仪式分组', status: 400 };
      if (t.status !== 'registration' && t.status !== 'voting') return { error: '开赛后不能再改分组', status: 400 };
      const current = t.group_assignment;
      if (current && rev !== null && rev !== undefined && Number(rev) !== Number(current.rev)) {
        return { error: '分组刚刚有了变化，已刷新为最新状态', status: 409, group_assignment: current };
      }
      const ids = await seededIds(client, tournamentId);
      const count = groupCountFor(ids.length, t.swiss_group_size);
      const problem = assignmentProblem(groups, ids, count);
      if (problem) return { error: problem, status: 400 };
      const placed = groups === null ? {} : cleanAssignment(groups, ids, count);
      const next = Object.keys(placed).length
        ? { rev: (Number(current?.rev) || 0) + 1, groups: placed }
        : null;
      await client.query('UPDATE axsuck.tournaments SET group_assignment = $2::jsonb WHERE id = $1', [tournamentId, next && JSON.stringify(next)]);
      return { group_assignment: next };
    });
    // The bracket preview follows the groups.
    if (!out.error) await matches.generateBracket(tournamentId).catch(() => {});
    return out;
  }

  return { set };
}
