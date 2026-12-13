import Fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import fastifyStatic from '@fastify/static';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { readFileSync, existsSync } from 'fs';
import { EventEmitter } from 'events';
import dotenv from 'dotenv';

import databasePlugin from './plugins/database.js';
import { LadderRepo } from './repositories/ladder-repo.js';
import { StatsRepo } from './repositories/stats-repo.js';
import { RatingsSnapshotRepo } from './repositories/ratings-snapshot-repo.js';
import { PlayerRepo } from './repositories/player-repo.js';
import { PushRepo } from './repositories/push-repo.js';
import { TournamentRepo } from './repositories/tournament-repo.js';
import { computeRatingLab } from './lib/rating-lab.js';
import { currentIdForKey } from './lib/identity.js';
import { MatchRepo } from './repositories/match-repo.js';
import { ResponseCache } from './lib/response-cache.js';
import tournamentsRoutes from './routes/tournaments.js';
import playersRoutes from './routes/players.js';
import playerAccountsRoutes from './routes/player-accounts.js';
import playerStatsRoutes from './routes/player-stats.js';
import matchesRoutes from './routes/matches.js';
import votesRoutes from './routes/votes.js';
import ladderRoutes from './routes/ladder.js';
import ratingLabRoutes from './routes/rating-lab.js';
import replaysRoutes, { checkPythonEnvironment } from './routes/replays.js';
import pushRoutes from './routes/push.js';
import broadcastsRoutes from './routes/broadcasts.js';
import { startPushScheduler } from './lib/push-scheduler.js';
import fastifySse from '@fastify/sse';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '.env') });
const pkg = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf-8'));

// Required configuration, checked before anything connects: a missing database URL
// used to surface as a pool error on the first request instead of at boot.
const REQUIRED_ENV = ['DATABASE_URL'];
const missingEnv = REQUIRED_ENV.filter((key) => !String(process.env[key] || '').trim());
if (missingEnv.length) {
  console.error('missing required environment: ' + missingEnv.join(', '));
  process.exit(1);
}

const fastify = Fastify({
  trustProxy: true,
  bodyLimit: 104857600,
  logger: {
    level: process.env.LOG_LEVEL || 'info',
    // The session key and the recorded IP are personal data; they must not travel
    // into the log just because a request carried them.
    redact: {
      paths: [
        'req.headers["x-player-key"]',
        'req.headers.cookie',
        'req.headers.authorization',
        '*.last_ip',
        'last_ip',
        'err.last_ip',
      ],
      censor: '[redacted]',
    },
  },
});
const tournamentEvents = new EventEmitter();
fastify.decorate('tournamentEvents', tournamentEvents);

// Only writes that can change ratings or statistics invalidate the caches. The
// broadcast and overlay switches are writes too, and invalidating on those made
// a caster clicking through scenes trigger a full recompute each time.
const CACHE_RELEVANT = /\/(matches|replays|players|seeds|bracket|register|unregister|merge)(\/|$)/;
await fastify.addHook('onResponse', async (req) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return;
  if (!req.url.startsWith('/api')) return;
  if (!CACHE_RELEVANT.test(req.url)) return;
  fastify.statisticsCache?.invalidate?.();
  fastify.ladderRepo?.invalidateMainRaces?.();
  snapshotDirty = true;
});

// CORS_ORIGINS is a comma separated allowlist; unset keeps the old permissive
// behaviour so a local run without env still works, and that fallback is logged.
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
if (!allowedOrigins.length) {
  fastify.log.warn('CORS_ORIGINS is not set: every origin is allowed');
}
await fastify.register(cors, {
  credentials: true,
  origin: allowedOrigins.length
    ? (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin))
    : true,
});

// Only the routes that burn CPU are limited: a bracket optimisation or a replay
// import costs hundreds of milliseconds of a single thread.
import { createRateLimiter } from './lib/rate-limit.js';

