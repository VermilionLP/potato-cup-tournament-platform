import {
  BASE_MMR,
  ACTIVE_DAYS,
  PROVISIONAL_GAMES,
  computeLadder,
  lastGameByPlayer,
  randomizeSeedOrder,
  sortForSeeds,
  assignPercentileTiers,
  UNRATED_TIER,
} from '../lib/ladder.js';
import { getPlayerDisplayName } from './player-repo.js';
import { TournamentRepo } from './tournament-repo.js';
import { computeMatchRaces, replayRace } from '../lib/match-races.js';
import { OFF_RACE_MAX_RD, alternateRaces } from '../lib/main-races.js';
import { RatingsSnapshotRepo } from './ratings-snapshot-repo.js';
import { computeRatingLab } from '../lib/rating-lab.js';
import { DEFAULT_RACE_PENALTY, DEFAULT_TOLERANCE, optimizeDraw, seededRng } from '../lib/draw-quality.js';

/** db -> { at, races }; shared by every LadderRepo instance on that connection. */
const mainRaceCacheStore = new WeakMap();

export function LadderRepo(db) {
  const tournaments = TournamentRepo(db);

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
        t.created_at AS played_at
      FROM axsuck.matches m
      JOIN axsuck.tournaments t ON t.id = m.tournament_id
      WHERE m.status = 'completed'
        AND m.player1_id IS NOT NULL
        AND m.player2_id IS NOT NULL
        AND m.player1_id <> m.player2_id
        AND m.score1 <> m.score2
      ORDER BY t.created_at ASC, m.round DESC, m.position ASC, m.id ASC
    `);
    return res.rows;
  }

  async function loadPlayers() {
    const res = await db.query('SELECT id, flag, team, main_race FROM axsuck.players');
    return new Map(res.rows.map((p) => [p.id, p]));
  }

  // Map of player id -> ISO timestamp of their latest completed game. This is
  // the same activity signal the ladder leaderboard filters on.
  async function lastGameAt() {
    const games = await loadGames();
    const latest = lastGameByPlayer(games);
    return new Map(
      [...latest.entries()].map(([id, ms]) => [id, new Date(ms).toISOString()])
    );
  }

  // Race per side for the given matches, derived from uploaded replays. Only
  // the identity/race fields of each replay player are pulled out of the JSON
  // blob, so this stays cheap even though parsed_data is large.
  async function loadMatchRaces(games) {
    const matchIds = [...new Set(games.map((g) => g.id))];
    if (matchIds.length === 0) return new Map();

    const replayRows = (await db.query(`
      SELECT
        r.match_id,
        COALESCE(jsonb_agg(jsonb_build_object(
          'name', pl->>'name',
          'race', pl->>'race',
          'pick_race', pl->>'pick_race',
          'play_race', pl->>'play_race',
          'bnet_url', pl->>'bnet_url',
          'toon_handle', pl->>'toon_handle',
          'region_id', CASE WHEN pl->>'region_id' ~ '^[0-9]+$' THEN (pl->>'region_id')::int END,
          'subregion', CASE WHEN pl->>'subregion' ~ '^[0-9]+$' THEN (pl->>'subregion')::int END,
          'toon_id', CASE WHEN pl->>'toon_id' ~ '^[0-9]+$' THEN (pl->>'toon_id')::bigint END,
          'result', pl->>'result'
        )) FILTER (WHERE pl IS NOT NULL), '[]'::jsonb) AS players
      FROM axsuck.match_replays r
      LEFT JOIN LATERAL jsonb_array_elements(r.parsed_data::jsonb->'teams') AS team ON TRUE
      LEFT JOIN LATERAL jsonb_array_elements(team->'players') AS pl ON TRUE
      WHERE r.match_id = ANY($1::int[])
      GROUP BY r.id, r.match_id
    `, [matchIds])).rows;

    if (replayRows.length === 0) return new Map();

    const [playerRows, accountRows] = await Promise.all([
      db.query('SELECT id, battle_tags, bnet_ids FROM axsuck.players'),
      db.query(`
        SELECT tournament_id, player_id, account_name, url, toon_handle, region, subregion
        FROM axsuck.tournament_player_accounts
      `),
    ]);
    const accountsByPlayer = {};
    for (const account of accountRows.rows) {
      (accountsByPlayer[account.player_id] = accountsByPlayer[account.player_id] || []).push(account);
    }

    return computeMatchRaces({
      matches: games,
      replays: replayRows,
      players: playerRows.rows,
      accountsByPlayer,
    });
  }

  // Deriving races from replays casts every stored replay to jsonb inside Postgres
  // and ships the players back - about 1.4s on the production dataset. The answer
  // only changes when a replay is uploaded, so it is cached and reused across lab
  // refreshes instead of being recomputed on each one.
  let raceMapCache = { key: null, at: 0, value: null };
  async function loadRacesCached(games) {
    let key = null;
    try {
      const meta = (await db.query('SELECT count(*)::int AS c, COALESCE(max(uploaded_at), NOW()) AS latest FROM axsuck.match_replays')).rows[0];
      if (meta && meta.c != null) key = meta.c + '|' + new Date(meta.latest || Date.now()).toISOString();
    } catch (_) {
      key = null;
    }
    if (!key) return loadMatchRaces(games);
    if (raceMapCache.key === key && raceMapCache.value && Date.now() - raceMapCache.at < 10 * 60 * 1000) {
      return raceMapCache.value;
    }
    const value = await loadMatchRaces(games);
    raceMapCache = { key, at: Date.now(), value };
    return value;
  }

  async function ratingLabData() {
    const [games, playerRows] = await Promise.all([loadGames(), loadPlayers()]);
    const races = await loadRacesCached(games);
    // A player's own declaration beats the inference; everybody else is inferred
    // from what they pick against strong opponents.
    const mainRaceOverrides = {};
    for (const [id, player] of playerRows) {
      if (player.main_race) mainRaceOverrides[id] = player.main_race;
    }
    const players = new Map(
      [...playerRows.entries()].map(([id, player]) => [
        id,
        {
          ...player,
          display_name: getPlayerDisplayName(player) || id
        }
      ])
    );
    return { games, races, players, mainRaceOverrides };
  }

  async function getRatings({ activeDays = ACTIVE_DAYS, includeInactive = false } = {}) {
    const [games, playerRows] = await Promise.all([loadGames(), loadPlayers()]);
    const { players: allPlayers, history } = computeLadder(games);
    const byId = new Map(
      allPlayers.map((p) => {
        const meta = playerRows.get(p.id) || {};
        return [
          p.id,
          {
            ...p,
            display_name: getPlayerDisplayName(meta) || p.id,
            flag: meta.flag || 'cn',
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
      cutoff,
    };
  }

  async function leaderboard(options = {}) {
    const { players } = await getRatings(options);
    return players;
  }

  async function playerDetail(playerId, { activeDays = ACTIVE_DAYS } = {}) {
    const { byId, history, games, cutoff } = await getRatings({ activeDays, includeInactive: true });
    const player = byId.get(playerId);
    if (!player) return null;

    const tournamentNames = new Map(
      games.map((g) => [g.tournament_id, g.tournament_name])
    );
    const playerHistory = history.filter((h) => h.player_id === playerId);
    const matchIds = new Set(playerHistory.map((h) => h.game_id));
    const matchRaces = await loadMatchRaces(games.filter((g) => matchIds.has(g.id)));
    // `history` is already in Elo calculation order; reverse it for newest-first
    // instead of re-sorting by timestamps (bulk-imported matches can share dates).
    const rows = playerHistory
      .reverse()
      .map((h) => {
        const races = matchRaces.get(h.game_id);
        return {
          ...h,
          opponent_name: byId.get(h.opponent_id)?.display_name || h.opponent_id,
          tournament_name: tournamentNames.get(h.tournament_id) || h.tournament_id,
          mmr_before: Math.round(h.rating_before),
          mmr_after: Math.round(h.rating_after),
          mmr_delta: Math.round(h.delta),
          opponent_mmr: Math.round(h.opponent_rating_before),
          opponent_mmr_after: Math.round(h.opponent_rating_after),
          race: races?.get(h.player_id)?.race || null,
          opponent_race: races?.get(h.opponent_id)?.race || null,
        };
      });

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

  async function seedCandidates(tournamentId) {
    const [registrations, { byId }, tournament] = await Promise.all([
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
      getRatings({ includeInactive: true }),
      tournaments.getById(tournamentId),
    ]);

    const players = registrations.rows.map((row) => {
      const rating = byId.get(row.id);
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

    // Loser-advances brackets reward the lowest MMR with the top seed (and the
    // bye), so invert the MMR direction for those tournaments.
    return { players, descending: !tournament?.loser_advances };
  }

  /**
   * Everything a draw needs: `current` is the seed order the bracket generator
   * would use right now, `auto` the pure MMR order, both as { id, rating }.
   * `loserAdvances` is the direction the seeds were sorted in, so the same flag
   * that decides who gets seed 1 also decides who is likely to advance.
   */
  async function drawContext(tournamentId) {
    const { players, descending } = await seedCandidates(tournamentId);
    const registeredAt = (player) => {
      const at = new Date(player.registered_at ?? 0).getTime();
      return Number.isFinite(at) ? at : 0;
    };
    const current = [...players].sort((a, b) => {
      const aSeed = a.seed == null ? Number.POSITIVE_INFINITY : Number(a.seed);
      const bSeed = b.seed == null ? Number.POSITIVE_INFINITY : Number(b.seed);
      if (aSeed !== bSeed) return aSeed - bSeed;
      if (registeredAt(a) !== registeredAt(b)) return registeredAt(a) - registeredAt(b);
      return String(a.id).localeCompare(String(b.id));
    });
    // Head-to-head records of every pair, taken from completed games outside
    // this tournament: the bracket scorer blends them into the match model, and
    // a mid-tournament re-draw must not learn from its own results.
    const h2hRows = await db.query(`
      SELECT m.player1_id AS a, m.player2_id AS b, m.score1, m.score2
      FROM axsuck.matches m
      WHERE m.status = 'completed'
        AND m.tournament_id <> $1
        AND m.player1_id IS NOT NULL
        AND m.player2_id IS NOT NULL
        AND m.player1_id <> m.player2_id
        AND m.score1 <> m.score2
    `, [tournamentId]);
    const headToHead = new Map();
    for (const row of h2hRows.rows) {
      if (!row.a || !row.b) continue;
      const key = String(row.a) < String(row.b) ? row.a + '|' + row.b : row.b + '|' + row.a;
      const record = headToHead.get(key) || { games: 0, wins: new Map() };
      record.games += 1;
      const winner = Number(row.score1) > Number(row.score2) ? row.a : row.b;
      record.wins.set(winner, (record.wins.get(winner) || 0) + 1);
      headToHead.set(key, record);
    }

    const [mainRace, strength] = await Promise.all([mainRaces(), strengthBoard()]);
    const asDrawPlayer = (player) => {
      const known = mainRace.get(player.id) || null;
      const bt = strength.get(player.id);
      return {
        id: player.id,
        rating: player.rating,
        /** MMR blended half-and-half with the lab's opponent-adjusted rating. */
        strength: Number.isFinite(bt) ? player.rating * 0.5 + bt * 0.5 : player.rating,
        games: player.games,
        race: known?.main || null,
        raceAlternates: known?.alternates || [],
      };
    };
    return {
      players,
      current: current.map(asDrawPlayer),
      auto: sortForSeeds(players, { descending }).map(asDrawPlayer),
      loserAdvances: !descending,
      headToHead,
    };
  }

  async function suggestSeeds(tournamentId) {
    const { players, descending } = await seedCandidates(tournamentId);
    return sortForSeeds(players, { descending }).map((p, index) => ({ ...p, seed: index + 1 }));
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

  async function autoSeeds(tournamentId) {
    const ordered = await suggestSeeds(tournamentId);
    return applySeeds(tournamentId, ordered, 'auto');
  }

  /**
   * Seed order an automatic draw produces: the best-scoring of a fixed number
   * of uniform random draws. The randomness is derived from the tournament and
   * its entry list, so the same field always lands on the same bracket - a
   * later registration changes the field and therefore the draw, but nothing
   * reshuffles on its own.
   */
  /**
   * Main race per player, derived the way the statistics page does it: the
   * explicit override first, then the race the player actually played most often
   * in their replays. Unknown stays unknown - a draw never invents a race.
   * Cached briefly: it only changes when a new replay is uploaded.
   */
  // Shared across repo instances and keyed by db, so every route sees one cache
  // and a warm-up in one plugin serves the others.
  const mainRaceCaches = mainRaceCacheStore;
  const cacheEntry = () => {
    if (!mainRaceCaches.has(db)) mainRaceCaches.set(db, { at: 0, races: new Map() });
    return mainRaceCaches.get(db);
  };
  /** Drop the main-race cache: a new replay or a self-report just changed it. */
  /**
   * Mark the caches stale instead of dropping them. Dropping meant the next read -
   * often a registration or the tournament page - paid for a multi-second
   * Bradley-Terry fit, and a burst of writes made every reader pay again.
   */
  function invalidateMainRaces() {
    const cached = mainRaceCacheStore.get(db);
    if (!cached) return;
    mainRaceCacheStore.set(db, { ...cached, stale: true });
  }

  let labRefreshInFlight = null;
  function refreshLabInBackground() {
    if (labRefreshInFlight) return labRefreshInFlight;
    labRefreshInFlight = (async () => {
      try {
        const lab = computeRatingLab(await ratingLabData());
        const cached = cacheEntry();
        mainRaceCacheStore.set(db, { at: Date.now(), lab, races: cached.races, stale: false });
      } catch (_) {
        // A failed refresh keeps the previous numbers; the next write retries.
      } finally {
        labRefreshInFlight = null;
      }
    })();
    return labRefreshInFlight;
  }

  /**
   * Rebuild the lab object from the persisted snapshot: the draw only needs the
   * overall ratings, the main race and the per-race rows, all of which the snapshot
   * already holds. Returns null when nothing was persisted yet.
   */
  async function labFromSnapshot() {
    const repo = RatingsSnapshotRepo(db);
    const rows = await repo.read();
    if (rows.size === 0) return null;
    const overall = [];
    const races = { T: [], P: [], Z: [] };
    for (const [id, entry] of rows) {
      overall.push({ id, rating: entry.overall, main_race: entry.main });
      for (const race of entry.races || []) {
        if (!races[race.race]) continue;
        races[race.race].push({ ...race, id });
      }
    }
    return { overall, races, meta: {} };
  }

  /** The rating lab, cached: one computation feeds main races and strength. */
  async function labBoard() {
    const cached = cacheEntry();
    if (!cached.lab) {
      const persisted = await labFromSnapshot();
      if (persisted) {
        mainRaceCacheStore.set(db, { at: Date.now() - 5 * 60 * 1000, lab: persisted, races: new Map() });
        return persisted;
      }
    }
    if (cached.lab) {
      if (cached.stale || Date.now() - cached.at > 10 * 60 * 1000) refreshLabInBackground();
      return cached.lab;
    }
    const lab = computeRatingLab(await ratingLabData());
    mainRaceCacheStore.set(db, { at: Date.now(), lab, races: cached.races });
    return lab;
  }

  /**
   * Main races without ever computing them: a hot read path (the tournament page)
   * must not pay for the rating-lab fit, and must not block while somebody else
   * is registering. Returns the last known map; a stale one is refreshed in the
   * background.
   */
  function mainRacesPeek() {
    const cached = cacheEntry();
    if (cached.races && cached.races.size) {
      if (Date.now() - cached.at > 10 * 60 * 1000) {
        mainRaces().catch(() => null);
      }
      return cached.races;
    }
    mainRaces().catch(() => null);
    return new Map();
  }

  /** Opponent-strength weighted Bradley-Terry rating per player. */
  async function strengthBoard() {
    const lab = await labBoard();
    return new Map((lab.overall || []).map((row) => [row.id, row.rating]));
  }

  async function mainRaces() {
    const cached = cacheEntry();
    if (cached.races && cached.races.size && Date.now() - cached.at < 10 * 60 * 1000) return cached.races;
    const games = await loadGames();
    const perMatch = await loadMatchRaces(games);
    const tally = new Map();
    for (const races of perMatch.values()) {
      for (const [playerId, info] of races) {
        const race = replayRace(info);
        if (!race || !['T', 'P', 'Z'].includes(race)) continue;
        const counts = tally.get(playerId) || new Map();
        counts.set(race, (counts.get(race) || 0) + 1);
        tally.set(playerId, counts);
      }
    }
    // The rating lab already knows each player's main race and their per-race
    // rating; "can they switch?" is a rating question, not a game-count one.
    const lab = await labBoard();
    const ratingsByPlayer = new Map();
    for (const rows of Object.values(lab.races || {})) {
      for (const row of rows) {
        if (!ratingsByPlayer.has(row.id)) ratingsByPlayer.set(row.id, []);
        ratingsByPlayer.get(row.id).push({
          race: row.race,
          rating: row.rating,
          rd: row.rd,
          games: row.games,
        });
      }
    }
    const mainByLab = new Map((lab.overall || []).map((row) => [row.id, row.main_race]));
    const limits = {
      minGames: lab.meta?.min_race_games ?? 5,
      gap: lab.meta?.off_race_gap ?? 150,
      maxRd: OFF_RACE_MAX_RD,
    };

    const races = new Map();
    for (const [playerId, counts] of tally) {
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      const main = mainByLab.get(playerId) || ranked[0]?.[0] || null;
      if (!main) continue;
      const ratings = ratingsByPlayer.get(playerId) || [];
      const alternates = alternateRaces(main, ratings, limits);
      races.set(playerId, { main, alternates });
    }
    for (const [playerId, main] of mainByLab) {
      if (races.has(playerId)) continue;
      races.set(playerId, {
        main,
        alternates: alternateRaces(main, ratingsByPlayer.get(playerId) || [], limits),
      });
    }

    mainRaceCaches.set(db, { at: Date.now(), races, lab });
    return races;
  }

  /**
   * Pairs who met in the last few completed events (this one excluded). The
   * automatic draw uses them so it does not hand the same two players to each
   * other again when an equally good bracket exists.
   */
  /**
   * Familiarity between two players: all-time meetings plus the recent window
   * counted twice, divided by how many games each of them has. Without that
   * divisor a player with sixty games looks "familiar" with everybody, which
   * would punish regulars for showing up.
   */
  async function fatigueLookup(tournamentId, { events = 6 } = {}) {
    const totals = (await db.query(`
      SELECT player1_id AS a, player2_id AS b, count(*)::int AS n
      FROM axsuck.matches
      WHERE status = 'completed' AND player1_id IS NOT NULL
        AND player2_id IS NOT NULL AND score1 <> score2
      GROUP BY 1, 2
    `)).rows;
    const recent = (await db.query(`
      SELECT player1_id AS a, player2_id AS b, count(*)::int AS n
      FROM axsuck.matches
      WHERE status = 'completed' AND player1_id IS NOT NULL AND player2_id IS NOT NULL
        AND score1 <> score2 AND tournament_id <> $1
        AND tournament_id IN (
          SELECT id FROM axsuck.tournaments WHERE status = 'completed' AND id <> $1
          ORDER BY created_at DESC LIMIT $2
        )
      GROUP BY 1, 2
    `, [tournamentId, events])).rows;
    const key = (a, b) => (String(a) < String(b) ? a + '|' + b : b + '|' + a);
    const totalOf = new Map();
    for (const row of totals) totalOf.set(key(row.a, row.b), Number(row.n));
    const recentOf = new Map();
    for (const row of recent) recentOf.set(key(row.a, row.b), Number(row.n));
    const gamesOf = new Map(
      (await db.query(`
        SELECT player_id, count(*)::int AS n FROM (
          SELECT player1_id AS player_id FROM axsuck.matches
          WHERE status = 'completed' AND score1 <> score2 AND player1_id IS NOT NULL
          UNION ALL
          SELECT player2_id FROM axsuck.matches
          WHERE status = 'completed' AND score1 <> score2 AND player2_id IS NOT NULL
        ) AS sides GROUP BY 1
      `)).rows.map((row) => [row.player_id, Number(row.n)]),
    );
    return (a, b) => {
      const shared = Math.min(gamesOf.get(a) || 0, gamesOf.get(b) || 0);
      return ((totalOf.get(key(a, b)) || 0) + 2 * (recentOf.get(key(a, b)) || 0)) / (1 + shared / 20);
    };
  }

  async function recentOpponentPairs(tournamentId, { events = 3 } = {}) {
    const res = await db.query(`
      SELECT m.player1_id AS a, m.player2_id AS b
      FROM axsuck.matches m
      JOIN axsuck.tournaments t ON t.id = m.tournament_id
      WHERE m.status = 'completed'
        AND m.tournament_id <> $1
        AND m.player1_id IS NOT NULL
        AND m.player2_id IS NOT NULL
        AND m.score1 <> m.score2
        AND t.id IN (
          SELECT id FROM axsuck.tournaments
          WHERE status = 'completed' AND id <> $1
          ORDER BY created_at DESC
          LIMIT $2
        )
    `, [tournamentId, events]);
    const pairs = new Set();
    for (const row of res.rows) {
      if (!row.a || !row.b) continue;
      pairs.add(String(row.a) < String(row.b) ? row.a + '|' + row.b : row.b + '|' + row.a);
    }
    return pairs;
  }

  async function drawSeeds(tournamentId) {
    const context = await drawContext(tournamentId);
    if (context.current.length < 2) return [];
    // Postgres returns the registrations in no promised order and an UPDATE can
    // move a row, so the pool is sorted first: the draw must depend on who is
    // entered, never on the order the rows happened to come back in.
    const pool = [...context.players].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const key = [tournamentId, ...pool.map((player) => player.id)].join('|');
    const recentPairs = await recentOpponentPairs(tournamentId);
    const best = optimizeDraw(pool, {
      loserAdvances: context.loserAdvances,
      headToHead: context.headToHead,
      rng: seededRng(key),
      recentPairs,
      racePenalty: DEFAULT_RACE_PENALTY,
      // Anything within half a point of the best counts as good enough, and the
      // tournament id in the key picks a different one each week: the same roster
      // no longer draws the same bracket (and the same first-round opponent).
      tolerance: DEFAULT_TOLERANCE,
    });
    const byId = new Map(pool.map((player) => [player.id, player]));
    const ordered = best.order.map((id) => byId.get(id)).filter(Boolean);
    return applySeeds(tournamentId, ordered, 'auto');
  }

  async function randomizeSeeds(
    tournamentId,
    { band = 80, keepTop = 2, keepBottom = 2, pure = false } = {}
  ) {
    const { players, descending } = await seedCandidates(tournamentId);
    if (pure) {
      // 完全随机: no rating band, no protected top/bottom. Fisher-Yates on a copy.
      const order = [...players];
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      return applySeeds(tournamentId, order, 'manual');
    }
    const randomized = randomizeSeedOrder(players, {
      band,
      keepTop,
      keepBottom,
      descending,
    });
    return applySeeds(tournamentId, randomized, 'manual');
  }

  return {
    loadGames,
    lastGameAt,
    ratingLabData,
    getRatings,
    leaderboard,
    playerDetail,
    drawContext,
    fatigueLookup,
    mainRacesPeek,
    strengthBoard,
    invalidateMainRaces,
    mainRaces,
    recentOpponentPairs,
    suggestSeeds,
    autoSeeds,
    drawSeeds,
    randomizeSeeds,
    setSeedMode,
  };
}
