// Vehicle pool templates used by Ban / Pick (lib/vehicle-pools.js). Everyone
// can read them; admins create, edit, copy and delete them. An event page
// reads only its own template (GET /tournaments/:id/vehicle-pool), with the
// wiki unit of each vehicle filled in (lib/wt-unit-index.js). A template also
// lists the 比赛地图 its events use (missions, migration 056). The event's
// read also carries each player's spaded vehicles in that pool (Statshark,
// lib/statshark.js) for Ban / Pick.

import { randomBytes } from 'crypto';
import { requireAdmin } from '../lib/admin.js';
import { GAME_MODES, VEHICLE_POOLS } from '../lib/tournament-config.js';
import { normalizeRules, normalizeTemplate, resolveTemplate } from '@potato-cup/shared/vehicle-pools.js';
import { withUnits } from '../lib/wt-unit-index.js';
import { VehiclePoolRepo } from '../repositories/vehicle-pool-repo.js';
import { MissionRepo } from '../repositories/mission-repo.js';
import { eventSpaded, playerSpaded, quotaLeft, refreshPlayerSpaded, statsharkConfig, syncEventSpaded } from '../lib/statshark.js';

const options = { eventTypes: VEHICLE_POOLS, gameModes: GAME_MODES };

const shape = (row) => row && { ...row, rules: normalizeRules(row.rules), game_modes: row.game_modes || [], missions: row.missions || [] };

export default async function vehiclePoolRoutes(fastify) {
  const db = fastify.db;
  const repo = VehiclePoolRepo(db);
  const missions = MissionRepo(db);

  async function listTemplates() {
    return (await repo.list()).map(shape);
  }

  // A template's maps must exist (routes/missions.js).
  async function missionsProblem(ids) {
    if (!ids?.length) return null;
    const known = await missions.knownIds(ids);
    const missing = ids.filter((x) => !known.has(x));
    return missing.length ? `没有这个地图：${missing.join(', ')}` : null;
  }

  fastify.get('/vehicle-pools', async () => ({ templates: await listTemplates() }));

  // The template an event uses (or null), as resolveTemplate picks it.
  fastify.get('/tournaments/:id/vehicle-pool', async (req) => {
    const t = await repo.eventChoice(req.params.id);
    if (!t) throw fastify.httpErrors.notFound('Tournament not found');
    const template = withUnits(resolveTemplate(await listTemplates(), t));
    const spaded = template ? await eventSpaded(db, req.params.id, template.vehicles || []) : {};
    return { template, spaded, statshark: statsharkConfig().enabled };
  });

  // Admins: fetch the event's players' spaded vehicles now (the start of an
  // event does it by itself), also those fetched lately, down to the last
  // request of the day.
  fastify.post('/tournaments/:id/spaded/refresh', async (req) => {
    requireAdmin(fastify, req);
    const cfg = statsharkConfig();
    if (!cfg.enabled) throw fastify.httpErrors.badRequest('服务器还没有配置 Statshark API（STATSHARK_API_KEY）');
    if (!(await repo.eventChoice(req.params.id))) throw fastify.httpErrors.notFound('Tournament not found');
    const result = await syncEventSpaded(db, req.params.id, { force: true, cfg, log: fastify.log });
    fastify.tournamentEvents.emit(`update:${req.params.id}`, { type: 'spaded_updated' });
    return result;
  });

  // Admins: one player's Statshark data (the spaded vehicles read), and
  // reading it again now (one request of the day's).
  fastify.get('/players/:id/spaded', async (req) => {
    requireAdmin(fastify, req);
    const p = await playerSpaded(db, req.params.id);
    if (!p) throw fastify.httpErrors.notFound('Player not found');
    return p;
  });
  fastify.post('/players/:id/spaded/refresh', async (req) => {
    requireAdmin(fastify, req);
    const cfg = statsharkConfig();
    if (!cfg.enabled) throw fastify.httpErrors.badRequest('服务器还没有配置 Statshark API（STATSHARK_API_KEY）');
    try {
      return await refreshPlayerSpaded(db, req.params.id, { cfg });
    } catch (e) {
      if (e.statusCode) throw fastify.httpErrors.createError(e.statusCode, e.message);
      throw e;
    }
  });

  // How many Statshark requests are left today (admins).
  fastify.get('/statshark/quota', async (req) => {
    requireAdmin(fastify, req);
    const cfg = statsharkConfig();
    return { enabled: cfg.enabled, limit: cfg.dailyLimit, left: cfg.enabled ? await quotaLeft(db, cfg) : null };
  });

  fastify.post('/vehicle-pools', async (req) => {
    requireAdmin(fastify, req);
    const { template, error } = normalizeTemplate(req.body, options);
    if (error) throw fastify.httpErrors.badRequest(error);
    const missing = await missionsProblem(template.missions);
    if (missing) throw fastify.httpErrors.badRequest(missing);
    const id = `pool-${randomBytes(4).toString('hex')}`;
    const row = await repo.create(id, template);
    return shape(row);
  });

  fastify.put('/vehicle-pools/:id', async (req) => {
    requireAdmin(fastify, req);
    const { template, error } = normalizeTemplate(req.body, { ...options, partial: true });
    if (error) throw fastify.httpErrors.badRequest(error);
    const missing = await missionsProblem(template.missions);
    if (missing) throw fastify.httpErrors.badRequest(missing);
    const row = await repo.update(req.params.id, template);
    if (row === undefined) throw fastify.httpErrors.badRequest('没有要修改的内容');
    if (!row) throw fastify.httpErrors.notFound('载具池模板不存在');
    return shape(row);
  });

  // Events that had picked it go back to automatic choice (ON DELETE SET NULL).
  fastify.delete('/vehicle-pools/:id', async (req) => {
    requireAdmin(fastify, req);
    if (!(await repo.remove(req.params.id))) throw fastify.httpErrors.notFound('载具池模板不存在');
    return { id: req.params.id, deleted: true };
  });
}