const heavyLimits = [
  { match: /^\/api\/tournaments\/[^/]+\/seeds\/(draw|draw-candidates)$/, limiter: createRateLimiter({ max: 20 }) },
  { match: /^\/api\/tournaments\/[^/]+\/replays/, limiter: createRateLimiter({ max: 10 }) },
  { match: /^\/api\/players$/, limiter: createRateLimiter({ max: 60 }) },
];
await fastify.addHook('onRequest', async (request, reply) => {
  if (request.method !== 'POST') return;
  const path = request.url.split('?')[0];
  for (const { match, limiter } of heavyLimits) {
    if (!match.test(path)) continue;
    const verdict = limiter.consume(request.ip);
    if (verdict.allowed) return;
    reply.header('retry-after', String(verdict.retryAfterSeconds));
    return reply.code(429).send({
      statusCode: 429,
      code: 'rate_limited',
      message: 'too many requests, retry in ' + verdict.retryAfterSeconds + 's',
    });
  }
});

// Every request from a signed-in device can carry the current name back, not just
// the writes: a page load is enough for a tab to notice that it was renamed. The
// lookup is a Map hit until an identity write bumps the version.
await fastify.addHook('onRequest', async (request) => {
  const keyHeader = request.headers['x-player-key'];
  if (!keyHeader) return;
  const believed = request.headers['x-player-id'] ? decodeURIComponent(String(request.headers['x-player-id'])) : null;
  if (!believed) return;
  const current = await currentIdForKey(fastify, decodeURIComponent(String(keyHeader)));
  if (current && current !== believed) request.playerRenamedTo = current;
});

// A device that still shows an old name gets the current one back on any response,
// so it can correct itself without asking again.
await fastify.addHook('onSend', async (request, reply, payload) => {
  if (request.playerRenamedTo) reply.header('x-player-id-current', encodeURIComponent(request.playerRenamedTo));
  return payload;
});

// Cheap hardening: the API answers JSON, so it never needs to be framed or sniffed.
await fastify.addHook('onSend', async (request, reply, payload) => {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('x-frame-options', 'DENY');
  reply.header('referrer-policy', 'no-referrer');
  return payload;
});
await fastify.register(sensible);

// One shape for every failure, and a 5xx message that never leaks internals while
// the detail goes to the log with the request id.
fastify.setErrorHandler((error, request, reply) => {
  const status = Number(error.statusCode) || 500;
  if (status >= 500) request.log.error({ err: error }, 'request failed');
  reply.status(status).send({
    statusCode: status,
    code: error.code || (status >= 500 ? 'internal_error' : 'bad_request'),
    message: status >= 500 ? 'Internal Server Error' : error.message,
  });
});
await fastify.register(fastifySse, { heartbeatInterval: 20000 });
await fastify.register(swagger, {
  openapi: { info: { title: 'S.U.C.K Tournament API', version: pkg.version } }
});
await fastify.register(swaggerUi, { routePrefix: '/docs' });
await fastify.register(databasePlugin);

// Shared on the root instance so the encapsulation of the route plugins cannot
// hide them from the invalidation hook below.
fastify.decorate('ladderRepo', LadderRepo(fastify.db));
fastify.decorate('statsRepo', StatsRepo(fastify.db));
fastify.decorate('ratingsSnapshot', RatingsSnapshotRepo(fastify.db));
fastify.decorate('playerRepo', PlayerRepo(fastify.db));
fastify.decorate('pushRepo', PushRepo(fastify.db));
fastify.decorate('tournamentRepo', TournamentRepo(fastify.db));
fastify.decorate('matchRepo', MatchRepo(fastify.db));
fastify.decorate('statisticsCache', new ResponseCache({ ttlMs: 60_000 }));
await fastify.register(tournamentsRoutes, { prefix: '/api' });
await fastify.register(playersRoutes, { prefix: '/api' });
await fastify.register(playerAccountsRoutes, { prefix: '/api' });
await fastify.register(playerStatsRoutes, { prefix: '/api' });
await fastify.register(matchesRoutes, { prefix: '/api' });
await fastify.register(votesRoutes, { prefix: '/api' });
await fastify.register(ladderRoutes, { prefix: '/api' });
await fastify.register(ratingLabRoutes, { prefix: '/api' });
await fastify.register(replaysRoutes, { prefix: '/api' });
await fastify.register(pushRoutes, { prefix: '/api' });
await fastify.register(broadcastsRoutes, { prefix: '/api' });
startPushScheduler(fastify);

