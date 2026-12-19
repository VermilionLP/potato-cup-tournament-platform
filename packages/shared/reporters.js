// Who reported a match's pending score (matches.pending_report.by): a
// player id, or the in-game lobby bot, which reports the score read from
// the battle's replay (apps/api/lib/wtapi/auto-score.js). Either player
// confirms or disputes the bot's score, like an opponent's.

/** pending_report.by of a score the lobby bot reported. */
export const LOBBY_BOT_REPORTER = 'wtapi';

/** Whether `playerId` may confirm or dispute a report by `by` (the opponent; either player for the bot). */
export function reportIsFor(match, by, playerId) {
  if (!playerId || playerId === by) return false;
  if (by === LOBBY_BOT_REPORTER) return playerId === match?.player1_id || playerId === match?.player2_id;
  return playerId === (match?.player1_id === by ? match?.player2_id : match?.player1_id);
}
