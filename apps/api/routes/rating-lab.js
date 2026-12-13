import { LadderRepo } from '../repositories/ladder-repo.js';
import { computeRatingLab } from '../lib/rating-lab.js';
import { OFF_RACE_MAX_RD, alternateRaces } from '../lib/main-races.js';
import { drawStrengthOf } from '../lib/draw-quality.js';
import { BASE_MMR, expectedScore, kForGames } from '../lib/ladder.js';
import { replayRace } from '../lib/match-races.js';

/**
 * How far a player beats expectation in one race: actual wins minus the wins
 * their running Elo predicted against those exact opponents. Positive means the
 * race earns more than their overall level explains; `z` says how much of that
 * is more than noise.
 */
function raceExcess(data) {
  const ratings = new Map();
  const state = (id) => {
    if (!ratings.has(id)) ratings.set(id, { r: BASE_MMR, g: 0 });
    return ratings.get(id);
  };
  const buckets = new Map();
  for (const game of data.games || []) {
    const byPlayer = data.races?.get(game.id);
    const p1 = state(game.player1_id);
    const p2 = state(game.player2_id);
    const expected = expectedScore(p1.r, p2.r);
    const p1Won = Number(game.score1) > Number(game.score2) ? 1 : 0;
    const sides = [
      [game.player1_id, replayRace(byPlayer?.get(game.player1_id)), p1Won, expected],
      [game.player2_id, replayRace(byPlayer?.get(game.player2_id)), 1 - p1Won, 1 - expected],
    ];
    for (const [id, race, won, prob] of sides) {
      if (!race || !['T', 'P', 'Z'].includes(race)) continue;
      const key = id + '|' + race;
      const bucket = buckets.get(key) || { games: 0, wins: 0, expected: 0, variance: 0 };
      bucket.games += 1;
      bucket.wins += won;
      bucket.expected += prob;
      bucket.variance += prob * (1 - prob);
      buckets.set(key, bucket);
    }
    const next = expectedScore(p1.r, p2.r);
    p1.r += kForGames(p1.g) * (p1Won - next);
    p2.r += kForGames(p2.g) * ((1 - p1Won) - (1 - next));
    p1.g += 1; p2.g += 1;
  }
  return buckets;
}

/** Per player: main race plus the races they can actually switch to. */
function raceProfiles(lab, excess = new Map()) {
  const racesById = new Map();
  for (const rows of Object.values(lab.races || {})) {
    for (const row of rows) {
      if (!racesById.has(row.id)) racesById.set(row.id, []);
      racesById.get(row.id).push({
        race: row.race,
        rating: row.rating,
        mmr: row.mmr ?? Math.round(row.rating),
        rd: Math.round(row.rd),
        games: row.games,
        wins: row.wins,
      });
    }
  }
  const limits = {
    minGames: lab.meta?.min_race_games ?? 5,
    gap: lab.meta?.off_race_gap ?? 150,
    maxRd: OFF_RACE_MAX_RD,
  };
  return (lab.overall || []).map((player) => {
    const races = (racesById.get(player.id) || []).sort((a, b) => b.mmr - a.mmr);
    const alternates = alternateRaces(player.main_race, races, limits);
    return {
      id: player.id,
      display_name: player.display_name,
      flag: player.flag,
      team: player.team,
      main_race: player.main_race,

      // The number the draw actually orders on: MMR blended with the lab rating,
      // then shrunk towards the base by sample size.
      effective: Math.round(drawStrengthOf({ rating: player.rating, games: player.games })),
      races: races.map((row) => {
        const bucket = excess.get(player.id + '|' + row.race);
        const z = bucket && bucket.variance > 0 ? (bucket.wins - bucket.expected) / Math.sqrt(bucket.variance) : null;
        return {
          ...row,
          effective: Math.round(drawStrengthOf({ rating: row.rating, games: row.games })),
          /** Wins above what the opponents explain, per game. */
          excess: bucket ? Math.round(((bucket.wins - bucket.expected) / bucket.games) * 100) / 100 : null,
          excess_z: z == null ? null : Math.round(z * 10) / 10,
          usable_off_race: alternates.includes(row.race),
        };
      }),
      alternates,
    };
  });
}

export default async function ratingLabRoutes(fastify) {
  const repo = LadderRepo(fastify.db);
  let cache = null;
  let cachedAt = 0;

  // Read-only experiment: weighted Bradley-Terry overall, race-specific Glicko
  // boards and a highest-race-MMR view. Never used by the ladder or seed code.
  function withProfiles(lab, data) {
    return { ...lab, race_profiles: raceProfiles(lab, raceExcess(data)) };
  }

  async function computeNow() {
    const data = await repo.ratingLabData();
    const lab = computeRatingLab(data);
    const payload = withProfiles(lab, data);
    await fastify.ratingsSnapshot?.writeLab?.(lab).catch(() => {});
    // Same as the background pass: the races belong next to the rating they came from.
    const inferred = await fastify.ladderRepo.mainRaces().catch(() => null);
    if (inferred?.size) await fastify.playerRepo.persistInferredRaces(inferred).catch(() => 0);
    cache = payload;
    cachedAt = Date.now();
    return payload;
  }

  // The page is an inspection tool, so it reads the snapshot the draw already
  // keeps: milliseconds by default, and a manual refresh when you want to see the
  // numbers recomputed from scratch.
  fastify.get('/rating-lab', async () => {
    if (cache && Date.now() - cachedAt < 60_000) return cache;
    const stored = await fastify.ratingsSnapshot?.readLab?.();
    if (stored?.lab) {
      const payload = { ...stored.lab, race_profiles: stored.lab.race_profiles || [] };
      cache = payload;
      cachedAt = Date.now();
      return payload;
    }
    return computeNow();
  });

  fastify.post('/rating-lab/refresh', async () => computeNow());
}