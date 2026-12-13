import { VoteRepo } from '../repositories/vote-repo.js';
import { CustomVoteRepo } from '../repositories/custom-vote-repo.js';
import { TournamentRepo } from '../repositories/tournament-repo.js';
import { PlayerRepo } from '../repositories/player-repo.js';
import { resolvePlayerId, resolveRequester } from '../lib/identity.js';

/**
 * proposed_time is TEXT with a unique index, so '2026-12-17T20:30' and
 * '2026-12-17T20:30:00' used to be different rows for the same slot - and an unvote
 * carrying the first form never matched the second. One slot, one string.
 */
function normaliseSlot(value) {
  return String(value || '').replace(" ", "T").slice(0, 16);
}

export default async function votesRoutes(fastify) {
  const repo = VoteRepo(fastify.db);
  const customRepo = CustomVoteRepo(fastify.db);
  const tourneyRepo = TournamentRepo(fastify.db);
  const playerRepo = PlayerRepo(fastify.db);

  fastify.get('/tournaments/:id/votes', async (req) => {
    const t = await tourneyRepo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    return await repo.getByTournament(req.params.id);
  });

  fastify.post('/tournaments/:id/vote', async (req) => {
    const { player_id: rawPlayerId, proposed_time } = req.body;
    if (!rawPlayerId || !proposed_time) {
      throw fastify.httpErrors.badRequest('player_id and proposed_time are required');
    }
    const player_id = await resolvePlayerId(fastify, req, rawPlayerId);
    const t = await tourneyRepo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    if (t.status !== 'voting' && t.status !== 'registration') {
      throw fastify.httpErrors.badRequest('Voting is not open');
    }
    const existingPlayer = await playerRepo.getById(player_id);
    const requesterId = await resolveRequester(fastify, req);
    const lastIp = (requesterId === player_id) ? req.ip : null;

    if (!existingPlayer) {
      await playerRepo.upsert(player_id, 'cn', '', '', '{}', lastIp);
    } else {
      if (requesterId === player_id) {
        await fastify.playerRepo.setLastIp(player_id, req.ip);
      }
    }
    const result = await repo.upsert(req.params.id, player_id, normaliseSlot(proposed_time));

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'vote_submitted', player_id, proposed_time });

    return result;
  });

  fastify.delete('/tournaments/:id/votes/past', async (req) => {
    const t = await tourneyRepo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const deleted = await repo.deletePast(req.params.id);
    if (deleted > 0) {
      fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'past_votes_removed', deleted });
    }
    return { deleted };
  });

  fastify.delete('/tournaments/:id/vote', async (req) => {
    const { player_id: rawPlayerId, proposed_time } = req.body;
    if (!rawPlayerId) throw fastify.httpErrors.badRequest('player_id is required');
    const player_id = await resolvePlayerId(fastify, req, rawPlayerId);
    await repo.removeVote(req.params.id, player_id, proposed_time ? normaliseSlot(proposed_time) : null);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'vote_removed', player_id });

    return await repo.getByTournament(req.params.id);
  });

  fastify.post('/tournaments/:id/custom-vote', async (req) => {
    const { player_id: rawPlayerId, topic, value } = req.body;
    if (!rawPlayerId || !topic || !value) {
      throw fastify.httpErrors.badRequest('player_id, topic and value are required');
    }
    const player_id = await resolvePlayerId(fastify, req, rawPlayerId);
    const t = await tourneyRepo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    if (t.status !== 'voting' && t.status !== 'registration') {
      throw fastify.httpErrors.badRequest('Voting is not open');
    }
    const existingPlayer = await playerRepo.getById(player_id);
    const requesterId = await resolveRequester(fastify, req);
    const lastIp = (requesterId === player_id) ? req.ip : null;

    if (!existingPlayer) {
      await playerRepo.upsert(player_id, 'cn', '', '', '{}', lastIp);
    } else {
      if (requesterId === player_id) {
        await fastify.playerRepo.setLastIp(player_id, req.ip);
      }
    }
    const result = await customRepo.upsert(req.params.id, player_id, topic, value);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'custom_vote_submitted', player_id, topic, value });

    return result;
  });

  fastify.delete('/tournaments/:id/custom-vote', async (req) => {
    const { player_id: rawPlayerId, topic, value } = req.body;
    if (!rawPlayerId || !topic || !value) {
      throw fastify.httpErrors.badRequest('player_id, topic and value are required');
    }
    // player_id has to be resolved here as well - reading it straight from the body left
    // the handler referring to a binding that does not exist, so every unvote was a 500.
    const player_id = await resolvePlayerId(fastify, req, rawPlayerId);
    await customRepo.removeVote(req.params.id, player_id, topic, value);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'custom_vote_removed', player_id, topic, value });

    return { success: true };
  });
}