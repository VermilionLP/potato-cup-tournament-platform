import { TournamentRepo } from '../repositories/tournament-repo.js';
import { MatchRepo } from '../repositories/match-repo.js';
import { TournamentAccountRepo } from '../repositories/tournament-account-repo.js';
import { LadderRepo } from '../repositories/ladder-repo.js';
import { Readable } from 'stream';
import { getPlayerInfoFromReplay, bnetEntryKey } from './replays.js';
import { buildCalendarFeed, buildTournamentIcs } from '../lib/calendar.js';
import { computeMatchRaces } from '../lib/match-races.js';
import { requireOrganizer } from '../lib/organizer.js';
import { qualityResponseSchema } from '../lib/schemas/draw.js';
import { tournamentResponseSchema } from '../lib/schemas/tournament.js';
import { withTransaction } from '../lib/transaction.js';
import { resolveRequester } from '../lib/identity.js';
import { sendToAll } from '../lib/push-scheduler.js';
import { DrawVersionRepo } from '../repositories/draw-version-repo.js';
import {
  DEFAULT_REPEAT_PENALTY,
  analyzeDraw,
  bracketKeyOf,
  candidateAttemptsFor,
  drawCandidates,
  firstRoundPairs,
} from '../lib/draw-quality.js';

function clampNumber(value, fallback, min, max) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function sameSeedOrder(a, b) {
  return Boolean(a && b) && a.seedOrder.join('|') === b.seedOrder.join('|');
}