// Runtime Python check on startup
checkPythonEnvironment().then((status) => {
  if (status.ok) {
    console.log('✅ Python environment verified: sc2reader and spawningtool are available.');
  } else {
    console.warn('⚠️ WARNING: Server Python environment check failed. SC2 replay parsing will not be available.');
    console.warn(`Reason: ${status.error}`);
  }
});

fastify.get('/api/ping', async () => ({ pong: true }));

const candidatePaths = [
  process.env.STATIC_DIR,
  join(__dirname, '..', 'web', 'build'),
  join(__dirname, '..', 'suck-tournament-web', 'build')
].filter(Boolean);

const staticRoot = candidatePaths.find(p => existsSync(p));
if (staticRoot) {
  await fastify.register(fastifyStatic, {
    root: staticRoot,
    prefix: '/',
    wildcard: false
  });

  fastify.setNotFoundHandler((req, reply) => {
    if (!req.url.startsWith('/api')) {
      return reply.sendFile('index.html');
    }
    reply.code(404).send({ error: 'Not found' });
  });
} else {
  fastify.setNotFoundHandler((req, reply) => {
    reply.code(404).send({ error: 'Not found' });
  });
}


// The rating lab costs about a second and only changes when a match or a player
// changes. A background pass keeps the persisted snapshot current so no request
// ever pays for it; the write hook below only marks it dirty.
const SNAPSHOT_MIN_INTERVAL_MS = 15_000;
const SNAPSHOT_MAX_AGE_MS = 10 * 60 * 1000;
let snapshotDirty = true;
let snapshotRunning = false;
async function refreshRatingsSnapshot() {
  if (snapshotRunning) return;
  snapshotRunning = true;
  try {
    const fresh = await fastify.ratingsSnapshot.isFresh(SNAPSHOT_MIN_INTERVAL_MS);
    if (fresh && !snapshotDirty) return;
    const lab = computeRatingLab(await fastify.ladderRepo.ratingLabData());
    const entries = (lab.overall || []).map((player) => ({
      id: player.id,
      overall: player.rating,
      main: player.main_race,
      alternates: [],
      races: Object.values(lab.races || {})
        .flat()
        .filter((row) => row.id === player.id)
        .map((row) => ({ race: row.race, rating: row.rating, rd: row.rd, games: row.games })),
    }));
    if (entries.length) {
      await fastify.ratingsSnapshot.write(entries);
      // Persist the main race so the API serves it directly instead of every screen
      // asking the lab. The inference lives in LadderRepo.mainRaces(), not in the
      // lab object itself.
      const inferred = await fastify.ladderRepo.mainRaces();
      const races = new Map();
      for (const [id, info] of inferred || []) {
        if (info?.main) races.set(id, info.main);
      }
      const written = await fastify.playerRepo.persistInferredRaces(races).catch(() => 0);
      if (written) fastify.log.info({ written }, 'main races persisted');
      snapshotDirty = false;
    }
  } catch (error) {
    fastify.log.warn({ err: error }, 'ratings snapshot refresh failed');
  } finally {
    snapshotRunning = false;
  }
}

const snapshotTimer = setInterval(refreshRatingsSnapshot, SNAPSHOT_MIN_INTERVAL_MS);
snapshotTimer.unref?.();
fastify.addHook('onClose', async () => clearInterval(snapshotTimer));
fastify.addHook('onReady', async () => { refreshRatingsSnapshot().catch(() => {}); });

const port = parseInt(process.env.PORT || '3100');

try {
  await fastify.listen({ port, host: '0.0.0.0' });
  console.log(`API running at http://localhost:${port}`);
  console.log(`Swagger docs at http://localhost:${port}/docs`);
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}