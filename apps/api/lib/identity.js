/**
 * key -> current id, valid until something renames/merges/deletes a player.
 *
 * A read request has no reason to consult the database for identity, but it still
 * has to tell a device its name changed. Bumping a version on every identity write
 * keeps the lookup honest without paying for a query per request.
 */
const keyCache = new Map();
let identityVersion = 0;

export function bumpIdentityVersion() {
  identityVersion += 1;
}

export async function currentIdForKey(fastify, playerKey) {
  const cached = keyCache.get(playerKey);
  if (cached && cached.version === identityVersion) return cached.id;
  let id = null;
  try {
    const player = await fastify.playerRepo?.byKey?.(playerKey);
    id = player?.id || null;
  } catch (_) {
    id = null;
  }
  keyCache.set(playerKey, { id, version: identityVersion });
  return id;
}
/**
 * Resolve which player a write should act on.
 *
 * Two things can be stale on a device: the display name (an organizer renamed the
 * player) and the player_key (sessions that predate it, or whose key never got
 * stored). A write that trusted either would create a second player under the old
 * name - exactly what happened when Buqun was renamed while another browser still
 * held the old name.
 *
 * Order of authority: the key if it resolves; then the rename history of the given
 * name; then the given name itself.
 */
export async function resolvePlayerId(fastify, req, rawId) {
  const given = String(rawId || '').trim();
  const header = req.headers['x-player-key'];
  if (header) {
    try {
      const player = await fastify.playerRepo?.byKey?.(decodeURIComponent(String(header)));
      if (player?.id) {
        // Tell the device its name changed, so it stops sending the old one.
        const believed = req.headers['x-player-id'] ? decodeURIComponent(String(req.headers['x-player-id'])) : given;
        if (believed && believed !== player.id) req.playerRenamedTo = player.id;
        return player.id;
      }
    } catch (_) {
      // A malformed key must not block the request.
    }
  }
  const followed = await followRenames(fastify, given);
  const believed = req.headers['x-player-id'] ? decodeURIComponent(String(req.headers['x-player-id'])) : null;
  if (believed && followed && believed !== followed) req.playerRenamedTo = followed;
  return followed;
}

/** Walk the rename history so an old name lands on the current one. */
export async function followRenames(fastify, id) {
  let current = String(id || '').trim();
  for (let hop = 0; hop < 10 && current; hop += 1) {
    const res = await fastify.db.query('SELECT new_id FROM axsuck.player_renames WHERE old_id = $1', [current]);
    const next = res.rows[0]?.new_id;
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

/** Record a rename and keep existing chains flat (A→B, then B→C makes A→C). */
export async function rememberRename(client, oldId, newId) {
  await client.query('UPDATE axsuck.player_renames SET new_id = $2 WHERE new_id = $1', [oldId, newId]);
  await client.query(
    `INSERT INTO axsuck.player_renames (old_id, new_id) VALUES ($1, $2)
     ON CONFLICT (old_id) DO UPDATE SET new_id = EXCLUDED.new_id, renamed_at = NOW()`,
    [oldId, newId],
  );
}
/**
 * Who is asking, according to the credentials they sent.
 *
 * Used for attribution (last_ip, caster binding, draw author), where the raw
 * x-player-id header would record a name that no longer exists. Marks the request
 * when the header disagreed, so the response can carry the current name back and
 * the device corrects itself without polling.
 */
export async function resolveRequester(fastify, req) {
  const raw = req.headers['x-player-id'] ? decodeURIComponent(String(req.headers['x-player-id'])) : null;
  const header = req.headers['x-player-key'];
  let current = null;
  if (header) {
    try {
      const player = await fastify.playerRepo?.byKey?.(decodeURIComponent(String(header)));
      current = player?.id || null;
    } catch (_) {
      current = null;
    }
  }
  if (!current && raw) current = await followRenames(fastify, raw);
  if (current && raw && current !== raw) req.playerRenamedTo = current;
  return current || raw || null;
}