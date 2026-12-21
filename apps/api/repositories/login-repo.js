// QQ / Discord sign-in (routes/login.js, lib/bot-login.js): login codes
// (axsuck.login_codes) and sign-in keys (axsuck.player_sessions).

export function LoginRepo(db) {
  return {
    /** Stores a new code; null when the code is taken. Expired codes go first. */
    async addCode(code, secretHash, minutes) {
      await db.query('DELETE FROM axsuck.login_codes WHERE expires_at < NOW()');
      const { rows } = await db.query(`
        INSERT INTO axsuck.login_codes (code, secret_hash, expires_at)
        VALUES ($1, $2, NOW() + ($3::int * INTERVAL '1 minute'))
        ON CONFLICT (code) DO NOTHING
        RETURNING code, expires_at
      `, [code, secretHash, minutes]);
      return rows[0] || null;
    },

    /** A live code, or null. */
    async code(code) {
      const { rows } = await db.query('SELECT * FROM axsuck.login_codes WHERE code = $1 AND expires_at > NOW()', [code]);
      return rows[0] || null;
    },

    /** The bot's answer: who sent the code. False when the code is unknown, expired or already answered. */
    async confirm(code, openid, profile, finishMinutes) {
      const { rowCount } = await db.query(`
        UPDATE axsuck.login_codes
        SET openid = $2, profile = $3::jsonb, confirmed_at = NOW(),
            expires_at = NOW() + ($4::int * INTERVAL '1 minute')
        WHERE code = $1 AND expires_at > NOW() AND confirmed_at IS NULL
      `, [code, openid, JSON.stringify(profile || {}), finishMinutes]);
      return rowCount > 0;
    },

    async dropCode(code) {
      await db.query('DELETE FROM axsuck.login_codes WHERE code = $1', [code]);
    },

    /** Marks the player seen; `battleTags` (JSON text) replaces the contact when given. */
    async seen(playerId, battleTags = null) {
      await db.query('UPDATE axsuck.players SET last_seen_at = NOW(), battle_tags = COALESCE($2, battle_tags) WHERE id = $1', [playerId, battleTags]);
    },

    /** A sign-in key for the player (its hash; `via` qq or discord). */
    async addSession(playerId, keyHash, via) {
      await db.query('INSERT INTO axsuck.player_sessions (key_hash, player_id, via) VALUES ($1, $2, $3)', [keyHash, playerId, via]);
    },

    /** Signs one browser out (its key), for that player only. */
    async dropSession(playerId, keyHash) {
      return (await db.query('DELETE FROM axsuck.player_sessions WHERE player_id = $1 AND key_hash = $2', [playerId, keyHash])).rowCount;
    },
  };
}
