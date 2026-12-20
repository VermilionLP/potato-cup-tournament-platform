// War Thunder replays (.wrpl): previews and replays attached to matches.
// The parsing is packages/shared/wrpl.js; the website reads client replay
// files itself (/replay) and sends only the bytes a summary needs (header,
// mission settings, results, and the packets with the kills and flight
// paths: at most a couple of MB of a file of many MB), which the server
// reads again here, so a stored summary is always what the file says.
// Server replays are read from Gaijin's CDN by session id
// (lib/server-replays.js); anyone may preview one (rate-limited).
//
//   GET    /replays/server/:id                         preview a server replay
//   GET    /tournaments/:id/replays                    replays per match: { [matchId]: count }
//   GET    /tournaments/:id/matches/:matchId/replays   a match's replays (+ match: its two players)
//   POST   /tournaments/:id/matches/:matchId/replays   attach: { parts: { header, settings, results, events } (base64), file_name } or { server: id }
//   DELETE /tournaments/:id/matches/:matchId/replays/:replayId
//   GET    /tournaments/:id/matches/:matchId/replays/:replayId/frame   a lobby battle's replay as WTApi sent it (kind 'wtapi')
//
// Adding or removing a replay updates the match's start time and length
// (matches.started_at / duration_seconds, ReplayRepo.syncTiming); both
// write calls return them as `meta.timing`.

import { getRequesterId, isAdminRequest, requireMatchPlayerOrAdmin, requireSelfOrAdmin } from '../lib/admin.js';
import { createServerReplays, ServerReplayError, zstdOptions } from '../lib/server-replays.js';
import { HEADER_SIZE, MAX_EVENTS_SIZE, ReplayError, readReplayHeader, serverReplayId, summaryFromParts } from '@potato-cup/shared/wrpl.js';
import { MatchRepo } from '../repositories/match-repo.js';
import { ReplayRepo } from '../repositories/replay-repo.js';

const MAX_SETTINGS = 512 * 1024;
const MAX_RESULTS = 2 * 1024 * 1024;
const MAX_PER_MATCH = 20;

/** Base64 → bytes, or null; refuses anything over `max` bytes. */
export function bytesOf(value, max) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 + 4 || !/^[A-Za-z0-9+/=\s]*$/.test(value)) {
    throw new ReplayError('录像数据格式不对');
  }
  return new Uint8Array(Buffer.from(value, 'base64'));
}

/** The summary of a client replay from the parts the browser sent. */
export function summaryOfParts(parts = {}) {
  const header = bytesOf(parts.header, HEADER_SIZE);
  if (!header || header.length !== HEADER_SIZE) throw new ReplayError('录像文件头不完整');
  const head = readReplayHeader(header);
  const summary = summaryFromParts(head, {
    settings: bytesOf(parts.settings, MAX_SETTINGS),
    results: bytesOf(parts.results, MAX_RESULTS),
    events: bytesOf(parts.events, MAX_EVENTS_SIZE),
  }, zstdOptions());
  if (!summary.hasResults) throw new ReplayError('这个录像文件没有结算数据：服务器录像请用最后一段，或者粘贴录像链接');
  return summary;
}

