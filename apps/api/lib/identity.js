/**
 * Resolve which player a write should act on.
 *
 * A device stores its player_key and a display name. Once an organizer renames
 * that player, the stored name is stale: a write that trusted it would create a
 * second player under the old name (that is exactly what happened when Buqun was
 * renamed while another browser still held the old name). The key is the identity,
 * so when the header resolves to a player, that player wins.
 */
export async function resolvePlayerId(fastify, req, rawId) {
  const header = req.headers['x-player-key'];
  if (!header) return String(rawId || '').trim();
  try {
    const repo = fastify.playerRepo;
    if (!repo?.byKey) return String(rawId || '').trim();
    const player = await repo.byKey(decodeURIComponent(String(header)));
    if (player?.id) return player.id;
  } catch (_) {
    // A malformed key must not block the request; fall through to the given id.
  }
  return String(rawId || '').trim();
}
