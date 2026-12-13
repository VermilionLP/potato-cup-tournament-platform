import { PlayerRepo } from '../repositories/player-repo.js';
import { LadderRepo } from '../repositories/ladder-repo.js';
import { StatsRepo } from '../repositories/stats-repo.js';
import { getPlayerInfoFromReplay, bnetEntryKey } from './replays.js';
import {
  applyPodiums,
  computePodiums,
  emptyPodiumCount,
  tournamentFormat,
} from '../lib/podium.js';
import { normalizeMainRace } from '../lib/main-races.js';
import { ResponseCache } from '../lib/response-cache.js';
import { statisticsResponseSchema } from '../lib/schemas/statistics.js';

/**
 * The statistics page: the replay-derived per-player aggregate and the play-time
 * histogram. Split out of routes/players.js, which was doing four jobs.
 */
export default async function playerStatsRoutes(fastify) {
  const repo = fastify.playerRepo || PlayerRepo(fastify.db);
  const ladderRepo = fastify.ladderRepo || LadderRepo(fastify.db);
  const statsRepo = fastify.statsRepo || StatsRepo(fastify.db);

  fastify.get('/stats/play-times', async () => {
    const games = await fastify.statsRepo.replayStartTimes();

    const weekdays = [0, 0, 0, 0, 0, 0, 0];
    const nights = new Map();
    for (const ms of games) {
      const d = new Date(ms + 8 * 3600 * 1000);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      const hour = d.getUTCHours();
      const minute = d.getUTCMinutes();
      const weekday = d.getUTCDay();
      if (!nights.has(key)) {
        nights.set(key, { date: key, weekday, minutes: hour * 60 + minute });
      } else {
        const night = nights.get(key);
        night.minutes = Math.min(night.minutes, hour * 60 + minute);
      }
    }

    const nightHours = {};
    const slotCounts = new Map();
    for (const night of nights.values()) {
      weekdays[night.weekday] += 1;
      const hh = Math.floor(night.minutes / 60);
      const hourKey = String(hh).padStart(2, "0");
      nightHours[hourKey] = (nightHours[hourKey] || 0) + 1;
      // Bucket to 30 minutes for stable "usual time" suggestions.
      const bucketMinutes = Math.floor(night.minutes / 30) * 30;
      const bh = Math.floor(bucketMinutes / 60);
      const bm = bucketMinutes % 60;
      const bucketTime = `${String(bh).padStart(2, "0")}:${String(bm).padStart(2, "0")}`;
      const slotKey = `${night.weekday}|${bucketTime}`;
      slotCounts.set(slotKey, (slotCounts.get(slotKey) || 0) + 1);
    }

    const topSlots = [...slotCounts.entries()]
      .map(([key, count]) => {
        const [weekday, time] = key.split("|");
        return { weekday: Number(weekday), time, count };
      })
      .sort((a, b) => b.count - a.count || a.weekday - b.weekday)
      .slice(0, 8);

    return {
      total_games: games.length,
      total_nights: nights.size,
      weekdays,
      night_hours: nightHours,
      top_slots: topSlots,
    };
  });

  const computeStatistics = async () => {
    const [players, lastGames] = await Promise.all([
      repo.list(),
      ladderRepo.lastGameAt(),
    ]);
    const { registrations, matches, replays, tournaments, tournamentAccounts } =
      await fastify.statsRepo.loadStatisticsInputs();
    const accountsByTournamentPlayer = {};
    for (const a of tournamentAccounts) {
      const k = `${a.tournament_id}|${a.player_id}`;
      (accountsByTournamentPlayer[k] = accountsByTournamentPlayer[k] || []).push(a);
    }
    const tournamentMap = {};
    for (const t of tournaments) {
      tournamentMap[t.id] = {
        name: t.name,
        created_at: t.created_at,
        format: tournamentFormat(t)
      };
    }

    const stats = {};
    for (const p of players) {
      stats[p.id] = {
        id: p.id,
        display_name: p.display_name,
        team: p.team || '',
        flag: p.flag || 'cn',
        // Identity evidence for replay matching: without these the stats path
        // falls back to name-only matching and renamed accounts show as U.
        battle_tags: p.battle_tags,
        bnet_ids: p.bnet_ids,
        tournaments_played: 0,
        matches_played: 0,
        matches_won: 0,
        matches_lost: 0,
        walkover_wins: 0,
        walkover_losses: 0,
        replays_count: 0,
        total_game_time: 0,
        game_time_count: 0,
        maps_played: 0,
        maps_won: 0,
        maps_lost: 0,
        races_used: {},
        vs_race: {
          Z: { won: 0, total: 0 },
          T: { won: 0, total: 0 },
          P: { won: 0, total: 0 },
          R: { won: 0, total: 0 }
        },
        matchups: {
          T: {
            T: { won: 0, total: 0 },
            P: { won: 0, total: 0 },
            Z: { won: 0, total: 0 }
          },
          P: {
            T: { won: 0, total: 0 },
            P: { won: 0, total: 0 },
            Z: { won: 0, total: 0 }
          },
          Z: {
            T: { won: 0, total: 0 },
            P: { won: 0, total: 0 },
            Z: { won: 0, total: 0 }
          }
        },
        opponents: {},
        tournament_ids: [],
        champion: emptyPodiumCount(),
        runner_up: emptyPodiumCount(),
        podiums: []
      };
    }

    // Champion / runner-up, counted separately for classic (loser-advances)
    // and normal (winner-advances) brackets.
    const podiums = computePodiums(tournaments, matches);
    const podiumByPlayer = applyPodiums(
      podiums,
      new Map(players.map(p => [p.id, p]))
    );
    for (const [playerId, entry] of podiumByPlayer) {
      const player = stats[playerId];
      if (!player) continue;
      player.champion = entry.champion;
      player.runner_up = entry.runner_up;
      player.podiums = [...entry.byTournament.entries()].map(([tournamentId, value]) => ({
        tournament_id: tournamentId,
        ...value
      }));
    }

    for (const reg of registrations) {
      if (stats[reg.player_id]) {
        stats[reg.player_id].tournaments_played++;
        if (!stats[reg.player_id].tournament_ids.includes(reg.tournament_id)) {
          stats[reg.player_id].tournament_ids.push(reg.tournament_id);
        }
      }
    }

    for (const m of matches) {
      const p1 = m.player1_id;
      const p2 = m.player2_id;
      const w = m.winner_id;
      if (!p1 || !p2) continue;

      if (m.status === 'walkover') {
        if (w === p1) {
          if (stats[p1]) stats[p1].walkover_wins++;
          if (stats[p2]) stats[p2].walkover_losses++;
        } else if (w === p2) {
          if (stats[p2]) stats[p2].walkover_wins++;
          if (stats[p1]) stats[p1].walkover_losses++;
        }
      } else {
        const p1Won = m.score1 > m.score2;
        const s1 = m.score1;
        const s2 = m.score2;
        const totalMaps = s1 + s2;

        if (stats[p1]) {
          stats[p1].matches_played++;
          if (p1Won) stats[p1].matches_won++;
          else stats[p1].matches_lost++;

          stats[p1].maps_played += totalMaps;
          stats[p1].maps_won += s1;
          stats[p1].maps_lost += s2;

          if (stats[p2]) {
            if (!stats[p1].opponents[p2]) {
              stats[p1].opponents[p2] = { won_matches: 0, lost_matches: 0, won_maps: 0, lost_maps: 0 };
            }
            if (p1Won) stats[p1].opponents[p2].won_matches++;
            else stats[p1].opponents[p2].lost_matches++;

            stats[p1].opponents[p2].won_maps += s1;
            stats[p1].opponents[p2].lost_maps += s2;
          }
        }

        if (stats[p2]) {
          stats[p2].matches_played++;
          if (!p1Won) stats[p2].matches_won++;
          else stats[p2].matches_lost++;

          stats[p2].maps_played += totalMaps;
          stats[p2].maps_won += s2;
          stats[p2].maps_lost += s1;

          if (stats[p1]) {
            if (!stats[p2].opponents[p1]) {
              stats[p2].opponents[p1] = { won_matches: 0, lost_matches: 0, won_maps: 0, lost_maps: 0 };
            }
            if (!p1Won) stats[p2].opponents[p1].won_matches++;
            else stats[p2].opponents[p1].lost_matches++;

            stats[p2].opponents[p1].won_maps += s2;
            stats[p2].opponents[p1].lost_maps += s1;
          }
        }
      }
    }

    const matchPlayerMap = {};
    for (const m of matches) {
      matchPlayerMap[m.id] = { p1: m.player1_id, p2: m.player2_id, tid: m.tournament_id };
    }

    const mapUsage = {};

    for (const r of replays) {
      const match = matchPlayerMap[r.match_id];
      if (!match) continue;

      if (r.map_name) {
        mapUsage[r.map_name] = (mapUsage[r.map_name] || 0) + 1;
      }

      let parsedData;
      try {
        parsedData = typeof r.parsed_data === 'string' ? JSON.parse(r.parsed_data) : r.parsed_data;
      } catch (_) {
        continue;
      }

      const p1 = stats[match.p1];
      const p2 = stats[match.p2];

      const p1Data = p1 ? getPlayerInfoFromReplay(p1.id, p1.display_name, p1.battle_tags, p1.bnet_ids, parsedData, accountsByTournamentPlayer[`${match.tid}|${p1.id}`] || []) : null;
      const p2Data = p2 ? getPlayerInfoFromReplay(p2.id, p2.display_name, p2.battle_tags, p2.bnet_ids, parsedData, accountsByTournamentPlayer[`${match.tid}|${p2.id}`] || []) : null;

      if (r.game_length > 0) {
        if (p1) {
          p1.total_game_time += r.game_length;
          p1.game_time_count++;
        }
        if (p2) {
          p2.total_game_time += r.game_length;
          p2.game_time_count++;
        }
      }

      if (p1) p1.replays_count++;
      if (p2) p2.replays_count++;

      const r1 = p1Data && p1Data.race ? p1Data.race[0].toUpperCase() : null;
      const r2 = p2Data && p2Data.race ? p2Data.race[0].toUpperCase() : null;

      if (p1 && r1 && r1 !== '?') {
        p1.races_used[r1] = (p1.races_used[r1] || 0) + 1;
      }
      if (p2 && r2 && r2 !== '?') {
        p2.races_used[r2] = (p2.races_used[r2] || 0) + 1;
      }

      const p1WonReplay = r.winner && p1Data && r.winner.toLowerCase() === p1Data.name.toLowerCase();
      const p2WonReplay = r.winner && p2Data && r.winner.toLowerCase() === p2Data.name.toLowerCase();

      if (p1 && r2 && ['Z', 'T', 'P', 'R'].includes(r2)) {
        p1.vs_race[r2].total++;
        if (p1WonReplay) p1.vs_race[r2].won++;
      }
      if (p2 && r1 && ['Z', 'T', 'P', 'R'].includes(r1)) {
        p2.vs_race[r1].total++;
        if (p2WonReplay) p2.vs_race[r1].won++;
      }

      if (p1 && r1 && r2 && ['T', 'P', 'Z'].includes(r1) && ['T', 'P', 'Z'].includes(r2)) {
        p1.matchups[r1][r2].total++;
        if (p1WonReplay) p1.matchups[r1][r2].won++;
      }
      if (p2 && r1 && r2 && ['T', 'P', 'Z'].includes(r1) && ['T', 'P', 'Z'].includes(r2)) {
        p2.matchups[r2][r1].total++;
        if (p2WonReplay) p2.matchups[r2][r1].won++;
      }
    }

    const storedMainRace = new Map(players.map((p) => [p.id, p.main_race]));
    // Same derivation the draw uses (self-report, else the top-third inference),
    // so this page and the bracket never disagree about someone's main race.
    const mainRaces = await ladderRepo.mainRaces();

    const playerStats = Object.values(stats).map(s => {
      let nemesis = null;
      let maxLostMatches = 0;
      let favorite = null;
      let maxWonMatches = 0;

      for (const [oppId, rec] of Object.entries(s.opponents)) {
        if (rec.lost_matches > maxLostMatches) {
          maxLostMatches = rec.lost_matches;
          nemesis = oppId;
        }
        if (rec.won_matches > maxWonMatches) {
          maxWonMatches = rec.won_matches;
          favorite = oppId;
        }
      }

      const nemesisDisp = nemesis && stats[nemesis] ? stats[nemesis].display_name : nemesis;
      const favoriteDisp = favorite && stats[favorite] ? stats[favorite].display_name : favorite;

      const stored = normalizeMainRace(storedMainRace.get(s.id));
      const mainRace =
        stored ||
        mainRaces.get(s.id)?.main ||
        Object.entries(s.races_used).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        'U';
      const podiumByTid = new Map(s.podiums.map(p => [p.tournament_id, p]));

      return {
        id: s.id,
        display_name: s.display_name,
        team: s.team,
        flag: s.flag,
        last_game_at: lastGames.get(s.id) || null,
        main_race: mainRace,
        main_race_source: stored ? 'self' : 'inferred',
        tournaments_played: s.tournaments_played,
        matches_played: s.matches_played,
        matches_won: s.matches_won,
        matches_lost: s.matches_lost,
        match_win_rate: s.matches_played > 0 ? (s.matches_won / s.matches_played) : 0,
        walkover_wins: s.walkover_wins,
        walkover_losses: s.walkover_losses,
        replays_count: s.replays_count,
        maps_played: s.maps_played,
        maps_won: s.maps_won,
        maps_lost: s.maps_lost,
        map_win_rate: s.maps_played > 0 ? (s.maps_won / s.maps_played) : 0,
        avg_game_length: s.game_time_count > 0 ? Math.round(s.total_game_time / s.game_time_count) : 0,
        vs_race: s.vs_race,
        matchups: s.matchups,
        nemesis: nemesis ? { id: nemesis, display_name: nemesisDisp, count: maxLostMatches } : null,
        favorite: favorite ? { id: favorite, display_name: favoriteDisp, count: maxWonMatches } : null,
        champion: s.champion,
        runner_up: s.runner_up,
        champion_total: s.champion.total,
        runner_up_total: s.runner_up.total,
        tournaments: s.tournament_ids
          .map(tid => ({
            id: tid,
            name: tournamentMap[tid]?.name || tid,
            created_at: tournamentMap[tid]?.created_at || null,
            format: tournamentMap[tid]?.format || null,
            place: podiumByTid.get(tid)?.place || null
          }))
          .sort((a, b) => {
            const at = a.created_at ? new Date(a.created_at).getTime() : 0;
            const bt = b.created_at ? new Date(b.created_at).getTime() : 0;
            return bt - at;
          })
      };
    });

    const { totalTournaments, totalMatches, totalReplays, avgReplayLength: avgReplayLengthObj } =
      await fastify.statsRepo.loadTotals();
    const globalAvgReplayLength = avgReplayLengthObj ? Math.round(Number(avgReplayLengthObj.avg) || 0) : 0;

    const topMaps = Object.entries(mapUsage)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    const withGames = playerStats.filter(p => p.avg_game_length > 0);
    const longestPlayer = withGames.length > 0
      ? withGames.reduce((a, b) => a.avg_game_length > b.avg_game_length ? a : b)
      : null;
    const shortestPlayer = withGames.length > 0
      ? withGames.reduce((a, b) => a.avg_game_length < b.avg_game_length ? a : b)
      : null;

    const eligibleForRate = playerStats.filter(p => p.matches_played >= 5);

    return {
      players: playerStats,
      global: {
        total_players: players.length,
        total_tournaments: totalTournaments,
        total_matches: totalMatches,
        total_replays: totalReplays,
        avg_game_length: globalAvgReplayLength,
        top_maps: topMaps
      },
      rankings: {
        by_win_rate: [...eligibleForRate]
          .sort((a, b) => b.match_win_rate - a.match_win_rate)
          .slice(0, 5),
        by_played: [...playerStats]
          .sort((a, b) => b.matches_played - a.matches_played)
          .slice(0, 5),
        by_walkover: [...playerStats]
          .filter(p => p.walkover_losses > 0)
          .sort((a, b) => b.walkover_losses - a.walkover_losses)
          .slice(0, 5),
        longest_player: longestPlayer,
        shortest_player: longestPlayer !== shortestPlayer ? shortestPlayer : null
      }
    };
  };

  // The statistics page walks every replay, so it is cached (root-decorated, so
  // the invalidation hook can see it) and kept warm at startup.
  // Root-decorated in app.js (so the invalidation hook can reach it); a standalone
  // registration - the smoke script does that - falls back to a private cache.
  const statisticsCache =
    fastify.statisticsCache || new ResponseCache({ ttlMs: 60_000 });
  // Fire and forget on purpose: Fastify cancels a plugin whose onReady does not
  // resolve within `pluginTimeout` (10s by default), and warming the statistics
  // scan plus the rating lab takes longer than that on a full dataset - awaiting
  // it here put the whole API into a restart loop.
  fastify.addHook('onReady', () => {
    statisticsCache.warm(computeStatistics);
    ladderRepo.mainRaces().catch(() => null);
  });

  fastify.get(
    '/players/statistics',
    { schema: { response: { 200: statisticsResponseSchema } } },
    async () => statisticsCache.get(computeStatistics),
  );


}
