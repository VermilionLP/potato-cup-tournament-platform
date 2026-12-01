// Liquipedia export of War Thunder TSS tournaments (tss.warthunder.com):
// the server reads the TSS event (lib/tss/client.js) and builds the wiki
// page (lib/tss/wiki.js) with the settings saved per TSS event
// (axsuck.tss_exports). Open to everyone: anyone can read an event and
// generate its page; only admins' settings are saved on the server (other
// people's stay in their browser), so the saved ones and the defaults new
// events start from are the admins'. Visitors are rate-limited
// (lib/rate-limit.js), as every page reads TSS. The site's own events have
// their export in routes/wiki.js.

import { getRequesterId, isAdminRequest } from '../lib/admin.js';
import { createTssClient, loadTournament, loadRosters, loadMatchTimes, TssError } from '../lib/tss/client.js';
import { buildTssWikiPage, exportedMatches, matchIndex, participantTeams, suggestedLogoFile, tssLogo, tssSummary } from '../lib/tss/wiki.js';
import { defaultTssSettings, fileName, normalizeTssSettings } from '../lib/tss/settings.js';
import { TssExportRepo } from '../repositories/tss-export-repo.js';

const TSS_ID = /^[1-9][0-9]{0,9}$/;

export default async function tssRoutes(fastify, opts = {}) {
  const repo = TssExportRepo(fastify.db);
  const client = opts.client || createTssClient();

  function idOf(req) {
    const id = String(req.params.id || '').trim();
    if (!TSS_ID.test(id)) throw fastify.httpErrors.badRequest('TSS 比赛 ID 是一串数字（比赛页面地址里 id= 后面的数字）');
    return id;
  }

  // A TSS request; TSS errors become 404 (no such event) or 502.
  async function fromTss(fn, id) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof TssError && err.code === 'TSS_NOT_FOUND') throw fastify.httpErrors.notFound(err.message);
      if (err instanceof TssError) {
        fastify.log?.warn({ err, tss: id }, 'TSS request failed');
        throw Object.assign(fastify.httpErrors.badGateway(err.message), { code: err.code });
      }
      throw err;
    }
  }
  const read = (id) => fromTss(() => loadTournament(client, id), id);

  // Saved settings, or the last saved ones of the same kind (1v1 / teams).
  // The logo's file name: the saved one, else the one saved for another
  // event with the same TSS logo, else a suggested one.
  async function settingsFor(id, data, solo) {
    const row = await repo.get(id);
    const settings = row ? normalizeTssSettings(row.settings) : defaultTssSettings(await repo.latestOfKind(solo, id));
    const icon = tssLogo(data.detail);
    if (icon && settings.logo && !settings.image) {
      const same = await repo.logoOf(icon, id);
      settings.image = fileName(same?.image) || suggestedLogoFile(data.detail, settings);
      if (same) settings.imagedark = fileName(same.imagedark);
    }
    return { settings, saved: Boolean(row) };
  }

  // Recently exported TSS events, for picking one again.
  fastify.get('/tss', async () => {
    return { data: await repo.recent(20) };
  });

  // The event as the export page shows it before generating: name, format,
  // rounds, every bracket match with its number, and the settings to use.
  fastify.get('/tss/:id', async (req) => {
    const id = idOf(req);
    const data = await read(id);
    const summary = tssSummary(data);
    const { settings, saved } = await settingsFor(id, data, summary.solo);
    return { data: { summary, matches: matchIndex(data, settings), settings, saved } };
  });

  // The event's TSS logo, for the page's preview and for saving it under
  // the Liquipedia file name (?name=) to upload it there.
  fastify.get('/tss/:id/logo', async (req, reply) => {
    const id = idOf(req);
    const icon = tssLogo(await fromTss(() => client.detail(id), id));
    if (!icon) throw fastify.httpErrors.notFound('这场比赛在 TSS 上没有 logo');
    const logo = await fromTss(() => client.logo(icon), id);
    const name = fileName(req.query?.name) || icon;
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    reply.header('content-type', logo.type);
    reply.header('cache-control', 'public, max-age=86400');
    reply.header('x-content-type-options', 'nosniff');
    if (req.query?.name !== undefined) {
      reply.header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    }
    return logo.body;
  });

  // Returns the page made with the settings; an admin's settings are saved.
  fastify.put('/tss/:id/wiki', async (req) => {
    const id = idOf(req);
    const settings = normalizeTssSettings(req.body?.settings);
    const data = await read(id);
    const summary = tssSummary(data);
    let pageMatches;
    try {
      pageMatches = settings.sections.results && settings.exactTimes ? exportedMatches(data, settings) : [];
    } catch (err) {
      if (err.code === 'BAD_RANGE') throw fastify.httpErrors.badRequest(err.message);
      throw err;
    }
    const solo = settings.opponent === 'solo' || (settings.opponent === 'auto' && summary.solo);
    if (settings.sections.participants && settings.rosters && !solo) {
      await loadRosters(client, data, participantTeams(data, settings).map((t) => String(t.idTeam)));
    }
    if (pageMatches.length) await loadMatchTimes(client, data, pageMatches, settings.timeField);
    const { text, warnings } = buildTssWikiPage(data, settings);
    settings.tssIcon = tssLogo(data.detail);
    const saved = isAdminRequest(req);
    if (saved) await repo.save(id, { name: summary.name, solo: summary.solo, settings, updatedBy: getRequesterId(req) });
    return { data: { wikiScript: text, warnings, settings, saved } };
  });
}
