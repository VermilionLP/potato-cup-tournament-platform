// A small in-memory rate limit for write requests (no dependency; one API
// process). Each client IP gets `limit` requests per `windowMs` per bucket;
// past that the request is answered with 429 and Retry-After. Reads (GET,
// HEAD, OPTIONS) are limited only by rules marked `reads`; admin requests
// and the QQ bots' requests (lib/bot-auth.js) are never limited.

import { isAdminRequest } from './admin.js';
import { isBotRequest } from './bot-auth.js';

export const RATE_LIMITS = [
  // Sign-in name lookup (GET, asked while typing): plenty for people, not for scraping.
  { bucket: 'player-lookup', reads: true, test: (path) => path === '/api/players/lookup', limit: 60, windowMs: 60_000 },
  // Binding device keys: a handful per minute is plenty.
  { bucket: 'player-key', test: (path) => /^\/api\/players\/[^/]+\/key$/.test(path), limit: 10, windowMs: 60_000 },
  // QQ / Discord sign-in: a few codes a minute; the browser checks its code every 2 seconds.
  { bucket: 'login-code', test: (path) => path === '/api/login/codes', limit: 6, windowMs: 60_000 },
  { bucket: 'login-check', test: (path) => /^\/api\/login\/codes\/[^/]+\/(check|finish)$/.test(path), limit: 60, windowMs: 60_000 },
  // TSS → Liquipedia export (open to everyone): every page built reads TSS,
  // team by team and match by match, so building is kept to a few a minute
  // and reading events to a steady pace.
  { bucket: 'tss-build', test: (path) => /^\/api\/tss\/[^/]+\/wiki$/.test(path), limit: 6, windowMs: 60_000 },
  { bucket: 'tss', reads: true, test: (path) => path === '/api/tss' || path.startsWith('/api/tss/'), limit: 30, windowMs: 60_000 },
  // War Thunder replays: a server replay preview makes a few requests to
  // Gaijin's CDN; attaching one parses it.
  { bucket: 'replay-server', reads: true, test: (path) => path.startsWith('/api/replays/server/'), limit: 10, windowMs: 60_000 },
  { bucket: 'replay-attach', test: (path) => /^\/api\/tournaments\/[^/]+\/matches\/[^/]+\/replays$/.test(path), limit: 10, windowMs: 60_000 },
  // WTApi codes go to the game chat: a few a minute.
  { bucket: 'wt-code', test: (path) => /^\/api\/players\/[^/]+\/wt-account\/(code|verify)$/.test(path), limit: 6, windowMs: 60_000 },
  // Everything else that writes: registration, votes, profiles, results.
  { bucket: 'write', test: () => true, limit: 60, windowMs: 60_000 },
];

export function createRateLimiter(rules = RATE_LIMITS, now = () => Date.now()) {
  const hits = new Map(); // `${bucket}|${ip}` -> { count, resetAt }
  let nextSweep = 0;

  function sweep(t) {
    if (t < nextSweep) return;
    nextSweep = t + 60_000;
    for (const [key, entry] of hits) if (entry.resetAt <= t) hits.delete(key);
  }

  /** null when allowed, else { retryAfter } in seconds. */
  function check(ip, path, read = false) {
    const rule = rules.find((r) => (!read || r.reads) && r.test(path));
    if (!rule) return null;
    const t = now();
    sweep(t);
    const key = `${rule.bucket}|${ip}`;
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + rule.windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count <= rule.limit) return null;
    return { retryAfter: Math.max(1, Math.ceil((entry.resetAt - t) / 1000)) };
  }

  return { check, size: () => hits.size };
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function registerRateLimit(fastify, limiter = createRateLimiter()) {
  fastify.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    if (isAdminRequest(req) || isBotRequest(req)) return;
    const path = req.url.split('?')[0];
    const blocked = limiter.check(req.ip, path, READS.has(req.method));
    if (!blocked) return;
    reply.header('Retry-After', String(blocked.retryAfter));
    throw fastify.httpErrors.tooManyRequests(`操作太频繁，请 ${blocked.retryAfter} 秒后再试`);
  });
}
