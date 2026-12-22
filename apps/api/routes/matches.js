import { MatchRepo } from '../repositories/match-repo.js';
import { getRequesterId, isAdminRequest, requireAdmin, requireMatchPlayerOrAdmin } from '../lib/admin.js';
import { liveScoreProblem, scoreProblem } from '../lib/match-reports.js';
import { afterResult, recordScore, recordWalkover, settlementOf } from '../lib/match-flow.js';
import { runBanpick } from '../lib/banpick-action.js';
import {
  confirmReport, disputeReport, rejectGroupEditDuringPlayoffs as frozenGroup, requireOpenMatch as openMatch, submitReport,
} from '../lib/player-reports.js';

export default async function matchesRoutes(fastify) {
  const repo = MatchRepo(fastify.db);

  const rejectGroupEditDuringPlayoffs = (match) => frozenGroup(fastify, match);

  async function matchOf(req) {
    const match = await repo.getById(parseInt(req.params.matchId));
    if (!match || match.tournament_id !== req.params.id) {
      throw fastify.httpErrors.notFound('Match not found in this tournament');
    }
    return match;
  }

  const requireOpenMatch = (match) => openMatch(fastify, match);
  const emitReport = (tournamentId, matchId, type) => fastify.tournamentEvents.emit(`update:${tournamentId}`, { type, matchId });
  const playerReports = (req, match, report) => submitReport(fastify, req.params.id, match, getRequesterId(req), report);

  // Admins' results take effect at once; players' wait for the opponent.
  fastify.post('/tournaments/:id/matches/:matchId/result', async (req) => {
    const { score1, score2 } = req.body || {};
    if (score1 == null || score2 == null) {
      throw fastify.httpErrors.badRequest('score1 and score2 are required');
    }
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    await rejectGroupEditDuringPlayoffs(match);

    if (!isAdminRequest(req)) {
      requireOpenMatch(match);
      const problem = scoreProblem(score1, score2);
      if (problem) throw fastify.httpErrors.badRequest(problem);
      return playerReports(req, match, { kind: 'score', score1, score2 });
    }

    // Score and advancement in one transaction (lib/match-flow.js).
    const { match: updated, advanced } = await recordScore(fastify.db, req.params.id, match.id, score1, score2, settlementOf('admin', getRequesterId(req) || null));

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_result_submitted', matchId: match.id });
    await afterResult(fastify, req.params.id);

    return { match: updated, advanced };
  });

  // Live score while the match is played: no winner, no advancement, just
  // the current score for the bracket and the overlay. Admins and the two
  // players; both null clears it. Any result (or rollback) clears it too
  // (trigger, migration 042).
  fastify.post('/tournaments/:id/matches/:matchId/live-score', async (req) => {
    const { score1 = null, score2 = null } = req.body || {};
    const problem = liveScoreProblem(score1, score2);
    if (problem) throw fastify.httpErrors.badRequest(problem);
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    requireOpenMatch(match);
    const clear = score1 === null;
    const updated = await repo.setLiveScore(match.id, clear ? null : Number(score1), clear ? null : Number(score2), clear ? null : new Date());
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_live_score', matchId: match.id });
    return { match: updated };
  });

  // Ban / Pick on the server (lib/banpick-action.js): the two players and
  // admins act on it, the server makes the draws. `rev` (optional) is the
  // revision the client saw; a different one answers 409 so two clicks at
  // once can't draw twice.
  fastify.post('/tournaments/:id/matches/:matchId/banpick', async (req) => {
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    return runBanpick(fastify, {
      tournamentId: req.params.id, match, input: req.body || {}, admin: isAdminRequest(req), requester: getRequesterId(req),
    }, repo);
  });

  // A walkover: at once from an admin; a player's claim waits for an admin.
  fastify.post('/tournaments/:id/matches/:matchId/walkover', async (req) => {
    const { winner_id } = req.body || {};
    if (!winner_id) throw fastify.httpErrors.badRequest('winner_id is required');

    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    await rejectGroupEditDuringPlayoffs(match);
    if (winner_id !== match.player1_id && winner_id !== match.player2_id) {
      throw fastify.httpErrors.badRequest('winner_id must be one of the match players');
    }

    if (!isAdminRequest(req)) {
      requireOpenMatch(match);
      return playerReports(req, match, { kind: 'walkover', winner_id });
    }

    const result = await recordWalkover(fastify.db, req.params.id, match.id, winner_id, settlementOf('admin', getRequesterId(req) || null));

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_walkover_submitted', matchId: match.id });
    await afterResult(fastify, req.params.id);

    return result;
  });

  // The opponent (a score) or an admin (anything; `which`: 'report' or
  // 'counter' for a disputed one) confirms a pending report.
  fastify.post('/tournaments/:id/matches/:matchId/report/confirm', async (req) => {
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    return confirmReport(fastify, req.params.id, match, { admin: isAdminRequest(req), by: getRequesterId(req), which: req.body?.which });
  });

  // The opponent disputes a pending report: it waits for an admin.
  fastify.post('/tournaments/:id/matches/:matchId/report/dispute', async (req) => {
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    return disputeReport(fastify, req.params.id, match, { admin: isAdminRequest(req), by: getRequesterId(req) });
  });

  // The reporter takes a report back (before it is settled), or an admin drops it.
  fastify.delete('/tournaments/:id/matches/:matchId/report', async (req) => {
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    const report = match.pending_report;
    if (!report) return { match };
    if (!isAdminRequest(req) && report.by !== getRequesterId(req)) {
      throw fastify.httpErrors.forbidden('只能撤回自己提交的结果');
    }
    await repo.clearPendingReport(match.id);
    emitReport(req.params.id, match.id, 'match_report_withdrawn');
    return { match: await repo.getById(match.id) };
  });

  fastify.post('/tournaments/:id/matches/manual', async (req) => {
    requireAdmin(fastify, req);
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

  fastify.delete('/tournaments/:id/matches', async (req) => {
    requireAdmin(fastify, req);
    await repo.clearMatches(req.params.id);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'matches_cleared' });

    return { success: true };
  });

  fastify.post('/tournaments/:id/matches/:matchId/rollback', async (req) => {
    requireAdmin(fastify, req);
    const matchId = parseInt(req.params.matchId);
    const match = await repo.getById(matchId);
    if (!match) throw fastify.httpErrors.notFound('Match not found');
    await rejectGroupEditDuringPlayoffs(match);

    await repo.rollback(match);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_rolled_back', matchId });

    return { success: true };
  });

  fastify.post('/tournaments/:id/matches/:matchId/score', async (req) => {
    requireAdmin(fastify, req);
    const { score1, score2 } = req.body;
    const match = await repo.getById(parseInt(req.params.matchId));
    if (!match) throw fastify.httpErrors.notFound('Match not found');
    await repo.setScore(match.id, score1 ?? 0, score2 ?? 0);
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'score_updated', matchId: match.id });
    return { success: true };
  });

}
