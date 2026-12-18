// Undoing a result: the match goes back to pending, and the players it sent
// on are taken out of the matches they reached (and those results undone in
// turn). Swiss rounds paired after it are deleted.

import { inTransaction } from '../../lib/transaction.js';

export function matchRollback(db) {
  async function rollback(match) {
    await inTransaction(db, async (client) => {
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

      await recursiveRollback(match.id);
    });
  }

  return { rollback };
}
