/** Push subscriptions: the only table the browser writes through the API. */
export function PushRepo(db) {
  async function saveSubscription(endpoint, p256dh, auth) {
    await db.query(`
      INSERT INTO axsuck.push_subscriptions (endpoint, p256dh, auth)
      VALUES ($1, $2, $3)
      ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth
    `, [endpoint, p256dh, auth]);
  }

  async function removeSubscription(endpoint) {
    await db.query('DELETE FROM axsuck.push_subscriptions WHERE endpoint = $1', [endpoint]);
  }

  return { saveSubscription, removeSubscription };
}
