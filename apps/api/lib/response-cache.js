/**
 * One lazily computed value, refreshed on demand and kept warm in the
 * background. Requests get whatever is cached; the first call after a
 * cold start (or after invalidate) does the work.
 *
 * `get(compute)` de-duplicates concurrent callers onto one computation, so a
 * burst of requests never runs the work twice.
 */
export function ResponseCache({ ttlMs = 30_000 } = {}) {
  let value = null;
  let expiresAt = 0;
  let inflight = null;

  const isFresh = () => value != null && Date.now() < expiresAt;

  async function compute(fn) {
    const next = await fn();
    value = next;
    expiresAt = Date.now() + ttlMs;
    return next;
  }

  async function get(fn) {
    if (isFresh()) return value;
    if (!inflight) {
      inflight = Promise.resolve()
        .then(() => fn())
        .then((next) => {
          value = next;
          expiresAt = Date.now() + ttlMs;
          return next;
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }

  /** Fill the cache without making anyone wait; failures are not cached. */
  function warm(fn) {
    if (isFresh()) return Promise.resolve(value);
    return get(fn).catch(() => null);
  }

  function invalidate() {
    value = null;
    expiresAt = 0;
  }

  return { get, warm, invalidate, isFresh: () => isFresh(), peek: () => value };
}
