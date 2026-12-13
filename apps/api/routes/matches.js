import { MatchRepo } from '../repositories/match-repo.js';
import { withTransaction } from '../lib/transaction.js';

export default async function matchesRoutes(fastify) {
  const repo = MatchRepo(fastify.db);

  fastify.post('/tournaments/:id/matches/:matchId/result', {
    schema: {
      body: {
        type: 'object',
        required: ['score1', 'score2'],
        properties: {
          score1: { type: 'integer', minimum: 0, maximum: 99 },
          score2: { type: 'integer', minimum: 0, maximum: 99 },
        },
        additionalProperties: false,
      },
    },
  }, async (req) => {
    const { score1, score2 } = req.body;
    const match = await repo.getById(parseInt(req.params.matchId));
    if (!match) throw fastify.httpErrors.notFound('Match not found');

    const updated = await repo.submitResult(match.id, score1, score2);
    const advanced = await repo.advanceWinner(req.params.id, match.id);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_result_submitted', matchId: match.id });

    return { match: updated, advanced };
  });

  fastify.post('/tournaments/:id/matches/:matchId/walkover', async (req) => {
    const { winner_id } = req.body;
    if (!winner_id) throw fastify.httpErrors.badRequest('winner_id is required');

    const match = await repo.getById(parseInt(req.params.matchId));
    if (!match) throw fastify.httpErrors.notFound('Match not found');

    await repo.markWalkover(match.id, winner_id);

    const updated = await repo.getById(match.id);
    const advanced = await repo.advanceWinner(req.params.id, match.id);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_walkover_submitted', matchId: match.id });

    return { match: updated, advanced };
  });

  fastify.post('/tournaments/:id/matches/manual', async (req) => {
    const { round, position, player1_id, player2_id } = req.body;
    if (round == null || position == null) {
      throw fastify.httpErrors.badRequest('round and position are required');
    }
    const match = await repo.create({
      tournament_id: req.params.id,
      round,
      position,
      player1_id,
      player2_id
    });

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_created', matchId: match.id });

    return match;
  });

  fastify.post('/tournaments/:id/late-entry', async (req) => {
    const player_id = String(req.body?.player_id || '').trim();
    if (!player_id) throw fastify.httpErrors.badRequest('player_id is required');

    const result = await repo.addLateEntry(req.params.id, player_id);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, {
      type: 'late_entry',
      player_id,
      matchId: result.match.id,
    });

    return result;
  });

  fastify.delete('/tournaments/:id/matches', async (req) => {
    await repo.clearMatches(req.params.id);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'matches_cleared' });

    return { success: true };
  });

  fastify.post('/tournaments/:id/matches/:matchId/rollback', async (req) => {
    const matchId = parseInt(req.params.matchId);
    const match = await repo.getById(matchId);
    if (!match) throw fastify.httpErrors.notFound('Match not found');

    // The recursive rollback closes over this client, so it runs inside the same
    // transaction without any change to its own logic.
    await withTransaction(fastify.db, async (client) => {

      async function recursiveRollback(mId) {
        const mRes = await client.query('SELECT * FROM axsuck.matches WHERE id = $1', [mId]);
        const m = mRes.rows[0];
        if (!m) return;

        await client.query(`
          UPDATE axsuck.matches SET score1 = 0, score2 = 0, winner_id = NULL, status = 'pending', completed_at = NULL
          WHERE id = $1
        `, [mId]);

        const nextRound = m.round - 1;
        if (nextRound >= 1) {
          const nextPosition = Math.ceil(m.position / 2);
          const nextRes = await client.query(`
            SELECT * FROM axsuck.matches WHERE tournament_id = $1 AND round = $2 AND position = $3
          `, [m.tournament_id, nextRound, nextPosition]);
          const nextMatch = nextRes.rows[0];

          if (nextMatch) {
            const isPlayer1 = m.position % 2 === 1;
            if (isPlayer1) {
              await client.query('UPDATE axsuck.matches SET player1_id = NULL WHERE id = $1', [nextMatch.id]);
            } else {
              await client.query('UPDATE axsuck.matches SET player2_id = NULL WHERE id = $1', [nextMatch.id]);
            }

            if (nextMatch.status === 'completed' || nextMatch.status === 'walkover' || nextMatch.winner_id) {
              await recursiveRollback(nextMatch.id);
            }
          }
        }
      }

      await recursiveRollback(matchId);
    });

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_rolled_back', matchId });

    return { success: true };
  });
}