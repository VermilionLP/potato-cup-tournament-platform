/** Push subscriptions: the only table the browser writes through the API. */
export function PushRepo(db) {
  /** The subscription for this endpoint, or null. */
  async function find(endpoint) {
    const res = await db.query(
      'SELECT endpoint, p256dh, auth, player_id, prefs FROM axsuck.push_subscriptions WHERE endpoint = $1',
      [endpoint],
    );
    return res.rows[0] || null;
  }

  async function saveSubscription({ endpoint, p256dh, auth, playerId = null, prefs = null }) {
    await db.query(`
      INSERT INTO axsuck.push_subscriptions (endpoint, p256dh, auth, player_id, prefs)
      VALUES ($1, $2, $3, $4, COALESCE($5::jsonb, '{}'::jsonb))
      ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        player_id = COALESCE(EXCLUDED.player_id, axsuck.push_subscriptions.player_id),
        prefs = COALESCE($5::jsonb, axsuck.push_subscriptions.prefs)
    `, [endpoint, p256dh, auth, playerId, prefs ? JSON.stringify(prefs) : null]);
  }

  async function savePrefs(endpoint, prefs) {
    await db.query('UPDATE axsuck.push_subscriptions SET prefs = $1 WHERE endpoint = $2', [
      JSON.stringify(prefs),
      endpoint,
    ]);
  }

  async function removeSubscription(endpoint) {
    await db.query('DELETE FROM axsuck.push_subscriptions WHERE endpoint = $1', [endpoint]);
  }

  /** Everyone, for the notifications that are about the tournament itself. */
  async function all() {
    return (await db.query('SELECT endpoint, p256dh, auth, prefs FROM axsuck.push_subscriptions')).rows;
  }

  /** Only the people registered for this tournament. */
  async function registeredIn(tournamentId) {
    return (await db.query(
      `SELECT s.endpoint, s.p256dh, s.auth, s.prefs
         FROM axsuck.push_subscriptions s
         JOIN axsuck.tournament_players tp ON tp.player_id = s.player_id
        WHERE tp.tournament_id = $1`,
      [tournamentId],
    )).rows;
  }

  /** A changed start time should be able to remind again. */
  async function resetReminders(tournamentId) {
    await db.query('DELETE FROM axsuck.push_reminders WHERE tournament_id = $1', [tournamentId]);
  }

  return { find, saveSubscription, savePrefs, removeSubscription, all, registeredIn, resetReminders };
}
