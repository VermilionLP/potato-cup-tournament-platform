import { DEFAULT_PREFS, PUSH_KINDS } from '../lib/push.js';
import { sendTest } from '../lib/push-scheduler.js';
import { resolveRequester } from '../lib/identity.js';

/** Only the four known kinds may be stored, and only as booleans. */
function mergePrefs(base, incoming) {
  const merged = { ...DEFAULT_PREFS, ...(base || {}) };
  for (const kind of Object.keys(DEFAULT_PREFS)) {
    if (typeof incoming?.[kind] === 'boolean') merged[kind] = incoming[kind];
  }
  return merged;
}

export default async function pushRoutes(fastify) {
  const repo = fastify.pushRepo;

  fastify.get('/push/public-key', async () => {
    const publicKey = process.env.VAPID_PUBLIC_KEY || '';
    if (!publicKey) {
      throw fastify.httpErrors.serviceUnavailable('Push notifications are not configured');
    }
    return { publicKey, kinds: PUSH_KINDS };
  });

  // The settings UI needs the current state of this device before it can render the
  // checkboxes in the right position.
  fastify.get('/push/prefs', async (req) => {
    const endpoint = String(req.query.endpoint || '').trim();
    if (!endpoint) throw fastify.httpErrors.badRequest('endpoint is required');
    const row = await repo.find(endpoint);
    return { subscribed: Boolean(row), prefs: mergePrefs(row?.prefs) };
  });

  fastify.post('/push/subscribe', async (req) => {
    const { endpoint, keys, prefs } = req.body || {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      throw fastify.httpErrors.badRequest('endpoint and keys are required');
    }
    if (!/^https?:\/\//i.test(endpoint)) throw fastify.httpErrors.badRequest('Invalid endpoint');
    const playerId = await resolveRequester(fastify, req).catch(() => null);
    const merged = mergePrefs(null, prefs);
    await repo.saveSubscription({
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      playerId,
      prefs: merged,
    });
    return { success: true, prefs: merged };
  });

  /** Only this device's preferences change; the subscription itself stays. */
  fastify.patch('/push/prefs', async (req) => {
    const { endpoint, prefs } = req.body || {};
    if (!endpoint) throw fastify.httpErrors.badRequest('endpoint is required');
    const row = await repo.find(endpoint);
    if (!row) throw fastify.httpErrors.notFound('Subscription not found');
    const merged = mergePrefs(row.prefs, prefs);
    await repo.savePrefs(endpoint, merged);
    return { success: true, prefs: merged };
  });

  /** A test push is the only way to know the whole chain works for this device. */
  fastify.post('/push/test', async (req) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (!endpoint) throw fastify.httpErrors.badRequest('endpoint is required');
    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
      throw fastify.httpErrors.serviceUnavailable('Push notifications are not configured');
    }
    const result = await sendTest(fastify, endpoint);
    if (result.reason === 'not_subscribed') throw fastify.httpErrors.notFound('Subscription not found');
    return result;
  });

  fastify.delete('/push/unsubscribe', async (req) => {
    const { endpoint } = req.body || {};
    if (!endpoint) throw fastify.httpErrors.badRequest('endpoint is required');
    await repo.removeSubscription(endpoint);
    return { success: true };
  });
}