export default async function replayRoutes(fastify, opts = {}) {
  const matches = MatchRepo(fastify.db);
  const replays = ReplayRepo(fastify.db);
  const server = opts.serverReplays || createServerReplays();

  async function serverSummary(text) {
    const id = serverReplayId(text);
    if (!id) throw fastify.httpErrors.badRequest('看不懂这个录像 ID：请粘贴服务器录像链接或场次 ID');
    try {
      return await server.summary(id);
    } catch (err) {
      if (err instanceof ServerReplayError) {
        const status = err.code === 'REPLAY_NOT_FOUND' ? 'notFound' : err.code === 'REPLAY_NO_RESULTS' ? 'conflict' : 'badGateway';
        if (status === 'badGateway') fastify.log?.warn({ err, replay: id }, 'server replay request failed');
        throw Object.assign(fastify.httpErrors[status](err.message), { code: err.code });
      }
      if (err instanceof ReplayError) throw Object.assign(fastify.httpErrors.badGateway(`服务器录像读不了：${err.message}`), { code: err.code });
      throw err;
    }
  }

  async function timingChanged(match) {
    const timing = await replays.syncTiming(match.id);
    fastify.tournamentEvents?.emit(`update:${match.tournament_id}`, { type: 'match_timing', match_id: match.id });
    return timing;
  }

  async function matchOf(req) {
    const match = await matches.getById(parseInt(req.params.matchId));
    if (!match || match.tournament_id !== req.params.id) throw fastify.httpErrors.notFound('Match not found in this tournament');
    return match;
  }

  fastify.get('/replays/server/:id', async (req) => {
    return { data: await serverSummary(req.params.id) };
  });

  fastify.get('/tournaments/:id/replays', async (req) => {
    return { data: await replays.countsByTournament(req.params.id) };
  });

  fastify.get('/tournaments/:id/matches/:matchId/replays', async (req) => {
    const match = await matchOf(req);
    // the players too, so a replay opened on its own (/replay?t=&m=&r=) can mark them
    return { data: await replays.byMatch(match.id), match: { id: match.id, player1_id: match.player1_id, player2_id: match.player2_id } };
  });

  // The two players or an admin attach a replay to their match.
  fastify.post('/tournaments/:id/matches/:matchId/replays', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const match = await matchOf(req);
    await requireMatchPlayerOrAdmin(fastify, req, match);
    const body = req.body || {};
    let summary;
    if (body.server) {
      summary = await serverSummary(body.server);
    } else if (body.parts) {
      try {
        summary = summaryOfParts(body.parts);
      } catch (err) {
        if (err instanceof ReplayError) throw Object.assign(fastify.httpErrors.badRequest(err.message), { code: err.code });
        throw err;
      }
    } else {
      throw fastify.httpErrors.badRequest('请选择录像文件或粘贴服务器录像链接');
    }
    const existing = await replays.byMatch(match.id);
    const same = existing.find((r) => r.session_id === summary.sessionId && r.kind === summary.kind);
    if (!same && existing.length >= MAX_PER_MATCH) throw fastify.httpErrors.conflict(`每场比赛最多附 ${MAX_PER_MATCH} 个录像`);
    const fileName = body.server ? null : String(body.file_name || '').slice(0, 120) || null;
    const row = await replays.save({
      tournamentId: match.tournament_id, matchId: match.id, kind: summary.kind, sessionId: summary.sessionId,
      summary, fileName, uploadedBy: getRequesterId(req) || null,
    });
    return { data: row, meta: { timing: await timingChanged(match) } };
  });

  // Whoever attached it, or an admin, takes it off.
  fastify.delete('/tournaments/:id/matches/:matchId/replays/:replayId', async (req) => {
    const match = await matchOf(req);
    const row = await replays.get(parseInt(req.params.replayId));
    if (!row || row.match_id !== match.id) throw fastify.httpErrors.notFound('没有这个录像');
    if (!isAdminRequest(req)) {
      if (!row.uploaded_by) throw fastify.httpErrors.forbidden('只有管理员可以删除这个录像');
      await requireSelfOrAdmin(fastify, req, row.uploaded_by);
    }
    await replays.remove(row.id);
    return { data: { removed: true }, meta: { timing: await timingChanged(match) } };
  });

  // The lobby bot's replays (lib/wtapi/lobby-replay.js): the whole frame, zstd(Envelope) of WTApi's replay schema.
  fastify.get('/tournaments/:id/matches/:matchId/replays/:replayId/frame', async (req, reply) => {
    const match = await matchOf(req);
    const row = await replays.frame(parseInt(req.params.replayId));
    if (!row || row.match_id !== match.id) throw fastify.httpErrors.notFound('没有这个录像的原始数据');
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', `attachment; filename="wtapi-replay-${String(row.session_id).replace(/[^0-9a-z]/gi, '')}.zst"`);
    return reply.send(row.frame);
  });
}
