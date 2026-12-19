// The score of a match from its in-game lobby (WTApi): after a battle the
// lobby bot reads who won from the replay (replay-frame.js) and, when the
// event's console has 「对局结束后自动填报比分」 on (lobby_preset.auto_score),
// reports it like a player would, as the lobby bot (LOBBY_BOT_REPORTER):
// either player confirms or disputes it, and nobody doing either within
// REPORT_CONFIRM_MS makes it count (lib/player-reports.js). Only when the
// match has no pending report yet.

import { LOBBY_BOT_REPORTER } from '@potato-cup/shared/reporters.js';
import { battleScore, cleanPreset } from './lobby-rules.js';
import { scoreProblem } from '../match-reports.js';
import { submitReport } from '../player-reports.js';
import { MatchRepo } from '../../repositories/match-repo.js';
import { WtApiRepo } from '../../repositories/wtapi-repo.js';

/** Reports the battle's score for the lobby's match; null when it doesn't. */
export async function reportBattle(fastify, row, result, { repo = WtApiRepo(fastify.db), matches = MatchRepo(fastify.db), submit = submitReport } = {}) {
  if (!row?.match_id || !result) return null;
  if (!cleanPreset(await repo.preset(row.tournament_id)).auto_score) return null;
  const match = await matches.getById(row.match_id);
  if (!match || match.status !== 'pending' || match.pending_report) return null;
  const score = battleScore(match, row, result);
  if (!score || scoreProblem(score.score1, score.score2)) return null;
  return submit(fastify, row.tournament_id, match, LOBBY_BOT_REPORTER, { kind: 'score', ...score });
}
