import {
  BASE_MMR,
  ACTIVE_DAYS,
  PROVISIONAL_GAMES,
  computeLadder,
  filterGamesByDivision,
  randomizeSeedOrder,
  sortForSeeds,
  assignPercentileTiers,
  UNRATED_TIER,
} from '../lib/ladder.js';
import { getPlayerDisplayName } from './player-repo.js';
import { TournamentRepo } from './tournament-repo.js';
import { cached } from '../lib/ladder-cache.js';
import { eventPointsBoard, orderByPoints } from '../lib/points-seeds.js';

const YEAR_MS = 365 * 86400000;

export function LadderRepo(db) {
  const tournaments = TournamentRepo(db);

  // When an event was played: the imported date, else its scheduled time
  // (stored as Beijing "YYYY-MM-DDTHH:mm"), else when it was created.
  const PLAYED_AT = `COALESCE(
    t.played_at,
    CASE WHEN t.scheduled_time ~ '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])[T ]([01]\\d|2[0-3]):[0-5]\\d'
      THEN substring(t.scheduled_time from 1 for 16)::timestamp AT TIME ZONE 'Asia/Shanghai'
    END,
    t.created_at
  )`;

  // Games in the order they were played: events by date; inside an event
  // the group stage first (Swiss round 1 up, group brackets from their first
  // round), then the elimination brackets from their first round (highest
  // number) to the final (round 1), grand final last.
  // Ladder matches (bracket 'ld', the Discord ladder) each have their own
  // time: when they were made (accepted), not the event's date.
  const GAME_AT = `CASE WHEN m.bracket = 'ld' THEN m.created_at ELSE ${PLAYED_AT} END`;
  async function loadGames() {
    const res = await db.query(`
      SELECT
        m.id,
        m.tournament_id,
        m.round,
        m.position,
        m.player1_id,
        m.player2_id,
        m.score1,
        m.score2,
        t.name AS tournament_name,
        t.game_mode,
        t.vehicle_pool,
        t.event_kind,
        t.tier,
        ${GAME_AT} AS played_at
      FROM axsuck.matches m
      JOIN axsuck.tournaments t ON t.id = m.tournament_id
      WHERE m.status = 'completed'
        AND m.player1_id IS NOT NULL
        AND m.player2_id IS NOT NULL
        AND m.player1_id <> m.player2_id
        AND m.score1 <> m.score2
      ORDER BY ${GAME_AT} ASC,
        t.created_at ASC,
        t.id ASC,
        CASE WHEN m.bracket IN ('sw', 'gse', 'gwb', 'glb') THEN 0 WHEN m.bracket = 'gf' THEN 2 ELSE 1 END,
        CASE WHEN m.bracket = 'sw' THEN m.round ELSE -m.round END,
        m.position ASC,
        m.id ASC
    `);
    return res.rows;
  }

  async function loadPlayers() {
    const res = await db.query('SELECT id, flag, team FROM axsuck.players');
    return new Map(res.rows.map((p) => [p.id, p]));
  }

  // The games and player rows, loaded once per cache lifetime.
  function baseData() {
    return cached(db, 'base', async () => {
      const [games, playerRows] = await Promise.all([loadGames(), loadPlayers()]);
      return { games, playerRows };
    });
  }

  // One division's ratings (window / mode / pool), computed once per cache
  // lifetime. Callers get fresh objects off these and must not change them.
  function rated({ window, mode, pool }) {
    const key = JSON.stringify(['rated', window, mode, pool]);
    return cached(db, key, async () => {
      const { games: allGames, playerRows } = await baseData();
      const since = window === 'year' ? Date.now() - YEAR_MS : null;
      const games = filterGamesByDivision(
        since == null
          ? allGames
          : allGames.filter((g) => g.played_at && new Date(g.played_at).getTime() >= since),
        { mode, pool },
      );
      const { players, history } = computeLadder(games);
      return { players, history, games, playerRows };
    });
  }

  // window 'year' rates only the games of the last 365 days, from scratch;
  // mode / pool rate only one division's games (e.g. AB 螺旋桨), from scratch.
  async function getRatings({ activeDays = ACTIVE_DAYS, includeInactive = false, window = 'all', mode = '', pool = '' } = {}) {
    const since = window === 'year' ? 'year' : 'all';
    const { players: allPlayers, history, games, playerRows } = await rated({ window: since, mode: mode || '', pool: pool || '' });
    const byId = new Map(
      allPlayers.map((p) => {
        const meta = playerRows.get(p.id) || {};
        return [
          p.id,
          {
            ...p,
            display_name: getPlayerDisplayName(meta) || p.id,
            flag: meta.flag ?? 'cn',
            team: meta.team || '',
          },
        ];
      })
    );

    const cutoff = Date.now() - activeDays * 86400000;
    const isActive = (p) =>
      p.last_game_at != null && new Date(p.last_game_at).getTime() >= cutoff;
    const visible = [...byId.values()]
      .filter((p) => includeInactive || isActive(p))
      .map((p, index) => ({
        ...p,
        rank: index + 1,
        active: isActive(p),
      }));
    const tiered = assignPercentileTiers(visible);

    return {
      players: tiered,
      byId,
      history,
      games,
      activeDays,
      includeInactive,
      window: since,
      mode,
      pool,
      cutoff,
    };
  }

  async function leaderboard(options = {}) {
    const { players } = await getRatings(options);
    return players;
  }

  async function playerDetail(playerId, { activeDays = ACTIVE_DAYS, window = 'all', mode = '', pool = '' } = {}) {
    const { byId, history, games, cutoff } = await getRatings({ activeDays, includeInactive: true, window, mode, pool });
    const player = byId.get(playerId);
    if (!player) return null;

    const tournamentNames = new Map(
      games.map((g) => [g.tournament_id, g.tournament_name])
    );
    // `history` is already in Elo calculation order; reverse it for newest-first
    // instead of re-sorting by timestamps (bulk-imported matches can share dates).
    const rows = history
      .filter((h) => h.player_id === playerId)
      .reverse()
      .map((h) => ({
        ...h,
        opponent_name: byId.get(h.opponent_id)?.display_name || h.opponent_id,
        tournament_name: tournamentNames.get(h.tournament_id) || h.tournament_id,
        mmr_before: Math.round(h.rating_before),
        mmr_after: Math.round(h.rating_after),
        mmr_delta: Math.round(h.delta),
        opponent_mmr: Math.round(h.opponent_rating_before),
        opponent_mmr_after: Math.round(h.opponent_rating_after),
        // The opponent was still in placement: their MMR after placement
        // this game was judged by, or (not placed yet) how much it counted.
        opponent_judged_mmr: h.opponent_judged_at === null || h.opponent_judged_at === undefined ? null : Math.round(h.opponent_judged_at),
      }));

    return {
      ...player,
      active: player.last_game_at != null && new Date(player.last_game_at).getTime() >= cutoff,
      history: rows,
    };
  }

  function withDefaults(player) {
    return {
      id: player.id,
      display_name: player.display_name || getPlayerDisplayName(player) || player.id,
      flag: player.flag || 'cn',
      team: player.team || '',
      seed: player.seed ?? null,
      registered_at: player.registered_at || null,
      rating: player.rating ?? BASE_MMR,
      mmr: player.mmr ?? BASE_MMR,
      games: player.games ?? 0,
      wins: player.wins ?? 0,
      losses: player.losses ?? 0,
      win_rate: player.win_rate ?? 0,
      last_game_at: player.last_game_at ?? null,
      provisional: player.provisional ?? (player.games ?? 0) < PROVISIONAL_GAMES,
      tier: player.tier || { ...UNRATED_TIER },
    };
  }

  // Ratings for an event: the MMR of its own division (its game mode and
  // event type) only. Players with no games in that division have no rating:
  // they are unrated and seeded last.
  async function eventRatings({ game_mode: mode = '', vehicle_pool: pool = '' } = {}) {
    const division = await getRatings({ includeInactive: true, mode: mode || '', pool: pool || '' });
    const ratingOf = (id) => {
      const own = division.byId.get(id);
      return own && own.games > 0 ? own : null;
    };
    return { ratingOf, cutoff: division.cutoff };
  }

  // A player's row (MMR, games, league) in event t's division, as the ladder
  // page shows it (active players); players inactive for a year get their
  // league among everyone. null without games there. For lib/ladder-limit.js.
  async function limitStanding(t, playerId) {
    const division = { mode: t?.game_mode || '', pool: t?.vehicle_pool || '' };
    let player = (await getRatings(division)).players.find((p) => p.id === playerId);
    if (!player) player = (await getRatings({ ...division, includeInactive: true })).players.find((p) => p.id === playerId);
    return player && player.games > 0 ? player : null;
  }

  // Seeds follow eventRatings: the event's division MMR; unrated players last.
  /**
   * Seeds in automatic order: by ladder, or with `by: 'points'` (or an event
   * seeded that way, seed_mode 'points') by the season points leaderboard.
   */
  async function suggestSeeds(tournamentId, by = null) {
    return (await seedOrder(tournamentId, by)).ordered;
  }

  // The automatic seed order and how it was made ('points' or 'auto').
  async function seedOrder(tournamentId, by) {
    const [registrations, event] = await Promise.all([
      db.query(
        `
        SELECT tp.player_id AS id, tp.seed, tp.registered_at,
               p.flag, p.team
        FROM axsuck.tournament_players tp
        JOIN axsuck.players p ON p.id = tp.player_id
        WHERE tp.tournament_id = $1
      `,
        [tournamentId]
      ),
      db.query('SELECT game_mode, vehicle_pool, playoff_format, seed_mode, points_season FROM axsuck.tournaments WHERE id = $1', [tournamentId]),
    ]);
    const { ratingOf } = await eventRatings(event.rows[0]);

    const players = registrations.rows.map((row) => {
      const rating = ratingOf(row.id);
      return withDefaults({
        ...row,
        display_name: rating?.display_name || getPlayerDisplayName(row) || row.id,
        ...(rating
          ? {
              rating: rating.rating,
              mmr: rating.mmr,
              games: rating.games,
              wins: rating.wins,
              losses: rating.losses,
              win_rate: rating.win_rate,
              last_game_at: rating.last_game_at,
              provisional: rating.provisional,
              tier: rating.tier,
            }
          : {}),
      });
    });

    const byLadder = sortForSeeds(players);
    // By the season points leaderboard (lib/points-seeds.js).
    const t = event.rows[0];
    const mode = (by || t?.seed_mode) === 'points' ? 'points' : 'auto';
    const ordered = mode === 'points'
      ? orderByPoints(byLadder, (await eventPointsBoard(db, t)).players)
      : byLadder;
    return { mode, ordered: ordered.map((p, index) => ({ ...p, seed: index + 1 })) };
  }

  async function setSeedMode(tournamentId, mode) {
    await db.query(
      'UPDATE axsuck.tournaments SET seed_mode = $1, updated_at = NOW() WHERE id = $2',
      [mode, tournamentId]
    );
  }

  async function applySeeds(tournamentId, ordered, mode = 'auto') {
    await tournaments.setSeeds(
      tournamentId,
      ordered.map((p) => p.id)
    );
    await setSeedMode(tournamentId, mode);
    return ordered.map((p, index) => ({ ...p, seed: index + 1 }));
  }

  /** Automatic seeds; `by`: 'ladder' or 'points' (default: as the event was seeded). */
  async function autoSeeds(tournamentId, by = null) {
    const { ordered, mode } = await seedOrder(tournamentId, by);
    return applySeeds(tournamentId, ordered, mode);
  }

  async function randomizeSeeds(
    tournamentId,
    { band = 80, keepTop = 2, keepBottom = 2 } = {}
  ) {
    const ordered = await suggestSeeds(tournamentId);
    const randomized = randomizeSeedOrder(ordered, { band, keepTop, keepBottom });
    return applySeeds(tournamentId, randomized, 'manual');
  }

  return {
    loadGames,
    getRatings,
    eventRatings,
    limitStanding,
    leaderboard,
    playerDetail,
    suggestSeeds,
    autoSeeds,
    randomizeSeeds,
    setSeedMode,
  };
}
