/**
 * A tiny in-memory limiter for the few routes that burn CPU.
 *
 * Not a security control - one process, one Map, no shared state between
 * instances - it exists so a refresh loop or a script cannot queue twenty
 * bracket optimisations and starve every other request, which is what took the
 * site down when several people registered at once.
 */
export function createRateLimiter({ windowMs = 60_000, max = 30, now = Date.now } = {}) {
  const hits = new Map();

  function prune(at) {
    if (hits.size < 1000) return;
    for (const [key, entry] of hits) {
      if (entry.resetAt <= at) hits.delete(key);
    }
  }

  /** Returns { allowed, remaining, retryAfterSeconds }. */
  function consume(key, cost = 1) {
    const at = now();
    prune(at);
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= at) {
      hits.set(key, { count: cost, resetAt: at + windowMs });
      return { allowed: true, remaining: Math.max(0, max - cost), retryAfterSeconds: 0 };
    }
    if (entry.count + cost > max) {
      return {
        allowed: false,
        remaining: Math.max(0, max - entry.count),
        retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - at) / 1000)),
      };
    }
    entry.count += cost;
    return { allowed: true, remaining: Math.max(0, max - entry.count), retryAfterSeconds: 0 };
  }

  function reset() {
    hits.clear();
  }

  return { consume, reset };
}
