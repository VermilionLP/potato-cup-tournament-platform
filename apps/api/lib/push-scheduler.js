import { sendNotification, setVapidDetails } from 'web-push';
import { DEFAULT_PREFS, pushPayload, reminderDue } from './push.js';

/**
 * Sends the two timed reminders (one hour and five minutes before the start) and
 * cleans up subscriptions the push service has dropped. State-driven notifications
 * (voting opened, time confirmed) are sent by the routes that cause them.
 */
export function startPushScheduler(fastify) {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:937745389@qq.com';
  if (!publicKey || !privateKey) {
    fastify.log.warn('VAPID keys are not configured; web push is disabled.');
    return;
  }
  setVapidDetails(subject, publicKey, privateKey);

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const tournaments = (await fastify.db.query(`
        SELECT id, name, scheduled_time
        FROM axsuck.tournaments
        WHERE status <> 'completed' AND scheduled_time <> ''
      `)).rows;
      if (!tournaments.length) return;

      for (const kind of ['start_1h', 'start_5m']) {
        const due = tournaments.filter((tournament) => reminderDue(kind, tournament.scheduled_time));
        for (const tournament of due) {
          const claimed = await fastify.db.query(`
            INSERT INTO axsuck.push_reminders (tournament_id, kind)
            VALUES ($1, $2)
            ON CONFLICT DO NOTHING
            RETURNING tournament_id
          `, [tournament.id, kind]);
          if (claimed.rowCount === 0) continue;
          await sendToRegistered(fastify, kind, tournament);
        }
      }
    } catch (error) {
      fastify.log.error({ err: error }, 'push scheduler tick failed');
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, 60_000);
  timer.unref?.();
  tick();
  fastify.addHook('onClose', async () => clearInterval(timer));
}

/** The timed reminders only concern the people registered for that tournament. */
export async function sendToRegistered(fastify, kind, tournament) {
  const subscriptions = await fastify.pushRepo.registeredIn(tournament.id);
  return deliver(fastify, kind, tournament, subscriptions);
}
/** State notifications concern everyone: they are about the tournament, not a seat. */
export async function sendToAll(fastify, kind, tournament) {
  const subscriptions = await fastify.pushRepo.all();
  return deliver(fastify, kind, tournament, subscriptions);
}

async function deliver(fastify, kind, tournament, subscriptions) {
  const payload = JSON.stringify(pushPayload(kind, tournament));
  let sent = 0;
  for (const subscription of subscriptions) {
    const prefs = { ...DEFAULT_PREFS, ...(subscription.prefs || {}) };
    if (prefs[kind] === false) continue;
    try {
      await sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, payload);
      sent += 1;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await fastify.db.query('DELETE FROM axsuck.push_subscriptions WHERE endpoint = $1', [subscription.endpoint]);
      } else {
        fastify.log.error({ err: error, endpoint: subscription.endpoint }, 'push send failed');
      }
    }
  }
  return sent;
}
/**
 * Send one notification to one subscription, used by the 'send me a test' button.
 * Returns { sent, reason }: the caller turns that into an honest answer instead of
 * claiming success when the push service refused.
 */
export async function sendTest(fastify, endpoint) {
  const subscription = await fastify.pushRepo.find(endpoint);
  if (!subscription) return { sent: false, reason: 'not_subscribed' };
  const payload = JSON.stringify({
    title: '测试通知',
    body: '推送已就绪',
    url: '/',
    tag: 'suck-test',
  });
  try {
    await sendNotification({
      endpoint: subscription.endpoint,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth },
    }, payload);
    return { sent: true };
  } catch (error) {
    if (error.statusCode === 404 || error.statusCode === 410) {
      await fastify.db.query('DELETE FROM axsuck.push_subscriptions WHERE endpoint = $1', [endpoint]);
      return { sent: false, reason: 'gone' };
    }
    fastify.log.warn({ err: error }, 'test push failed');
    return { sent: false, reason: error.message || 'send_failed' };
  }
}
