import { PlayerRepo } from '../repositories/player-repo.js';
import { TournamentRepo } from '../repositories/tournament-repo.js';
import { LadderRepo } from '../repositories/ladder-repo.js';
import { getPlayerInfoFromReplay, bnetEntryKey } from './replays.js';
import {
  applyPodiums,
  computePodiums,
  emptyPodiumCount,
  tournamentFormat
} from '../lib/podium.js';
import { normalizeMainRace } from '../lib/main-races.js';
import { withTransaction } from '../lib/transaction.js';
import { resolvePlayerId, resolveRequester, bumpIdentityVersion } from '../lib/identity.js';
import { statisticsResponseSchema } from '../lib/schemas/statistics.js';
import { ResponseCache } from '../lib/response-cache.js';

export default async function playersRoutes(fastify) {
  const repo = PlayerRepo(fastify.db);
  const tourneyRepo = TournamentRepo(fastify.db);
  const ladderRepo = LadderRepo(fastify.db);

  fastify.get('/players', async () => {
    const [players, lastGames] = await Promise.all([
      repo.list(),
      ladderRepo.lastGameAt(),
    ]);
    return players.map((p) => ({
      ...p,
      last_game_at: lastGames.get(p.id) || null,
    }));
  });

  fastify.get('/players/:id', async (req) => {
    const id = req.params.id;
    const p = await repo.getById(id);
    if (!p) throw fastify.httpErrors.notFound('Player not found');
    return {
      ...p,
      tournaments: await repo.getTournaments(id),
    };
  });

  // "touch" is what a device calls on load. It must follow a rename: the id in the
  // URL may be the name the device learned before an organizer changed it.
  // "touch" only records that a known player was seen. Creating a player here was
  // how a stale device minted a second one under an old name; registration is the
  // only place that may create a player now.
  fastify.post('/players/:id/touch', async (req) => {
    const id = await resolvePlayerId(fastify, req, req.params.id);
    if (!id) throw fastify.httpErrors.badRequest('id is required');
    const existing = await repo.getById(id);
    if (!existing) throw fastify.httpErrors.notFound('Player not found');
    return await repo.touch(id);
  });

  // ---- Global (permanent) Battle.net account links ----

  /** Who is this device? The key is the internal identity; the id is the name. */
  fastify.get('/session/whoami', async (req) => {
    const raw = req.headers['x-player-key'];
    if (!raw) return { player: null };
    const key = decodeURIComponent(String(raw));
    return { player: await fastify.playerRepo.byKey(key) };
  });

  /**
   * Rename: the text id *is* the displayed name, so this is an UPDATE, not a new
   * record. The five foreign keys cascade; matches and the replay winner text have
   * no constraint and are moved in the same transaction.
   */
  fastify.post('/players/:id/rename', {
    schema: {
      body: {
        type: 'object',
        required: ['newId'],
        properties: { newId: { type: 'string', minLength: 1, maxLength: 64 } },
        additionalProperties: false,
      },
    },
  }, async (req) => {
    const oldId = decodeURIComponent(req.params.id);
    const newId = String(req.body.newId || '').trim();
    if (newId === oldId) return repo.getById(oldId);
    if (await repo.getById(newId)) throw fastify.httpErrors.conflict('New Player ID already exists');
    if (!(await repo.getById(oldId))) throw fastify.httpErrors.notFound('Player not found');

    await withTransaction(fastify.db, async (client) => {
      await client.query('UPDATE axsuck.matches SET player1_id = $2 WHERE player1_id = $1', [oldId, newId]);
      await client.query('UPDATE axsuck.matches SET player2_id = $2 WHERE player2_id = $1', [oldId, newId]);
      await client.query('UPDATE axsuck.matches SET winner_id = $2 WHERE winner_id = $1', [oldId, newId]);
      await client.query('UPDATE axsuck.match_replays SET winner = $2 WHERE winner = $1', [oldId, newId]);
      await client.query('UPDATE axsuck.players SET id = $2 WHERE id = $1', [oldId, newId]);
    });
    bumpIdentityVersion();
    fastify.tournamentEvents?.emit('update', { type: 'player_id_changed', oldId, newId });
    return repo.getById(newId);
  });

  /** Who is this device? The key is the internal identity; the id is the name. */

  /**
   * Rename: the text id *is* the displayed name, so this is an UPDATE, not a new
   * record. The five foreign keys cascade; matches and the replay winner text have
   * no constraint and are moved in the same transaction.
   */


  fastify.delete('/players/:id', async (req) => {
    const { id } = req.params;
    
    const p = await repo.getById(id);
    if (!p) throw fastify.httpErrors.notFound('Player not found');

    // Check if player has match appearances
    if ((await fastify.playerRepo.matchAppearances(id)) > 0) {
      throw fastify.httpErrors.badRequest('该选手已经在对阵比赛中出场，无法直接删除。请使用“合并选手”功能将此选手合并到正确的选手中。');
    }

    await withTransaction(fastify.db, async (client) => {
      await client.query('DELETE FROM axsuck.tournament_players WHERE player_id = $1', [id]);
      await client.query('DELETE FROM axsuck.time_votes WHERE player_id = $1', [id]);
      await client.query('DELETE FROM axsuck.custom_votes WHERE player_id = $1', [id]);
      await client.query('DELETE FROM axsuck.players WHERE id = $1', [id]);
    });

    bumpIdentityVersion();
    const activeTournaments = await repo.activeTournamentIds();
    activeTournaments.forEach(t => {
      fastify.tournamentEvents.emit(`update:${t.id}`, { type: 'player_deleted', id });
    });

    return { success: true };
  });

  fastify.post('/players/:id/merge', async (req) => {
    const { id: oldId } = req.params;
    const { targetId } = req.body;
    if (!targetId) throw fastify.httpErrors.badRequest('targetId is required');
    
    const oldPlayer = await repo.getById(oldId);
    const targetPlayer = await repo.getById(targetId);
    if (!oldPlayer) throw fastify.httpErrors.notFound('Source player not found');
    if (!targetPlayer) throw fastify.httpErrors.notFound('Target player not found');
    if (oldId === targetId) throw fastify.httpErrors.badRequest('Cannot merge a player into themselves');

    await withTransaction(fastify.db, async (client) => {

      // 1. Merge tournament_players
      const oldRegistrations = (await client.query('SELECT tournament_id, seed, registered_at FROM axsuck.tournament_players WHERE player_id = $1', [oldId])).rows;
      for (const reg of oldRegistrations) {
        const targetExists = (await client.query('SELECT 1 FROM axsuck.tournament_players WHERE tournament_id = $1 AND player_id = $2', [reg.tournament_id, targetId])).rows[0];
        if (!targetExists) {
          await client.query('UPDATE axsuck.tournament_players SET player_id = $1 WHERE tournament_id = $2 AND player_id = $3', [targetId, reg.tournament_id, oldId]);
        } else {
          await client.query('DELETE FROM axsuck.tournament_players WHERE tournament_id = $1 AND player_id = $2', [reg.tournament_id, oldId]);
        }
      }

      // 2. Merge time_votes
      const oldVotes = (await client.query('SELECT tournament_id, proposed_time FROM axsuck.time_votes WHERE player_id = $1', [oldId])).rows;
      for (const vote of oldVotes) {
        const targetVoteExists = (await client.query('SELECT 1 FROM axsuck.time_votes WHERE tournament_id = $1 AND player_id = $2 AND proposed_time = $3', [vote.tournament_id, targetId, vote.proposed_time])).rows[0];
        if (!targetVoteExists) {
          await client.query('UPDATE axsuck.time_votes SET player_id = $1 WHERE tournament_id = $2 AND player_id = $3 AND proposed_time = $4', [targetId, vote.tournament_id, oldId, vote.proposed_time]);
        } else {
          await client.query('DELETE FROM axsuck.time_votes WHERE tournament_id = $1 AND player_id = $2 AND proposed_time = $3', [vote.tournament_id, oldId, vote.proposed_time]);
        }
      }

      // 3. Merge custom_votes
      const oldCustomVotes = (await client.query('SELECT tournament_id, topic, value FROM axsuck.custom_votes WHERE player_id = $1', [oldId])).rows;
      for (const cv of oldCustomVotes) {
        const targetCvExists = (await client.query('SELECT 1 FROM axsuck.custom_votes WHERE tournament_id = $1 AND player_id = $2 AND topic = $3 AND value = $4', [cv.tournament_id, targetId, cv.topic, cv.value])).rows[0];
        if (!targetCvExists) {
          await client.query('UPDATE axsuck.custom_votes SET player_id = $1 WHERE tournament_id = $2 AND player_id = $3 AND topic = $4 AND value = $5', [targetId, cv.tournament_id, oldId, cv.topic, cv.value]);
        } else {
          await client.query('DELETE FROM axsuck.custom_votes WHERE tournament_id = $1 AND player_id = $2 AND topic = $3 AND value = $4', [cv.tournament_id, oldId, cv.topic, cv.value]);
        }
      }

      // 4. Merge matches
      await client.query('UPDATE axsuck.matches SET player1_id = $1 WHERE player1_id = $2', [targetId, oldId]);
      await client.query('UPDATE axsuck.matches SET player2_id = $1 WHERE player2_id = $2', [targetId, oldId]);
      await client.query('UPDATE axsuck.matches SET winner_id = $1 WHERE winner_id = $2', [targetId, oldId]);

      // 5. Merge bnet_ids
      let targetBnet = [];
      try {
        targetBnet = typeof targetPlayer.bnet_ids === 'string' ? JSON.parse(targetPlayer.bnet_ids || '[]') : (targetPlayer.bnet_ids || []);
      } catch (e) {}
      let oldBnet = [];
      try {
        oldBnet = typeof oldPlayer.bnet_ids === 'string' ? JSON.parse(oldPlayer.bnet_ids || '[]') : (oldPlayer.bnet_ids || []);
      } catch (e) {}
      
      const mergedBnet = [...targetBnet];
      oldBnet.forEach(item => {
        const itemId = typeof item === 'string' ? item : item.id;
        const exists = mergedBnet.some(t => (typeof t === 'string' ? t : t.id) === itemId);
        if (!exists) {
          mergedBnet.push(item);
        }
      });
      await client.query('UPDATE axsuck.players SET bnet_ids = $1 WHERE id = $2', [JSON.stringify(mergedBnet), targetId]);

      // 6. Delete old player
      await client.query('DELETE FROM axsuck.players WHERE id = $1', [oldId]);

    });

    bumpIdentityVersion();
    const activeTournaments = await repo.activeTournamentIds();
    activeTournaments.forEach(t => {
      fastify.tournamentEvents.emit(`update:${t.id}`, { type: 'player_merged', oldId, targetId });
    });

    return { success: true };
  });

  fastify.post('/players', async (req) => {
    const body = req.body || {};
    if (!body.id) throw fastify.httpErrors.badRequest('id is required');
    // Profile save upserts, so a device holding a pre-rename name would create a
    // second player here. Same resolver as touch and register.
    const id = await resolvePlayerId(fastify, req, body.id);
    const { flag, team, link, battle_tags, bnet_ids, tournament_id, main_race, races } = body;

    let battleTagsStr = '{}';
    if (battle_tags) {
      battleTagsStr = typeof battle_tags === 'string' ? battle_tags : JSON.stringify(battle_tags);
    }

    const requesterId = await resolveRequester(fastify, req);
    const lastIp = (requesterId === id) ? req.ip : null;
    if (!(await repo.getById(id))) throw fastify.httpErrors.notFound('Player not found');
    const updatedPlayer = await repo.upsert(id, flag, team, link, battleTagsStr, lastIp);

    if (races !== undefined || main_race !== undefined) {
      // races is the player's own order (first = main). The legacy single value is
      // accepted as a one-element list.
      const declared = Array.isArray(races)
        ? races.map((race) => normalizeMainRace(race)).filter(Boolean)
        : [normalizeMainRace(main_race)].filter(Boolean);
      const order = await repo.setDeclaredRaces(id, declared);
      updatedPlayer.race_order = order;
      updatedPlayer.main_race = order[0] || null;
    }

    if (bnet_ids !== undefined) {
      const bnetIdsStr = typeof bnet_ids === 'string' ? bnet_ids : JSON.stringify(bnet_ids);
      await fastify.playerRepo.setBnetIdsRaw(id, bnetIdsStr);
      updatedPlayer.bnet_ids = bnetIdsStr;
    }

    if (tournament_id) {
      await fastify.playerRepo.setTournamentTeam(tournament_id, id, team);

      // Trigger real-time broadcast
      fastify.tournamentEvents.emit(`update:${tournament_id}`, { type: 'player_updated', id });
    } else {
      // If global profile edit, broadcast to active tournaments
      const activeTournaments = await repo.activeTournamentIds();
      activeTournaments.forEach(t => {
        fastify.tournamentEvents.emit(`update:${t.id}`, { type: 'player_updated', id });
      });
    }

    return updatedPlayer;
  });

  fastify.post('/tournaments/:id/register', async (req) => {
    const body = req.body || {};
    if (!body.player_id) throw fastify.httpErrors.badRequest('player_id is required');
    // A device that still holds the pre-rename name must register the current one,
    // otherwise upsert() below mints a second player under the old name.
    const player_id = await resolvePlayerId(fastify, req, body.player_id);

    const t = await tourneyRepo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    if (t.status !== 'registration') throw fastify.httpErrors.badRequest('Registration is closed');

    const existingPlayer = await repo.getById(player_id);
    const requesterId = await resolveRequester(fastify, req);
    const lastIp = (requesterId === player_id) ? req.ip : null;

    if (!existingPlayer) {
      await repo.upsert(player_id, 'cn', '', '', '{}', lastIp);
    } else {
      if (requesterId === player_id) {
        await repo.setLastIp(player_id, req.ip);
      }
    }
    const added = await tourneyRepo.addPlayer(req.params.id, player_id);
    if (!added) throw fastify.httpErrors.conflict('Already registered');

    // Registration defaults to ladder-ordered seeds; manual seed edits opt out.
    // Registration re-draws the seeds with the scored draw: the same field
    // always produces the same bracket, a changed field a different one.
    if (t.seed_mode !== 'manual') {
      await ladderRepo.drawSeeds(req.params.id);
      fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'seeds_updated' });
    }

    // The bracket is server state, not something the browser that happened to
    // register is responsible for: an OBS source or a second tab watching the page
    // never regenerates it. Before the start this is safe - there are no results to
    // lose - and it is what keeps the preview and the overlay in step.
    if (t.status === 'registration') {
      await fastify.matchRepo.generateBracket(req.params.id).catch((err) => {
        fastify.log.warn({ err, tournament: req.params.id }, 'bracket regeneration after registration failed');
      });
      fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'bracket_updated' });
    }

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'player_registered', player_id });

    return await tourneyRepo.getPlayers(req.params.id);
  });

  fastify.delete('/tournaments/:id/register', async (req) => {
    const body = req.body || {};
    if (!body.player_id) throw fastify.httpErrors.badRequest('player_id is required');
    const player_id = await resolvePlayerId(fastify, req, body.player_id);
    const t = await tourneyRepo.getById(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    await tourneyRepo.removePlayer(req.params.id, player_id);

    // Registration re-draws the seeds with the scored draw: the same field
    // always produces the same bracket, a changed field a different one.
    if (t.seed_mode !== 'manual') {
      await ladderRepo.drawSeeds(req.params.id);
      fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'seeds_updated' });
    }

    if (t.status === 'registration') {
      await fastify.matchRepo.generateBracket(req.params.id).catch((err) => {
        fastify.log.warn({ err, tournament: req.params.id }, 'bracket regeneration after unregister failed');
      });
      fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'bracket_updated' });
    }

    // Trigger real-time broadcast
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'player_unregistered', player_id });

    return { success: true };
  });
}