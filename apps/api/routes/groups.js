// 「管理小组」 on the event page (repositories/group-assign-repo.js, rules in
// @potato-cup/shared/group-assign.js): the groups of a two-stage event, like
// Challonge. GET /tournaments/:id carries them as `group_count` and
// `group_assignment`.
//
// PUT /tournaments/:id/groups { count, groups: { playerId: n } | null, rev } (admins):
// the number of groups (added and deleted) and players placed by hand;
// `groups: null` goes back to automatic groups (snake order by seed). An
// admin runs a draft (选人) by placing the players one by one here.
// `rev` is the revision the page saw; another one answers 409.

import { requireAdmin } from '../lib/admin.js';
import { GroupAssignRepo } from '../repositories/group-assign-repo.js';

export default async function groupsRoutes(fastify) {
  const assigns = GroupAssignRepo(fastify.db);

  fastify.put('/tournaments/:id/groups', async (req) => {
    requireAdmin(fastify, req);
    const { groups = null, count = undefined, rev = null } = req.body || {};
    const out = await assigns.set(req.params.id, { groups, count, rev });
    if (out.error) {
      if (out.status === 409) {
        const err = fastify.httpErrors.conflict(out.error);
        err.group_assignment = out.group_assignment;
        throw err;
      }
      throw fastify.httpErrors.createError(out.status || 400, out.error);
    }
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'group_assignment', rev: out.group_assignment?.rev ?? null });
    return { group_assignment: out.group_assignment, group_count: out.group_count };
  });
}
