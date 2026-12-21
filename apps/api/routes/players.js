// Player profiles: list / detail, activity, create or update, rename (as a
// merge into a new ID), delete and merge. Device keys are in
// player-keys.js, registrations in registrations.js, statistics in
// player-stats.js.

import { cached } from '../lib/ladder-cache.js';
import { duplicatePairs, lookupPlayerName } from '../lib/player-lookup.js';
import { PlayerRepo } from '../repositories/player-repo.js';
import { TournamentRepo } from '../repositories/tournament-repo.js';
import { canSeeContactsRequest, isAdminRequest, requireAdmin, requireSelfOrAdmin } from '../lib/admin.js';
import { contactOk, contactProblem, parseContact, CONTACT_REQUIRED } from '../lib/contact.js';
import { contactFor, publicPlayer, withSpadedCount } from '../lib/player-privacy.js';
import { normalizeStatsharkId } from '@potato-cup/shared/spaded.js';


export default async function playersRoutes(fastify) {
  const repo = PlayerRepo(fastify.db);
  const events = TournamentRepo(fastify.db);

  // Profile changes show on every event that isn't finished yet.
  async function notifyActiveEvents(message) {
    for (const id of await events.unfinishedIds()) fastify.tournamentEvents.emit(`update:${id}`, message);
  }

  // IP addresses only for admins, QQ / Discord only for signed-in players
  // and admins (lib/player-privacy.js).
  fastify.get('/players', async (req) => {
    const admin = isAdminRequest(req);
    const contacts = await canSeeContactsRequest(fastify, req);
    return (await repo.list()).map((p) => contactFor(publicPlayer(p, admin), contacts));
  });

  // Every player's event count, last event and key, cached like the ladder
  // (dropped after any write, 5 minutes at most): the lookup runs while
  // people type. Used by the sign-in lookup and the duplicate finder.
  function playerIndex() {
    return cached(fastify.db, 'player-lookup', () => repo.lookupIndex());
  }

  // Sign-in help: whether a typed name is already a player (exactly, as an
  // old ID, or nearly), with how many events they played. No contact data.
  fastify.get('/players/lookup', async (req) => {
    const name = String(req.query?.name || '').trim().slice(0, 64);
    if (!name) return { exact: null, alias: null, similar: [] };
    const { rows, aliases } = await playerIndex();
    return lookupPlayerName(name, rows, aliases);
  });

  // Admins: likely duplicate players (lib/player-lookup.js duplicatePairs),
  // without the pairs marked as different people.
  fastify.get('/players/duplicates', async (req) => {
    requireAdmin(fastify, req);
    const [{ rows }, dismissed] = await Promise.all([playerIndex(), repo.notDuplicates()]);
    return { pairs: duplicatePairs(rows, dismissed) };
  });

  // Admins: "not the same person" for a suggested pair.
  fastify.post('/players/not-duplicates', async (req) => {
    requireAdmin(fastify, req);
    const ids = [String(req.body?.a || ''), String(req.body?.b || '')].sort();
    if (!ids[0] || !ids[1] || ids[0] === ids[1]) throw fastify.httpErrors.badRequest('a and b must be two player IDs');
    await repo.markNotDuplicate(ids[0], ids[1]);
    return { ok: true };
  });

  // The events a player is signed up for that haven't finished (the lobby
  // puts them first). Rosters are public, so no sign-in is needed.
  fastify.get('/players/:id/active-events', async (req, reply) => {
    const rows = await repo.activeEvents(String(req.params.id || '').slice(0, 100));
    reply.header('Cache-Control', 'no-store');
    return { events: rows };
  });

  fastify.get('/players/:id', async (req) => {
    const p = await repo.getById(req.params.id);
    if (!p) throw fastify.httpErrors.notFound('Player not found');
    return {
      ...contactFor(publicPlayer(p, isAdminRequest(req)), await canSeeContactsRequest(fastify, req)),
      tournaments: await repo.getTournaments(req.params.id)
    };
  });

  fastify.post('/players/:id/touch', async (req) => {
    const id = String(req.params.id || '').trim();
    if (!id) throw fastify.httpErrors.badRequest('id is required');
    await requireSelfOrAdmin(fastify, req, id);
    return withSpadedCount(await repo.touch(id));
  });

  fastify.post('/players/:id/change-id', async (req) => {
    requireAdmin(fastify, req);
    const { id: oldId } = req.params;
    const { newId } = req.body;
    if (!newId) throw fastify.httpErrors.badRequest('newId is required');

    const existing = await repo.getById(newId);
    if (existing) throw fastify.httpErrors.conflict('New Player ID already exists');

    const oldPlayer = await repo.getById(oldId);
    if (!oldPlayer) throw fastify.httpErrors.notFound('Old player not found');

    // A rename is a merge into a fresh record: everything (registrations,
    // matches, votes, device key, profile) moves over and the old
    // id is kept as an alias (player_aliases).
    await repo.rename(oldId, newId, oldPlayer.last_ip);

    await notifyActiveEvents({ type: 'player_id_changed', oldId, newId });

    return { success: true, oldId, newId };
  });

  fastify.delete('/players/:id', async (req) => {
    requireAdmin(fastify, req);
    const { id } = req.params;
    
    const p = await repo.getById(id);
    if (!p) throw fastify.httpErrors.notFound('Player not found');

    // Players who have played can only be merged, not deleted.
    if (await repo.hasPlayed(id)) {
      throw fastify.httpErrors.badRequest('该选手已经在对阵比赛中出场，无法直接删除。请使用“合并选手”功能将此选手合并到正确的选手中。');
    }

    await repo.remove(id);

    await notifyActiveEvents({ type: 'player_deleted', id });

    return { success: true };
  });

  fastify.post('/players/:id/merge', async (req) => {
    requireAdmin(fastify, req);
    const { id: oldId } = req.params;
    const { targetId } = req.body;
    if (!targetId) throw fastify.httpErrors.badRequest('targetId is required');
    
    const oldPlayer = await repo.getById(oldId);
    const targetPlayer = await repo.getById(targetId);
    if (!oldPlayer) throw fastify.httpErrors.notFound('Source player not found');
    if (!targetPlayer) throw fastify.httpErrors.notFound('Target player not found');
    if (oldId === targetId) throw fastify.httpErrors.badRequest('Cannot merge a player into themselves');

    await repo.merge(oldId, targetId);

    await notifyActiveEvents({ type: 'player_merged', oldId, targetId });

    return { success: true };
  });

  fastify.post('/players', async (req) => {
    const { id, flag, team, link, battle_tags, tournament_id, statshark_id } = req.body;
    if (!id) throw fastify.httpErrors.badRequest('id is required');
    await requireSelfOrAdmin(fastify, req, id);

    let battleTagsStr = '{}';
    if (battle_tags) {
      battleTagsStr = typeof battle_tags === 'string' ? battle_tags : JSON.stringify(battle_tags);
    }
    // Contact: valid when given; players saving their own profile need one.
    const contact = parseContact(battleTagsStr);
    const problem = contactProblem(contact);
    if (problem) throw fastify.httpErrors.badRequest(problem);
    if (!isAdminRequest(req) && !(await contactOk(fastify.db, id, battleTagsStr))) {
      throw fastify.httpErrors.badRequest(CONTACT_REQUIRED);
    }

    // Nationality: a two-letter code; players saving their own profile pick one.
    const flagCode = String(flag ?? '').trim().toLowerCase();
    if (flagCode && !/^[a-z]{2}$/.test(flagCode)) throw fastify.httpErrors.badRequest('国籍代码无效');
    if (!flagCode && !isAdminRequest(req)) throw fastify.httpErrors.badRequest('请选择国籍 / 地区');

    // Statshark id (or profile link): left out = unchanged, '' = removed.
    let statshark;
    if (statshark_id !== undefined && statshark_id !== null) {
      statshark = normalizeStatsharkId(statshark_id);
      if (statshark === null) throw fastify.httpErrors.badRequest('Statshark ID 应为数字，或者 statshark.net/player/ 后面的那串数字');
    }

    const requesterIdRaw = req.headers['x-player-id'];
    const requesterId = requesterIdRaw ? decodeURIComponent(requesterIdRaw) : undefined;
    const lastIp = (requesterId === id) ? req.ip : null;
    const updatedPlayer = await repo.upsert(id, flagCode, team, link, battleTagsStr, lastIp, statshark);

    if (tournament_id) {
      await repo.setEventTeam(tournament_id, id, team);

      // Trigger real-time broadcast
      fastify.tournamentEvents.emit(`update:${tournament_id}`, { type: 'player_updated', id });
    } else {
      await notifyActiveEvents({ type: 'player_updated', id });
    }

    return withSpadedCount(updatedPlayer);
  });
}
