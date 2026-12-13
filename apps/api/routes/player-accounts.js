import { PlayerRepo } from '../repositories/player-repo.js';
import { bnetEntryKey } from './replays.js';
import { resolvePlayerId } from '../lib/identity.js';

/**
 * Battle.net account links. Split out of routes/players.js, which had grown past
 * 800 lines: this plugin owns one column (players.bnet_ids) and can be read on its
 * own.
 */
export default async function playerAccountsRoutes(fastify) {
  const repo = fastify.playerRepo || PlayerRepo(fastify.db);

  fastify.post('/players/:id/accounts', async (req) => {
    const id = await resolvePlayerId(fastify, req, req.params.id);
    const { accounts } = req.body;
    if (!Array.isArray(accounts) || accounts.length === 0) {
      throw fastify.httpErrors.badRequest('accounts array is required');
    }
    const p = await repo.getById(id);
    if (!p) throw fastify.httpErrors.notFound('Player not found');

    let bnetIds = [];
    try { bnetIds = typeof p.bnet_ids === 'string' ? JSON.parse(p.bnet_ids || '[]') : (p.bnet_ids || []); } catch (_) {}
    if (!Array.isArray(bnetIds)) bnetIds = [];

    for (const a of accounts) {
      const key = a.account_key || bnetEntryKey(a);
      const name = (a.name || a.account_name || '').trim();
      if (!key && !name) continue;
      const idx = bnetIds.findIndex(item => {
        const iid = (typeof item === 'string' ? item : item?.id) || '';
        const k = bnetEntryKey(item);
        return (key && k === key) || (name && iid.toLowerCase().trim() === name.toLowerCase());
      });
      const entry = {
        id: name || key,
        url: a.url || '',
        toon_handle: a.toon_handle || null,
        region: a.region || null,
        subregion: a.subregion != null ? a.subregion : null
      };
      if (idx >= 0) {
        if (typeof bnetIds[idx] === 'string') bnetIds[idx] = entry;
        else bnetIds[idx] = {
          ...bnetIds[idx],
          ...entry,
          url: entry.url || bnetIds[idx].url || '',
          toon_handle: entry.toon_handle || bnetIds[idx].toon_handle || null
        };
      } else {
        bnetIds.push(entry);
      }
    }

    await repo.setBnetIds(id, bnetIds);

    const activeTournaments = await repo.activeTournamentIds();
    activeTournaments.forEach(t => {
      fastify.tournamentEvents.emit(`update:${t.id}`, { type: 'player_updated', id });
    });

    return { ...p, bnet_ids: bnetIds };
  });

  fastify.delete('/players/:id/accounts', async (req) => {
    const id = await resolvePlayerId(fastify, req, req.params.id);
    const { account_key, name } = req.body || {};
    if (!account_key && !name) throw fastify.httpErrors.badRequest('account_key or name is required');
    const p = await repo.getById(id);
    if (!p) throw fastify.httpErrors.notFound('Player not found');

    let bnetIds = [];
    try { bnetIds = typeof p.bnet_ids === 'string' ? JSON.parse(p.bnet_ids || '[]') : (p.bnet_ids || []); } catch (_) {}
    if (!Array.isArray(bnetIds)) bnetIds = [];

    const target = (name || '').toLowerCase().trim();
    const filtered = bnetIds.filter(item => {
      const k = bnetEntryKey(item);
      const iid = ((typeof item === 'string' ? item : item?.id) || '').toLowerCase().trim();
      if (account_key && k === account_key) return false;
      if (target && iid === target) return false;
      return true;
    });

    await repo.setBnetIds(id, filtered);

    const activeTournaments = await repo.activeTournamentIds();
    activeTournaments.forEach(t => {
      fastify.tournamentEvents.emit(`update:${t.id}`, { type: 'player_updated', id });
    });

    return { success: true, removed: bnetIds.length - filtered.length };
  });

  // Remove account entries that have no resolvable Battle.net URL/toon
  // (legacy display-name-only aliases that never appear in any replay).
  fastify.post('/players/cleanup-empty-accounts', async (req) => {
    const { player_ids } = req.body || {};
    const rows = Array.isArray(player_ids) && player_ids.length
      ? await repo.bnetIdsFor(player_ids)
      : await repo.bnetIdsFor(null);

    let removed = 0;
    let playersChanged = 0;
    for (const p of rows) {
      let arr = [];
      try { arr = p.bnet_ids ? (typeof p.bnet_ids === 'string' ? JSON.parse(p.bnet_ids) : p.bnet_ids) : []; } catch (_) {}
      if (!Array.isArray(arr) || arr.length === 0) continue;
      const kept = arr.filter(e => bnetEntryKey(e) !== '');
      if (kept.length !== arr.length) {
        await repo.setBnetIds(p.id, kept);
        removed += arr.length - kept.length;
        playersChanged++;
      }
    }

    const activeTournaments = await repo.activeTournamentIds();
    activeTournaments.forEach(t => {
      fastify.tournamentEvents.emit(`update:${t.id}`, { type: 'accounts_cleaned' });
    });

    return { success: true, removed, players: playersChanged };
  });
}