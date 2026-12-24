// The score of a match from its in-game lobby (WTApi): after a battle the
// lobby bot reads who won from the replay (replay-frame.js) and, when the
// event's console has 「对局结束后自动填报比分」 on (lobby_preset.auto_score),
// reports it like a player would, as the lobby bot (LOBBY_BOT_REPORTER):
// either player confirms or disputes it, and nobody doing either within
// REPORT_CONFIRM_MS makes it count (lib/player-reports.js). Only when the
// match has no pending report yet. Ladder matches (the user's decision,
// 2026-12-24) skip the confirmation: the battle's result counts at once,
// over a player's report still waiting; an admin can still correct it.

import { LOBBY_BOT_REPORTER } from '@potato-cup/shared/reporters.js';
import { battleScore, cleanPreset } from './lobby-rules.js';
import { scoreProblem } from '../match-reports.js';
import { submitReport } from '../player-reports.js';
import { afterResult, applyReport } from '../match-flow.js';
import { LADDER_KIND } from '@potato-cup/shared/ladder-season.js';
import { MatchRepo } from '../../repositories/match-repo.js';
import { WtApiRepo } from '../../repositories/wtapi-repo.js';

/** Whether the event is a ladder period's (its matches' results count without confirming). */
async function isLadder(db, tournamentId) {
  const res = await db.query('SELECT event_kind FROM axsuck.tournaments WHERE id = $1', [tournamentId]);
  return res.rows[0]?.event_kind === LADDER_KIND;
}

/** The battle's score for the lobby's match: reported, or for a ladder match recorded; null when it doesn't. */
export async function reportBattle(fastify, row, result, {
  repo = WtApiRepo(fastify.db), matches = MatchRepo(fastify.db), submit = submitReport, ladder = isLadder, apply = applyReport, after = afterResult,
} = {}) {
  if (!row?.match_id || !result) return null;
  if (!cleanPreset(await repo.preset(row.tournament_id)).auto_score) return null;
  const match = await matches.getById(row.match_id);
  if (!match || match.status !== 'pending') return null;
  const direct = await ladder(fastify.db, row.tournament_id);
  if (match.pending_report && !direct) return null;
  const score = battleScore(match, row, result);
  if (!score || scoreProblem(score.score1, score.score2)) return null;
  if (direct) {
    const report = { kind: 'score', ...score, by: LOBBY_BOT_REPORTER, at: new Date().toISOString() };
    const done = await apply(fastify.db, row.tournament_id, match.id, report, 'system');
    fastify.tournamentEvents?.emit(`update:${row.tournament_id}`, { type: 'match_result_submitted', matchId: match.id });
    await after(fastify, row.tournament_id);
    return { ...done, report: 'recorded' };
  }
  return submit(fastify, row.tournament_id, match, LOBBY_BOT_REPORTER, { kind: 'score', ...score });
}
