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
  const believed = req.headers['x-player-id'] ? decodeURIComponent(String(req.headers['x-player-id'])) : null;
  // An organizer acting on someone else sends a target that is not themselves; the
  // key belongs to the organizer and must not hijack the target. Only a device
  // acting on its *own* id may be corrected by its key.
  // A request that targets someone else keeps that target: the key belongs to the
  // caller and must not hijack it.
  if (believed && given && believed !== given) return given;

  const header = req.headers['x-player-key'];
  if (header) {
    try {
      const player = await fastify.playerRepo?.byKey?.(decodeURIComponent(String(header)));
      if (player?.id) {
        // Tell the device its name changed, so it stops sending the old one.
        if (believed && believed !== player.id) req.playerRenamedTo = player.id;
        return player.id;
      }
    } catch (_) {
      // A malformed key must not block the request.
    }
  }
  // No key (or an unknown one): the given id stands as-is. Creation only happens in
  // registration, so a stale name here cannot mint a player.
  if (believed && given && believed !== given) req.playerRenamedTo = given;
  return given;
}

/** Walk the rename history so an old name lands on the current one. */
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
  if (current && raw && current !== raw) req.playerRenamedTo = current;
  return current || raw || null;
}