// 选人仪式 (group draft) of two-stage events (repositories/group-draft-repo.js,
// rules in @potato-cup/shared/group-draft.js): a way of forming the groups
// during registration. GET /tournaments/:id carries it as `group_draft`.
//
// POST /tournaments/:id/group-draft { action: 'start' | 'pick' | 'undo', player, rev }
// - start: an admin (re)starts it with the current top seeds as captains;
// - pick: the captain whose turn it is (with their device key), or an admin
//   for them;
// - undo: an admin takes back the last pick.
// `rev` is the draft revision the page saw; another one answers 409.
//
// PUT /tournaments/:id/groups { count, groups: { playerId: n } | null, rev } (admins):
// 「管理小组」 of other two-stage events: the number of groups (added and
// deleted like Challonge) and players placed by hand
// (repositories/group-assign-repo.js); `groups: null` goes back to automatic groups.

import { getRequesterId, isAdminRequest, requireAdmin, requireSelfOrAdmin } from '../lib/admin.js';
import { GroupAssignRepo } from '../repositories/group-assign-repo.js';
import { GroupDraftRepo } from '../repositories/group-draft-repo.js';

export default async function groupDraftRoutes(fastify) {
  const drafts = GroupDraftRepo(fastify.db);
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

  fastify.post('/tournaments/:id/group-draft', async (req) => {
    const { action, player = null, rev = null } = req.body || {};
    if (!['start', 'pick', 'undo'].includes(action)) throw fastify.httpErrors.badRequest('action must be start, pick or undo');
    const admin = isAdminRequest(req);
    const id = getRequesterId(req);
    // Players act for themselves only (device key checked); the draft
    // decides whether it is their turn.
    if (!admin) await requireSelfOrAdmin(fastify, req, id ?? null);
    const out = await drafts.act(req.params.id, { action, player, rev }, { admin, id });
    if (out.error) {
      if (out.status === 409) {
        const err = fastify.httpErrors.conflict(out.error);
        err.draft = out.draft;
        throw err;
      }
      throw fastify.httpErrors.createError(out.status || 400, out.error);
    }
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'group_draft', rev: out.draft.rev });
    return { group_draft: out.draft };
  });
}
