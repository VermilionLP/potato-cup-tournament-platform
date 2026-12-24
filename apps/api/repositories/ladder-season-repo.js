// The Discord ranked ladder (migration 071): periods, the event holding a
// period's matches, and the /queue and /practice challenges.

import { LADDER_BEST_OF, LADDER_BRACKET, LADDER_KIND } from '@potato-cup/shared/ladder-season.js';

const PERIOD_COLUMNS = `id, name, tournament_id, game_mode, vehicle_pool, vehicles, mission_id, practice_mission_id,
  jet_mission_id, practice_jet_mission_id, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
  rewards, to_char(announced_on, 'YYYY-MM-DD') AS announced_on, created_at, updated_at`;
const CHALLENGE_COLUMNS = 'id, period_id, kind, challenger_id, opponent_id, status, vehicle, match_id, lobby_id, lobby_error, created_at, expires_at, accepted_at';

/** The event id of a period's matches. */
export const ladderEventId = (periodId) => `ladder-${periodId}`;
export const ladderEventName = (period) => `Ranked Ladder · ${period.name}`;

export function LadderSeasonRepo(db) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0] || null;

  return {
    // ------------------------------------------------------------ periods

    async periods() {
      return (await db.query(`SELECT ${PERIOD_COLUMNS} FROM axsuck.ladder_periods ORDER BY starts_on DESC, id DESC`)).rows;
    },

    async period(id) {
      const n = Number(id);
      return Number.isInteger(n) && n > 0 ? one(`SELECT ${PERIOD_COLUMNS} FROM axsuck.ladder_periods WHERE id = $1`, [n]) : null;
    },

    async insertPeriod(p) {
      return one(
        `INSERT INTO axsuck.ladder_periods (name, game_mode, vehicle_pool, vehicles, mission_id, practice_mission_id, starts_on, ends_on, rewards,
           jet_mission_id, practice_jet_mission_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${PERIOD_COLUMNS}`,
        [p.name, p.game_mode, p.vehicle_pool, JSON.stringify(p.vehicles), p.mission_id, p.practice_mission_id, p.starts_on, p.ends_on, p.rewards,
          p.jet_mission_id ?? null, p.practice_jet_mission_id ?? null],
      );
    },

    async updatePeriod(id, p) {
      return one(
        `UPDATE axsuck.ladder_periods SET name = $2, game_mode = $3, vehicle_pool = $4, vehicles = $5, mission_id = $6,
           practice_mission_id = $7, starts_on = $8, ends_on = $9, rewards = $10, jet_mission_id = $11, practice_jet_mission_id = $12,
           updated_at = NOW()
         WHERE id = $1 RETURNING ${PERIOD_COLUMNS}`,
        [id, p.name, p.game_mode, p.vehicle_pool, JSON.stringify(p.vehicles), p.mission_id, p.practice_mission_id, p.starts_on, p.ends_on, p.rewards,
          p.jet_mission_id ?? null, p.practice_jet_mission_id ?? null],
      );
    },

    /** Deletes a period; its event goes too when no match was played in it (played ones keep counting for MMR). */
    async deletePeriod(id) {
      const period = await this.period(id);
      if (!period) return null;
      await db.query('DELETE FROM axsuck.ladder_periods WHERE id = $1', [period.id]);
      if (period.tournament_id) {
        await db.query(
          `DELETE FROM axsuck.tournaments t WHERE t.id = $1 AND t.event_kind = $2
             AND NOT EXISTS (SELECT 1 FROM axsuck.matches m WHERE m.tournament_id = t.id AND m.status <> 'pending')`,
          [period.tournament_id, LADDER_KIND],
        );
      }
      return period;
    },

    /** Matches played (or waiting) in the period's event. */
    async matchCount(tournamentId) {
      if (!tournamentId) return 0;
      return (await one('SELECT COUNT(*)::int AS n FROM axsuck.matches WHERE tournament_id = $1', [tournamentId]))?.n || 0;
    },

    /**
     * The event holding the period's matches, created the first time
     * (in progress, BO5, no Ban / Pick); its name, mode and type follow the period.
     */
    async ensureEvent(period) {
      const id = period.tournament_id || ladderEventId(period.id);
      await db.query(
        `INSERT INTO axsuck.tournaments (id, name, description, status, game_mode, vehicle_pool, event_kind, format, round_best_of, banpick_enabled, player_capacity)
         VALUES ($1, $2, '', 'in_progress', $3, $4, $5, 'single_elim', $6, false, 2)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, game_mode = EXCLUDED.game_mode, vehicle_pool = EXCLUDED.vehicle_pool, updated_at = NOW()`,
        [id, ladderEventName(period), period.game_mode, period.vehicle_pool, LADDER_KIND, JSON.stringify({ [`${LADDER_BRACKET}:1`]: LADDER_BEST_OF })],
      );
      if (period.tournament_id !== id) {
        await db.query('UPDATE axsuck.ladder_periods SET tournament_id = $2 WHERE id = $1', [period.id, id]);
      }
      return id;
    },

    /** Marks the day's vehicle as announced; false when it already was (another process). */
    async claimAnnouncement(periodId, date) {
      const r = await db.query(
        `UPDATE axsuck.ladder_periods SET announced_on = $2
         WHERE id = $1 AND (announced_on IS NULL OR announced_on < $2::date) RETURNING id`,
        [periodId, date],
      );
      return r.rowCount > 0;
    },

    // ------------------------------------------------------------ matches

    /** A ladder match: the next free position in the event's ladder bracket (retried when two land at once). */
    async createMatch(tournamentId, player1Id, player2Id, vehicle) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          return await one(
            `INSERT INTO axsuck.matches (tournament_id, bracket, round, position, player1_id, player2_id, vehicle)
             SELECT $1, $2, 1, COALESCE(MAX(position), 0) + 1, $3, $4, $5
             FROM axsuck.matches WHERE tournament_id = $1 AND bracket = $2
             RETURNING *`,
            [tournamentId, LADDER_BRACKET, player1Id, player2Id, vehicle ? JSON.stringify(vehicle) : null],
          );
        } catch (err) {
          if (err?.code !== '23505') throw err;
        }
      }
      throw new Error('could not create the ladder match');
    },

    /** The player's unplayed ladder match (any period), or null. */
    /** A match of a ladder period's event, or null. */
    async ladderMatch(id) {
      const n = Number(id);
      if (!Number.isInteger(n) || n <= 0) return null;
      return one(
        `SELECT m.* FROM axsuck.matches m JOIN axsuck.tournaments t ON t.id = m.tournament_id WHERE m.id = $1 AND t.event_kind = $2`,
        [n, LADDER_KIND],
      );
    },

    /** Deletes a ladder match that has no result yet (its lobby rows, notices and reports go with it). */
    async deletePendingMatch(id) {
      return one(`DELETE FROM axsuck.matches WHERE id = $1 AND status = 'pending' RETURNING id, tournament_id`, [id]);
    },

    async openLadderMatch(playerId) {
      return one(
        `SELECT m.* FROM axsuck.matches m JOIN axsuck.tournaments t ON t.id = m.tournament_id
         WHERE t.event_kind = $2 AND m.status = 'pending' AND (m.player1_id = $1 OR m.player2_id = $1)
         ORDER BY m.id DESC LIMIT 1`,
        [playerId, LADDER_KIND],
      );
    },

    /** The event's newest matches with the players' names (for the ladder page). */
    async recentMatches(tournamentId, limit = 20) {
      if (!tournamentId) return [];
      return (await db.query(
        `SELECT m.id, m.player1_id, m.player2_id, m.score1, m.score2, m.winner_id, m.status, m.vehicle, m.created_at, m.updated_at
         FROM axsuck.matches m WHERE m.tournament_id = $1
         ORDER BY m.id DESC LIMIT $2`,
        [tournamentId, limit],
      )).rows;
    },

    /** Every match of a period's event (newest first, at most `limit`), for the 天梯赛 tab. */
    async periodMatches(tournamentId, limit = 500) {
      if (!tournamentId) return [];
      return (await db.query(
        `SELECT m.id, m.player1_id, m.player2_id, m.score1, m.score2, m.winner_id, m.status, m.vehicle, m.created_at, m.updated_at
         FROM axsuck.matches m WHERE m.tournament_id = $1 AND m.player1_id IS NOT NULL AND m.player2_id IS NOT NULL
         ORDER BY m.id DESC LIMIT $2`,
        [tournamentId, limit],
      )).rows;
    },

    // --------------------------------------------------------- challenges

    /** Open challenges past their time become expired. */
    async expireChallenges() {
      await db.query("UPDATE axsuck.ladder_challenges SET status = 'expired' WHERE status = 'open' AND expires_at <= NOW()");
    },

    async challenge(id) {
      const n = Number(id);
      return Number.isInteger(n) && n > 0 ? one(`SELECT ${CHALLENGE_COLUMNS} FROM axsuck.ladder_challenges WHERE id = $1`, [n]) : null;
    },

    /** The player's open challenge, or null. */
    async openChallengeOf(playerId) {
      return one(
        `SELECT ${CHALLENGE_COLUMNS} FROM axsuck.ladder_challenges
         WHERE challenger_id = $1 AND status = 'open' AND expires_at > NOW() ORDER BY id DESC LIMIT 1`,
        [playerId],
      );
    },

    async openChallenges(periodId) {
      return (await db.query(
        `SELECT ${CHALLENGE_COLUMNS} FROM axsuck.ladder_challenges
         WHERE period_id = $1 AND status = 'open' AND expires_at > NOW() ORDER BY id`,
        [periodId],
      )).rows;
    },

    async insertChallenge({ periodId, kind, challengerId, vehicle, minutes }) {
      return one(
        `INSERT INTO axsuck.ladder_challenges (period_id, kind, challenger_id, vehicle, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + ($5::int * INTERVAL '1 minute')) RETURNING ${CHALLENGE_COLUMNS}`,
        [periodId, kind, challengerId, vehicle ? JSON.stringify(vehicle) : null, minutes],
      );
    },

    /** Takes an open challenge for `playerId`: the row, or null when it was already taken, cancelled or ran out. */
    async takeChallenge(id, playerId) {
      return one(
        `UPDATE axsuck.ladder_challenges SET status = 'accepted', opponent_id = $2, accepted_at = NOW()
         WHERE id = $1 AND status = 'open' AND expires_at > NOW() AND challenger_id <> $2
         RETURNING ${CHALLENGE_COLUMNS}`,
        [id, playerId],
      );
    },

    /** Puts a taken challenge back (the match could not be made). */
    async reopenChallenge(id) {
      await db.query("UPDATE axsuck.ladder_challenges SET status = 'open', opponent_id = NULL, accepted_at = NULL WHERE id = $1 AND status = 'accepted' AND match_id IS NULL", [id]);
    },

    async setOutcome(id, { matchId = null, lobbyId = null, lobbyError = null, vehicle = undefined }) {
      return one(
        `UPDATE axsuck.ladder_challenges SET match_id = COALESCE($2, match_id), lobby_id = COALESCE($3, lobby_id), lobby_error = $4,
           vehicle = COALESCE($5, vehicle)
         WHERE id = $1 RETURNING ${CHALLENGE_COLUMNS}`,
        [id, matchId, lobbyId, lobbyError, vehicle ? JSON.stringify(vehicle) : null],
      );
    },

    /** Cancels the challenger's own open challenge: the row, or null. */
    async cancelChallenge(id, playerId) {
      return one(
        `UPDATE axsuck.ladder_challenges SET status = 'cancelled'
         WHERE id = $1 AND challenger_id = $2 AND status = 'open' RETURNING ${CHALLENGE_COLUMNS}`,
        [id, playerId],
      );
    },
  };
}
