import { MatchRepo } from '../repositories/match-repo.js';
import { getRequesterId, isAdminRequest, requireAdmin, requireMatchPlayerOrAdmin } from '../lib/admin.js';
import { inTransaction } from '../lib/transaction.js';
import { liveScoreProblem, scoreProblem } from '../lib/match-reports.js';
import { afterResult, notifyBanTurn, recordScore, recordWalkover } from '../lib/match-flow.js';
import {
  confirmReport, disputeReport, rejectGroupEditDuringPlayoffs as frozenGroup, requireOpenMatch as openMatch, submitReport,
} from '../lib/player-reports.js';
import { act, emptyRecord, groupVehicles, matchRules } from '@potato-cup/shared/banpick.js';
import { withoutExcluded } from '@potato-cup/shared/spaded.js';
import { matchExcluded } from '../lib/statshark.js';
import { withUnits } from '../lib/wt-unit-index.js';
import { normalizeRules, resolveTemplate } from '@potato-cup/shared/vehicle-pools.js';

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
    const { match: updated, advanced } = await recordScore(fastify.db, req.params.id, match.id, score1, score2);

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
    const res = await fastify.db.query(
      `UPDATE axsuck.matches SET live_score1 = $2, live_score2 = $3, live_score_at = $4
       WHERE id = $1 AND status = 'pending' RETURNING *`,
      [match.id, clear ? null : Number(score1), clear ? null : Number(score2), clear ? null : new Date()],
    );
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_live_score', matchId: match.id });
    return { match: res.rows[0] };
  });

  // Ban / Pick on the server (lib/banpick.js): the two players and admins
  // act on it, the server makes the draws. `rev` (optional) is the revision
  // the client saw; a different one answers 409 with the current record so
  // two clicks at once can't draw twice. The pool vehicles neither player has
  // spaded (Statshark, lib/statshark.js) are left out: fixed in the record
  // (`excluded`) when the match's Ban / Pick starts, and again on a reset.
  fastify.post('/tournaments/:id/matches/:matchId/banpick', async (req) => {
    const { action, group = null, vehicle = null, rev = null } = req.body || {};
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    const admin = isAdminRequest(req);
    if (!match.player1_id || !match.player2_id) throw fastify.httpErrors.badRequest('双方选手确定后才能 Ban/Pick');
    if (!admin && match.status !== 'pending') throw fastify.httpErrors.badRequest('这场比赛已经结束了');
    const t = (await fastify.db.query(
      'SELECT vehicle_pool, game_mode, vehicle_template, banpick_enabled FROM axsuck.tournaments WHERE id = $1',
      [req.params.id],
    )).rows[0];
    if (!t?.banpick_enabled) throw fastify.httpErrors.badRequest('这场赛事没有开启 Ban/Pick');
    const templates = (await fastify.db.query(
      'SELECT id, event_type, game_modes, rules, sort_order, vehicles FROM axsuck.vehicle_pools',
    )).rows;
    const template = resolveTemplate(templates, t);
    if (!template) throw fastify.httpErrors.badRequest('这场赛事没有载具池模板');
    const rules = normalizeRules(template.rules);
    const by = admin ? 'admin' : getRequesterId(req);
    const requester = getRequesterId(req);
    const side = requester && requester === match.player1_id ? 'A' : requester && requester === match.player2_id ? 'B' : null;

    const out = await inTransaction(fastify.db, async (client) => {
      const row = (await client.query('SELECT banpick FROM axsuck.matches WHERE id = $1 FOR UPDATE', [match.id])).rows[0];
      const fresh = !row?.banpick?.state;
      if (rev !== null && rev !== undefined && Number(rev) !== (fresh ? 0 : row.banpick.rev)) {
        return { conflict: true, record: fresh ? emptyRecord(rules) : row.banpick };
      }
      const pool = withUnits(template).vehicles || [];
      const excluded = fresh || action === 'reset'
        ? await matchExcluded(client, req.params.id, pool, match.player1_id, match.player2_id)
        : row.banpick.excluded || [];
      // With unit ids, as the pages have them (copies are matched by them too).
      const grouped = groupVehicles(withoutExcluded(pool, excluded));
      // No bans when few groups are left (the template's skipBansAt).
      const rulesNow = matchRules(rules, grouped);
      const record = fresh ? emptyRecord(rulesNow) : row.banpick;
      const result = act(record, { action, group, vehicle }, {
        grouped,
        rules: rulesNow,
        who: { admin, side },
        by,
      });
      if (result.error) return { ...result, record };
      result.record.excluded = excluded;
      await client.query('UPDATE axsuck.matches SET banpick = $2::jsonb WHERE id = $1', [match.id, JSON.stringify(result.record)]);
      return result;
    });
    if (out.conflict) throw fastify.httpErrors.conflict('Ban/Pick 刚刚被别人更新了，已刷新为最新状态');
    if (out.error) throw out.status === 403 ? fastify.httpErrors.forbidden(out.error) : fastify.httpErrors.badRequest(out.error);
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_banpick', matchId: match.id });
    notifyBanTurn(fastify.db, req.params.id, match, out.record, fastify.log).catch((err) => {
      fastify.log?.error({ err, matchId: match.id }, 'ban turn notice failed');
    });
    return { banpick: out.record, entry: out.entry };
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

    const result = await recordWalkover(fastify.db, req.params.id, match.id, winner_id);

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
    await fastify.db.query('UPDATE axsuck.matches SET pending_report = NULL WHERE id = $1', [match.id]);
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

    await inTransaction(fastify.db, async (client) => {
      async function recursiveRollback(mId, depth = 0) {
        if (depth > 64) return;
        const mRes = await client.query('SELECT * FROM axsuck.matches WHERE id = $1', [mId]);
        const m = mRes.rows[0];
        if (!m) return;

        // Rolling back the first grand final also removes a pending reset match.
        if (m.bracket === 'gf' && m.position === 1) {
          const resetRes = await client.query(`
            SELECT id FROM axsuck.matches
            WHERE tournament_id = $1 AND bracket = 'gf' AND position = 2
          `, [m.tournament_id]);
          for (const reset of resetRes.rows) {
            // A live channel showing it drops it (live_channels FK).
            await client.query('DELETE FROM axsuck.matches WHERE id = $1', [reset.id]);
          }
        }

        await client.query(`
          UPDATE axsuck.matches SET score1 = 0, score2 = 0, winner_id = NULL, status = 'pending', pending_report = NULL
          WHERE id = $1
        `, [mId]);

        const targets = [];
        if (m.next_match_id && m.next_slot) {
          targets.push({ id: m.next_match_id, slot: m.next_slot });
        }
        if (m.loser_next_match_id && m.loser_next_slot) {
          targets.push({ id: m.loser_next_match_id, slot: m.loser_next_slot });
        }

        // Legacy single-elimination brackets advance by position, not by link.
        if (targets.length === 0 && (!m.bracket || m.bracket === 'main')) {
          const nextRound = m.round - 1;
          if (nextRound >= 1) {
            const nextPosition = Math.ceil(m.position / 2);
            const nextRes = await client.query(`
              SELECT * FROM axsuck.matches
              WHERE tournament_id = $1 AND bracket = 'main' AND round = $2 AND position = $3
            `, [m.tournament_id, nextRound, nextPosition]);
            const nextMatch = nextRes.rows[0];
            if (nextMatch) {
              targets.push({
                id: nextMatch.id,
                slot: m.position % 2 === 1 ? 1 : 2,
              });
            }
          }
        }

        for (const target of targets) {
          const playerColumn = target.slot === 1 ? 'player1_id' : 'player2_id';
          const voidColumn = target.slot === 1 ? 'slot1_void' : 'slot2_void';
          await client.query(`
            UPDATE axsuck.matches SET ${playerColumn} = NULL, ${voidColumn} = FALSE
            WHERE id = $1
          `, [target.id]);

          const targetRes = await client.query('SELECT * FROM axsuck.matches WHERE id = $1', [target.id]);
          const nextMatch = targetRes.rows[0];
          if (nextMatch && (nextMatch.winner_id || nextMatch.status !== 'pending')) {
            await recursiveRollback(nextMatch.id, depth + 1);
          }
        }
      }

      // Swiss rounds after this one were paired from its result, so they go
      // (only in the match's own group for two-stage events).
      if (match.bracket === 'sw') {
        await client.query(`
          DELETE FROM axsuck.matches
          WHERE tournament_id = $1 AND bracket = 'sw' AND round > $2
            AND swiss_group IS NOT DISTINCT FROM $3
        `, [match.tournament_id, match.round, match.swiss_group ?? null]);
      }

      await recursiveRollback(matchId);
    });

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'match_rolled_back', matchId });

    return { success: true };
  });

  fastify.post('/tournaments/:id/matches/:matchId/score', async (req) => {
    requireAdmin(fastify, req);
    const { score1, score2 } = req.body;
    const match = await repo.getById(parseInt(req.params.matchId));
    if (!match) throw fastify.httpErrors.notFound('Match not found');
    await fastify.db.query(
      'UPDATE axsuck.matches SET score1 = $1, score2 = $2 WHERE id = $3',
      [score1 ?? 0, score2 ?? 0, match.id]
    );
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'score_updated', matchId: match.id });
    return { success: true };
  });

}
