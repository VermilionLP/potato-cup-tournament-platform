// Liquipedia export of War Thunder TSS tournaments (tss.warthunder.com):
// the server reads the TSS event (lib/tss/client.js) and builds the wiki
// page (lib/tss/wiki.js) with the settings saved per TSS event
// (axsuck.tss_exports). Open to everyone: anyone can read an event and
// generate its page; only admins' settings are saved on the server (other
// people's stay in their browser), so the saved ones and the defaults new
// events start from are the admins'. Visitors are rate-limited
// (lib/rate-limit.js), as every page reads TSS. The site's own events have
// their export in routes/wiki.js.

import { getRequesterId, isAdminRequest, requireAdmin } from '../lib/admin.js';
import { createTssClient, loadTournament, loadRosters, loadMatchTimes, mapLimited, TssError } from '../lib/tss/client.js';
import { buildTssWikiPage, exportedMatches, matchIndex, participantTeams, suggestedLogoFile, tssLogo, tssSummary } from '../lib/tss/wiki.js';
import { defaultTssSettings, fileName, normalizeTssSettings } from '../lib/tss/settings.js';
import { TssExportRepo } from '../repositories/tss-export-repo.js';
import { TssLogoRepo } from '../repositories/tss-logo-repo.js';
import { parseLogoList, readLiquipediaPages, tssIdOfPage } from '../lib/tss/logos.js';

const TSS_ID = /^[1-9][0-9]{0,9}$/;

export default async function tssRoutes(fastify, opts = {}) {
  const repo = TssExportRepo(fastify.db);
  const logos = TssLogoRepo(fastify.db);
  const readPages = opts.readPages || readLiquipediaPages;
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
  // The logo's file name: the saved one, else the one in the list of
  // uploaded logos, else the one saved for another event with the same TSS
  // logo, else a suggested one. `uploaded`: the names this TSS logo has in
  // the list ({ image, imagedark }) or null.
  async function settingsFor(id, data, solo) {
    const row = await repo.get(id);
    const settings = row ? normalizeTssSettings(row.settings) : defaultTssSettings(await repo.latestOfKind(solo, id));
    const icon = tssLogo(data.detail);
    const uploaded = icon ? await logos.byIcon(icon) : null;
    if (icon && settings.logo && !settings.image) {
      const same = uploaded || (await repo.logoOf(icon, id));
      settings.image = fileName(same?.image) || suggestedLogoFile(data.detail, settings);
      if (same) settings.imagedark = fileName(same.imagedark);
    }
    return { settings, saved: Boolean(row), uploaded };
  }

  // Recently exported TSS events, for picking one again.
  fastify.get('/tss', async () => {
    return { data: await repo.recent(20) };
  });

  // The list of logos uploaded to Liquipedia (everyone: the export page shows it).
  fastify.get('/tss/logos', async () => {
    return { data: await logos.list() };
  });

  // Admins: add a pasted list of uploaded logos ("<file>, <TSS event or
  // Liquipedia page>" a line). Liquipedia pages are read for their TSS
  // event, and every TSS event for its logo. Returns what each line became.
  fastify.post('/tss/logos', async (req) => {
    requireAdmin(fastify, req);
    const text = String(req.body?.text || '');
    if (text.length > 50_000) throw fastify.httpErrors.badRequest('清单太长了，请分几次添加');
    const { logos: list, problems } = parseLogoList(text);
    if (!list.length && !problems.length) throw fastify.httpErrors.badRequest('清单是空的');
    if (list.length > 300) throw fastify.httpErrors.badRequest('一次最多 300 个 logo，请分几次添加');

    // Liquipedia pages -> TSS events.
    const pages = [...new Set(list.filter((l) => l.kind === 'page').map((l) => l.page))];
    let wikitext = new Map();
    let liquipediaError = '';
    if (pages.length) {
      try {
        wikitext = await readPages(pages);
      } catch (err) {
        fastify.log?.warn({ err }, 'Liquipedia pages for TSS logos');
        liquipediaError = err.code === 'LIQUIPEDIA' ? err.message : '无法连接 Liquipedia';
      }
    }
    for (const l of list) {
      if (l.kind !== 'page') continue;
      if (liquipediaError) l.status = 'liquipedia_failed';
      else if (wikitext.get(l.page) == null) l.status = 'page_missing';
      else if (!(l.tssId = tssIdOfPage(wikitext.get(l.page)) || undefined)) l.status = 'no_tss';
    }

    // TSS events -> their logos.
    const ids = [...new Set(list.filter((l) => l.tssId && !l.status).map((l) => l.tssId))];
    const details = await mapLimited(ids, 4, (tid) => client.detail(tid));
    // TSS event -> its logo; null: TSS did not answer; undefined: no such event.
    const iconOf = new Map(ids.map((tid, i) => [tid, !details[i] ? null : details[i].tournamentID ? tssLogo(details[i]) : undefined]));
    for (const l of list) {
      if (l.status || !l.tssId) {
        l.status ||= 'no_source';
        continue;
      }
      const icon = iconOf.get(l.tssId);
      l.icon = icon || '';
      l.status = icon === null ? 'tss_failed' : icon === undefined ? 'tss_missing' : icon ? 'ok' : 'no_logo';
    }

    const by = getRequesterId(req);
    for (const l of list) {
      await logos.save({ image: l.image, imagedark: l.imagedark, icon: l.icon || '', tssId: l.tssId || null, source: l.source, updatedBy: by });
    }
    return {
      data: {
        results: list.map((l) => ({ image: l.image, imagedark: l.imagedark, source: l.source, tss_id: l.tssId || null, icon: l.icon || '', status: l.status })),
        problems,
        liquipedia_error: liquipediaError,
      },
    };
  });

  // Admins: drop a logo from the list (by its file name).
  fastify.delete('/tss/logos/:image', async (req) => {
    requireAdmin(fastify, req);
    const removed = await logos.remove(String(req.params.image || ''));
    if (!removed) throw fastify.httpErrors.notFound('清单里没有这个 logo');
    return { data: { removed: true } };
  });

  // The event as the export page shows it before generating: name, format,
  // rounds, every bracket match with its number, and the settings to use.
  fastify.get('/tss/:id', async (req) => {
    const id = idOf(req);
    const data = await read(id);
    const summary = tssSummary(data);
    const { settings, saved, uploaded } = await settingsFor(id, data, summary.solo);
    return { data: { summary, matches: matchIndex(data, settings), settings, saved, uploaded } };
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