export default async function tournamentsRoutes(fastify) {
  const repo = TournamentRepo(fastify.db);
  const matches = MatchRepo(fastify.db);
  const accountRepo = TournamentAccountRepo(fastify.db);
  const ladderRepo = LadderRepo(fastify.db);
  const drawVersions = DrawVersionRepo(fastify.db);

  fastify.get('/tournaments', async () => {
    return await repo.list();
  });

  fastify.get('/tournaments/:id', { schema: { response: { 200: tournamentResponseSchema } } }, async (req) => {
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    
    const players = await repo.getPlayers(req.params.id);
    // Fill in the main race the draw uses (self-report, else the top-third inference)
    // so the bracket can colour rows without asking the lab per player.
    try {
      const mainRaces = ladderRepo.mainRacesPeek();
      for (const player of players) {
        if (!player.main_race) player.main_race = mainRaces.get(player.id)?.main || null;
      }
    } catch (_) {
      // A tournament response must not fail because the lab could not be computed.
    }
    const ms = await repo.getMatches(req.params.id);
    const votes = await repo.getVotes(req.params.id);
    const custom_votes = await repo.getCustomVotes(req.params.id);

    const tournamentAccounts = await accountRepo.listByTournament(req.params.id);
    const accountsByPlayer = {};
    for (const a of tournamentAccounts) {
      (accountsByPlayer[a.player_id] = accountsByPlayer[a.player_id] || []).push(a);
    }

    // Dynamically retrieve player races from uploaded replays
    const matchIds = ms.map(m => m.id);
    const replays = await repo.replaysForMatches(matchIds);

    // Race evidence per match. `race` stays the actual race for compatibility;
    // the bracket uses pick (Random stays R) plus the actual play race.
    const matchRaces = computeMatchRaces({
      matches: ms,
      replays,
      players,
      accountsByPlayer
    });
    const matchesWithRaces = ms.map(m => {
      const races = matchRaces.get(m.id);
      const p1 = races?.get(m.player1_id);
      const p2 = races?.get(m.player2_id);
      return {
        ...m,
        // `race` stays the actual race for older consumers; the bracket uses
        // pick (Random stays R) plus the actual play race for a second icon.
        p1_race: p1?.race || null,
        p1_pick_race: p1?.pick_race || null,
        p1_play_race: p1?.play_race || null,
        p2_race: p2?.race || null,
        p2_pick_race: p2?.pick_race || null,
        p2_play_race: p2?.play_race || null
      };
    });

    const playerRaces = {};
    const playerPlayRaces = {};
    for (const p of players) {
      playerRaces[p.id] = {};
      playerPlayRaces[p.id] = {};
    }
    for (const byPlayer of matchRaces.values()) {
      for (const [playerId, info] of byPlayer) {
        if (!playerRaces[playerId]) continue;
        for (const [race, count] of Object.entries(info.pick_counts || {})) {
          playerRaces[playerId][race] = (playerRaces[playerId][race] || 0) + count;
        }
        for (const [race, count] of Object.entries(info.play_counts || {})) {
          playerPlayRaces[playerId][race] = (playerPlayRaces[playerId][race] || 0) + count;
        }
      }
    }

    const topRaceOf = (counts) => {
      const sorted = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]);
      return sorted.length > 0 ? sorted[0][0] : null;
    };

    const playersWithRace = players.map(p => {
      const pickRace = topRaceOf(playerRaces[p.id]);
      const playRace = topRaceOf(playerPlayRaces[p.id]);
      return {
        ...p,
        race: pickRace || 'U',
        play_race: playRace || null,
        tournament_accounts: accountsByPlayer[p.id] || []
      };
    });

    const ladder = await ladderRepo.getRatings();
    const playersWithLadder = playersWithRace.map(p => {
      const l = ladder.byId.get(p.id);
      return {
        ...p,
        ladder_mmr: l?.mmr ?? 3000,
        ladder_games: l?.games ?? 0,
        ladder_provisional: l ? l.provisional : true,
        ladder_active: l
          ? new Date(l.last_game_at).getTime() >= ladder.cutoff
          : null,
        ladder_tier: l?.tier ?? { key: 'unrated', group: 'unrated', name: '未定级' }
      };
    });

    return {
      ...t,
      players: playersWithLadder,
      matches: matchesWithRaces,
      votes,
      custom_votes,
      accounts: tournamentAccounts
    };
  });

  fastify.get('/tournaments/:id/stream', { sse: 'only' }, async (req, reply) => {
    const { id: tournamentId } = req.params;
    
    reply.headers({
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no'
    });

    const stream = new Readable({
      objectMode: true,
      read() {}
    });

    const listener = (data) => {
      stream.push({ data });
    };

    fastify.tournamentEvents.on(`update:${tournamentId}`, listener);

    req.raw.on('close', () => {
      fastify.tournamentEvents.off(`update:${tournamentId}`, listener);
      stream.push(null);
    });

    await reply.sse.send(stream);
  });

  // ---- Tournament-scoped Battle.net account links (temporary / borrowed accounts) ----
  fastify.get('/tournaments/:id/accounts', async (req) => {
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    return await accountRepo.listByTournament(req.params.id);
  });

  fastify.post('/tournaments/:id/accounts', async (req) => {
    requireOrganizer(fastify, req);
    const { id: tournamentId } = req.params;
    const { player_id, accounts } = req.body;
    if (!player_id) throw fastify.httpErrors.badRequest('player_id is required');
    if (!Array.isArray(accounts) || accounts.length === 0) {
      throw fastify.httpErrors.badRequest('accounts array is required');
    }
    const t = await repo.getById(tournamentId);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');

    const rows = accounts.map((a) => ({
      account_key: a.account_key || bnetEntryKey(a),
      player_id,
      account_name: a.name || a.account_name || '',
      url: a.url || '',
      toon_handle: a.toon_handle || null,
      region: a.region || null,
      subregion: a.subregion != null ? a.subregion : null
    })).filter(r => r.account_key);

    await accountRepo.upsertMany(tournamentId, rows);
    fastify.tournamentEvents.emit(`update:${tournamentId}`, { type: 'accounts_updated', player_id });
    return await accountRepo.listByTournament(tournamentId);
  });

  fastify.delete('/tournaments/:id/accounts', async (req) => {
    requireOrganizer(fastify, req);
    const { id: tournamentId } = req.params;
    const { account_key } = req.body || {};
    if (!account_key) throw fastify.httpErrors.badRequest('account_key is required');
    const removed = await accountRepo.remove(tournamentId, account_key);
    fastify.tournamentEvents.emit(`update:${tournamentId}`, { type: 'accounts_updated' });
    return { success: true, removed };
  });

  fastify.post('/tournaments', async (req) => {
    requireOrganizer(fastify, req);
    const { id, name, description, player_capacity, hold_third_place, loser_advances, best_of } = req.body;
    if (!id || !name) throw fastify.httpErrors.badRequest('id and name are required');
    const existing = await repo.getById(id);
    if (existing) throw fastify.httpErrors.conflict('Tournament ID already exists');
    if (player_capacity != null && (!Number.isInteger(Number(player_capacity)) || Number(player_capacity) < 2 || Number(player_capacity) > 128)) {
      throw fastify.httpErrors.badRequest('player_capacity must be between 2 and 128');
    }
    let normalizedBestOf = 1;
    if (best_of != null) {
      const n = Number(best_of);
      if (!Number.isInteger(n) || n < 1 || n > 99 || n % 2 === 0) {
        throw fastify.httpErrors.badRequest('best_of must be an odd number between 1 and 99');
      }
      normalizedBestOf = n;
    }
    return await repo.create({ id, name, description, player_capacity, hold_third_place, loser_advances, best_of: normalizedBestOf });
  });

  fastify.get('/calendar.ics', async (req, reply) => {
    const tournaments = await repo.scheduledUpcoming();
    const ics = buildCalendarFeed(tournaments);
    reply.header('Content-Type', 'text/calendar; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="suck-calendar.ics"');
    return ics;
  });

  fastify.get('/tournaments/:id/calendar.ics', async (req, reply) => {
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const ics = buildTournamentIcs({
      id: t.id,
      name: t.name,
      scheduledTime: t.scheduled_time,
    });
    if (!ics) throw fastify.httpErrors.badRequest('Tournament has no scheduled time');
    reply.header('Content-Type', 'text/calendar; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${t.id}.ics"`);
    return ics;
  });

  fastify.patch('/tournaments/:id', async (req) => {
    requireOrganizer(fastify, req);
    const name = String(req.body?.name || '').trim();
    if (!name) throw fastify.httpErrors.badRequest('name is required');
    const updated = await repo.rename(req.params.id, name);
    if (!updated) throw fastify.httpErrors.notFound('Tournament not found');
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'name_changed', name });
    return updated;
  });

  fastify.post('/tournaments/:id/status', async (req) => {
    requireOrganizer(fastify, req);
    const { status, scheduled_time, created_at, updated_at } = req.body;
    const valid = ['registration', 'voting', 'in_progress', 'completed'];
    if (!valid.includes(status)) throw fastify.httpErrors.badRequest('Invalid status');
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const wasVoting = t.status === 'voting';
    // 回退到投票等于比赛时间尚未确定：清空 scheduled_time，否则投票页、日历订阅和开赛提醒
    // 会继续沿用上一轮已被作废的时间（updateStatus 把 undefined 当作"不要动这一列"）。
    const nextScheduledTime = status === 'voting' ? '' : scheduled_time;

    await withTransaction(fastify.db, async (client) => {
      if (status === 'registration' || status === 'voting') {
        await client.query('UPDATE axsuck.tournaments SET active_match_id = NULL WHERE id = $1', [req.params.id]);
        await client.query('DELETE FROM axsuck.matches WHERE tournament_id = $1', [req.params.id]);
      }
    });

    await repo.updateStatus(req.params.id, status, nextScheduledTime, created_at, updated_at);

    // Voting and a confirmed time are the two moments people asked to hear about.
    // Neither is time based, so they are sent here rather than by the scheduler.
    const current = await repo.getById(req.params.id);
    if (status === 'voting' && !wasVoting) {
      sendToAll(fastify, 'voting_open', current).catch((err) => fastify.log?.warn?.({ err }, 'push voting_open failed'));
    }
    if (nextScheduledTime && nextScheduledTime !== (t.scheduled_time || '')) {
      // A changed time deserves a fresh reminder, so the dedupe rows are cleared.
      fastify.pushRepo?.resetReminders?.(req.params.id);
      sendToAll(fastify, 'time_confirmed', current).catch((err) => fastify.log?.warn?.({ err }, 'push time_confirmed failed'));
    }

    let autoRegistered = [];
    if (wasVoting && status === 'registration') {
      try {
        autoRegistered = await repo.autoRegisterVoters(req.params.id, scheduled_time);
        if (autoRegistered.length > 0 && t.seed_mode !== 'manual') {
          await ladderRepo.autoSeeds(req.params.id);
        }
      } catch (err) {
        fastify.log.error({ err, tournament: req.params.id }, 'auto-register voters failed');
      }
    }

    const updated = await repo.getById(req.params.id);
    
    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'status_changed', status });
    if (autoRegistered.length > 0) {
      fastify.tournamentEvents.emit(`update:${req.params.id}`, {
        type: 'players_auto_registered',
        player_ids: autoRegistered,
      });
    }
    
    return { ...updated, auto_registered: autoRegistered };
  });

  fastify.post('/tournaments/:id/overlay-state', async (req) => {
    requireOrganizer(fastify, req);
    const { overlay_scene, overlay_round } = req.body;
    const valid = ['auto', 'intro', 'ingame', 'intermission', 'hybrid'];
    if (overlay_scene && !valid.includes(overlay_scene)) throw fastify.httpErrors.badRequest('Invalid overlay_scene');
    
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');

    const updated = await repo.updateOverlayState(req.params.id, overlay_scene, overlay_round);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'overlay_state_updated', overlay_scene, overlay_round });

    return updated;
  });

  fastify.post('/tournaments/:id/seeds', {
    schema: {
      body: {
        type: 'object',
        required: ['player_ids'],
        properties: {
          player_ids: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1 },
        },
        additionalProperties: true,
      },
    },
  }, async (req) => {
    requireOrganizer(fastify, req);
    const { player_ids } = req.body;
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    await repo.setSeeds(req.params.id, player_ids);
    await ladderRepo.setSeedMode(req.params.id, 'manual');
    await rebuildBracketIfRegistration(req.params.id);
    // drawContext is what makes the stored bracket comparable to the live one; it
    // was referenced here without being fetched, so adopting a seed order threw.
    const context = await ladderRepo.drawContext(req.params.id);
    // Only adopted draws are kept: the history is what the group actually chose,
    // including two different ones adopted in the same round.
    await drawVersions.record(req.params.id, {
      seedOrder: player_ids,
      bracket: (() => {
        const byId = new Map(context?.current?.map((player) => [player.id, player]) || []);
        const players = player_ids.map((id) => byId.get(id)).filter(Boolean);
        if (players.length < 2) return null;
        return analyzeDraw(players, { loserAdvances: true }).bracket;
      })(),
      createdBy: await resolveRequester(fastify, req),
      source: 'adopt',
    });
    
    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'seeds_updated' });
    
    return await repo.getPlayers(req.params.id);
  });

  /**
   * Seeds and matches are two views of one decision: whenever the order changes,
   * the bracket has to be rebuilt, or the preview shows the old slots with new
   * seed numbers (1v8 quietly becoming 8v7). Registration only - after the start
   * there are results to lose.
   */
  async function rebuildBracketIfRegistration(tournamentId) {
    const current = await repo.getById(tournamentId);
    if (current?.status !== 'registration') return;
    await fastify.matchRepo.generateBracket(tournamentId).catch((err) => {
      fastify.log.warn({ err, tournament: tournamentId }, 'bracket rebuild after seed change failed');
    });
    fastify.tournamentEvents.emit(`update:${tournamentId}`, { type: 'bracket_updated' });
  }

  fastify.post('/tournaments/:id/seeds/auto', async (req) => {
    requireOrganizer(fastify, req);
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const seeded = await ladderRepo.autoSeeds(req.params.id);
    await rebuildBracketIfRegistration(req.params.id);
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'seeds_updated' });
    return seeded;
  });

  /**
   * Re-draw the seeds with the scored draw and leave the tournament on the
   * automatic mode, so later registrations keep re-drawing the same way.
   */
  fastify.post('/tournaments/:id/seeds/draw', async (req) => {
    requireOrganizer(fastify, req);
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const seeded = await ladderRepo.drawSeeds(req.params.id);
    const order = (seeded?.players || seeded || [])
      .filter((player) => player && player.id && player.seed != null)
      .sort((a, b) => a.seed - b.seed)
      .map((player) => player.id);
    if (order.length) {
      await drawVersions.record(req.params.id, {
        seedOrder: order,
        score: seeded?.score ?? null,
        novelty: seeded?.novelty ?? null,
        repeats: seeded?.repeats ?? null,
        createdBy: await resolveRequester(fastify, req),
        source: 'draw',
      });
    }
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'seeds_updated' });
    return seeded;
  });

  fastify.post('/tournaments/:id/seeds/randomize', async (req) => {
    requireOrganizer(fastify, req);
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const body = req.body || {};
    const options = {};
    if (body.band != null && Number.isFinite(Number(body.band))) {
      options.band = Math.max(0, Math.min(400, Number(body.band)));
    }
    if (body.keep_top != null && Number.isFinite(Number(body.keep_top))) {
      options.keepTop = Math.max(0, Math.min(8, Number(body.keep_top)));
    }
    if (body.keep_bottom != null && Number.isFinite(Number(body.keep_bottom))) {
      options.keepBottom = Math.max(0, Math.min(8, Number(body.keep_bottom)));
    }
    if (body.pure === true) options.pure = true;
    const seeded = await ladderRepo.randomizeSeeds(req.params.id, options);
    await rebuildBracketIfRegistration(req.params.id);
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'seeds_updated' });
    return seeded;
  });

  /**
   * Bracket quality of the stored seed order, plus the pure MMR order for
   * comparison. Read-only: nothing is written and no draw is made.
   */
  // The tournament page asks for this several times per load and again after every
  // mutation; each call re-runs the bracket analysis. A short cache turns a burst
  // into one computation - the global write hook already invalidates on change.
  const qualityCache = new Map();
  function qualityFor(tournamentId, compute) {
    const hit = qualityCache.get(tournamentId);
    if (hit && Date.now() - hit.at < 10_000) return hit.promise;
    const promise = compute().catch((error) => {
      qualityCache.delete(tournamentId);
      throw error;
    });
    qualityCache.set(tournamentId, { at: Date.now(), promise });
    return promise;
  }

  fastify.get('/tournaments/:id/seeds/quality', { schema: { response: { 200: qualityResponseSchema } } }, async (req) => qualityFor(req.params.id, async () => {
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const context = await ladderRepo.drawContext(req.params.id);
    if (context.current.length < 2) {
      throw fastify.httpErrors.badRequest('At least 2 registered players are required');
    }
    const analysis = (order) =>
      analyzeDraw(order, {
        loserAdvances: context.loserAdvances,
        headToHead: context.headToHead,
      });
    const current = analysis(context.current);
    const auto = analysis(context.auto);
    return {
      playerCount: context.current.length,
      loserAdvances: context.loserAdvances,
      gapThreshold: current.gapThreshold,
      current,
      auto: sameSeedOrder(current, auto) ? null : auto,
    };
  }));

  /**
   * Random draw candidates for the organizer to pick from: `attempts` uniform
   * shuffles are scored and the best `keep` distinct ones are returned. Applying
   * one is the ordinary POST /tournaments/:id/seeds with that seed order.
   */
  fastify.post('/tournaments/:id/seeds/draw-candidates', async (req) => {
    requireOrganizer(fastify, req);
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const body = req.body || {};
    const keep = clampNumber(body.keep, 5, 1, 10);

    const context = await ladderRepo.drawContext(req.params.id);
    if (context.current.length < 2) {
      throw fastify.httpErrors.badRequest('At least 2 registered players are required');
    }
    const fatigueOf = await ladderRepo.fatigueLookup(req.params.id);
    const analysis = (order) =>
      analyzeDraw(order, {
        loserAdvances: context.loserAdvances,
        headToHead: context.headToHead,
        fatigueOf,
      });
    const attempts = clampNumber(
      body.attempts,
      candidateAttemptsFor(context.players.length),
      20,
      5000
    );
    const drawn = drawCandidates(context.players, {
      attempts,
      keep,
      loserAdvances: context.loserAdvances,
      headToHead: context.headToHead,
      fatigueOf,
    });
    const current = analysis(context.current);
    const auto = analysis(context.auto);
    // The stored bracket is shown as its own card, so a sample that happens to
    // draw it again would only duplicate it.
    const currentKey = bracketKeyOf(current.seedOrder);
    // The list ranks on the same scale the automatic draw uses: quality minus the
    // rematch penalty. Ranking on quality alone is what made five cards all show
    // the same first-round rematch.
    const recentPairs = await ladderRepo.recentOpponentPairs(req.params.id);
    const pairKey = (left, right) =>
      String(left) < String(right) ? left + '|' + right : right + '|' + left;
    const withRepeats = (candidate) => {
      let repeats = 0;
      for (const [left, right] of firstRoundPairs(candidate.seedOrder)) {
        if (left && right && recentPairs.has(pairKey(left, right))) repeats += 1;
      }
      return { ...candidate, repeats, utility: candidate.score - DEFAULT_REPEAT_PENALTY * repeats };
    };
    const candidates = drawn.candidates
      .filter((candidate) => bracketKeyOf(candidate.seedOrder) !== currentKey)
      .map(withRepeats)
      .sort((a, b) => (b.funScore ?? b.utility) - (a.funScore ?? a.utility));

    return {
      playerCount: context.current.length,
      loserAdvances: context.loserAdvances,
      gapThreshold: drawn.gapThreshold,
      attempts: drawn.attempts,
      considered: drawn.considered,
      current,
      auto: sameSeedOrder(current, auto) ? null : auto,
      candidates,
    };
  });

  fastify.get('/tournaments/:id/seeds/draw-versions', async (req) => {
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const context = await ladderRepo.drawContext(req.params.id);
    const byId = new Map(context.current.map((player) => [player.id, player]));
    const versions = await drawVersions.list(req.params.id, req.query?.limit);
    // Ship the projected bracket with each stored order: a row of numbers says
    // nothing, the bracket is what an organizer actually compares.
    return {
      versions: versions.map((version) => {
        const order = Array.isArray(version.seed_order) ? version.seed_order : JSON.parse(version.seed_order);
        // A stored bracket is a frozen historical fact; only rows written before
        // migration 017 need the projection recomputed.
        if (version.bracket) return { ...version, seed_order: order };
        const players = order.map((id) => byId.get(id)).filter(Boolean);
        if (players.length < 2) return { ...version, bracket: null };
        const analysis = analyzeDraw(players, {
          loserAdvances: context.loserAdvances,
          headToHead: context.headToHead,
        });
        return { ...version, bracket: analysis.bracket, seed_order: order };
      }),
    };
  });

  fastify.post('/tournaments/:id/seeds/draw-versions/:versionId/adopt', async (req) => {
    requireOrganizer(fastify, req);
    const adopted = await drawVersions.adopt(req.params.id, req.params.versionId);
    if (!adopted) throw fastify.httpErrors.notFound('Draw version not found');
    await rebuildBracketIfRegistration(req.params.id);
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'seeds_adopted', versionId: adopted.id });
    return { adopted: adopted.id, seedOrder: adopted.seed_order };
  });

  fastify.post('/tournaments/:id/bracket', async (req) => {
    requireOrganizer(fastify, req);
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const bracket = await matches.generateBracket(req.params.id);
    
    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'bracket_generated' });
    
    return bracket;
  });

  fastify.get('/tournaments/:id/bracket', async (req) => {
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    return await matches.getByTournament(req.params.id);
  });

  fastify.post('/tournaments/:id/active-match', async (req) => {
    requireOrganizer(fastify, req);
    const { active_match_id } = req.body;
    const t = await repo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    
    await repo.setActiveMatch(req.params.id, active_match_id);

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'active_match_updated', active_match_id });

    return await repo.getById(req.params.id);
  });

  fastify.post('/tournaments/:id/import', async (req) => {
    requireOrganizer(fastify, req);
    const { id } = req.params;
    const { name, description, status, player_capacity, hold_third_place, loser_advances, best_of, scheduled_time, created_at, updated_at, players, matches: rawMatches } = req.body;
    if (player_capacity != null && (!Number.isInteger(Number(player_capacity)) || Number(player_capacity) < 2 || Number(player_capacity) > 128)) {
      throw fastify.httpErrors.badRequest('player_capacity must be between 2 and 128');
    }
    let importedBestOf = 1;
    if (best_of != null) {
      const n = Number(best_of);
      if (!Number.isInteger(n) || n < 1 || n > 99 || n % 2 === 0) {
        throw fastify.httpErrors.badRequest('best_of must be an odd number between 1 and 99');
      }
      importedBestOf = n;
    }

    await withTransaction(fastify.db, async (client) => {
      // 1. Upsert tournament
      await client.query(`
        INSERT INTO axsuck.tournaments (id, name, description, status, player_capacity, hold_third_place, loser_advances, best_of, scheduled_time, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        ON CONFLICT(id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          status = EXCLUDED.status,
          player_capacity = EXCLUDED.player_capacity,
          hold_third_place = EXCLUDED.hold_third_place,
          loser_advances = EXCLUDED.loser_advances,
          best_of = EXCLUDED.best_of,
          scheduled_time = EXCLUDED.scheduled_time,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at
      `, [
        id,
        name,
        description || '',
        status || 'completed',
        player_capacity || 128,
        hold_third_place ? 1 : 0,
        loser_advances !== undefined ? (loser_advances ? 1 : 0) : 1,
        importedBestOf,
        scheduled_time || '',
        created_at || new Date().toISOString(),
        updated_at || new Date().toISOString()
      ]);

      // Imported historical tournaments keep the source seed order; do not auto-sort them.
      await client.query('UPDATE axsuck.tournaments SET seed_mode = $1 WHERE id = $2', ['manual', id]);

      // 2. Clear existing matches & players mapping for this tournament
      await client.query('DELETE FROM axsuck.matches WHERE tournament_id = $1', [id]);
      await client.query('DELETE FROM axsuck.tournament_players WHERE tournament_id = $1', [id]);

      // 3. Insert players & tournament_players
      for (const p of players || []) {
        await client.query(`
          INSERT INTO axsuck.players (id, flag, team, link)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT(id) DO NOTHING
        `, [p.id, p.flag || 'cn', p.team || '', p.link || '']);

        await client.query(`
          INSERT INTO axsuck.tournament_players (tournament_id, player_id, seed, team, flag, link)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT(tournament_id, player_id) DO UPDATE SET
            seed = EXCLUDED.seed,
            team = EXCLUDED.team,
            flag = EXCLUDED.flag,
            link = EXCLUDED.link
        `, [id, p.id, p.seed || null, p.team || '', p.flag || 'cn', p.link || '']);
      }

      // 4. Reconstruct matches top-down
      const reconstructedMatches = [];
      const matchInputs = rawMatches || [];
      
      let maxRound = 0;
      for (const m of matchInputs) {
        if (m.round > maxRound) {
          maxRound = m.round;
        }
      }

      if (maxRound > 0) {
        const finalMatch = matchInputs.find(m => m.round === maxRound);
        if (finalMatch) {
          reconstructedMatches.push({
            round: maxRound,
            position: 1,
            player1_id: finalMatch.player1_id || null,
            player2_id: finalMatch.player2_id || null,
            score1: finalMatch.score1 || 0,
            score2: finalMatch.score2 || 0,
            winner_id: finalMatch.winner_id || null,
            status: finalMatch.status || 'pending'
          });
        }

        // rounds count up from the first round: walk the tree from the final down
        for (let r = maxRound; r > 1; r--) {
          const currentRoundMatches = reconstructedMatches.filter(m => m.round === r);
          for (const parent of currentRoundMatches) {
            if (parent.player1_id) {
              const childMatch = matchInputs.find(m => m.round === r - 1 && (m.player1_id === parent.player1_id || m.player2_id === parent.player1_id));
              if (childMatch) {
                reconstructedMatches.push({
                  round: r - 1,
                  position: parent.position * 2 - 1,
                  player1_id: childMatch.player1_id || null,
                  player2_id: childMatch.player2_id || null,
                  score1: childMatch.score1 || 0,
                  score2: childMatch.score2 || 0,
                  winner_id: childMatch.winner_id || null,
                  status: childMatch.status || 'pending'
                });
              } else {
                reconstructedMatches.push({
                  round: r - 1,
                  position: parent.position * 2 - 1,
                  player1_id: parent.player1_id,
                  player2_id: null,
                  score1: 0,
                  score2: 0,
                  winner_id: parent.player1_id,
                  status: 'completed'
                });
              }
            }

            if (parent.player2_id) {
              const childMatch = matchInputs.find(m => m.round === r - 1 && (m.player1_id === parent.player2_id || m.player2_id === parent.player2_id));
              if (childMatch) {
                reconstructedMatches.push({
                  round: r - 1,
                  position: parent.position * 2,
                  player1_id: childMatch.player1_id || null,
                  player2_id: childMatch.player2_id || null,
                  score1: childMatch.score1 || 0,
                  score2: childMatch.score2 || 0,
                  winner_id: childMatch.winner_id || null,
                  status: childMatch.status || 'pending'
                });
              } else {
                reconstructedMatches.push({
                  round: r - 1,
                  position: parent.position * 2,
                  player1_id: parent.player2_id,
                  player2_id: null,
                  score1: 0,
                  score2: 0,
                  winner_id: parent.player2_id,
                  status: 'completed'
                });
              }
            }
          }
        }
      }

      const thirdPlaceMatch = matchInputs.find(m => m.round === 0);
      if (thirdPlaceMatch) {
        reconstructedMatches.push({
          round: 0,
          position: 1,
          player1_id: thirdPlaceMatch.player1_id || null,
          player2_id: thirdPlaceMatch.player2_id || null,
          score1: thirdPlaceMatch.score1 || 0,
          score2: thirdPlaceMatch.score2 || 0,
          winner_id: thirdPlaceMatch.winner_id || null,
          status: thirdPlaceMatch.status || 'pending'
        });
      }

      for (const m of reconstructedMatches) {
        await client.query(`
          INSERT INTO axsuck.matches (tournament_id, round, position, player1_id, player2_id, score1, score2, winner_id, status)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `, [
          id,
          m.round,
          m.position,
          m.player1_id,
          m.player2_id,
          m.score1,
          m.score2,
          m.winner_id,
          m.status
        ]);
      }

    });

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${id}`, { type: 'imported' });

    return { success: true };
  });
}