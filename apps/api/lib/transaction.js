/**
 * Run `fn(client)` inside a transaction, releasing the connection whatever happens.
 *
 * The route layer had ten copies of `connect / BEGIN / try / COMMIT / catch /
 * ROLLBACK / release`, and a missing `release()` in an error path quietly eats a
 * pool slot until the pool is empty and the API answers nothing - which is exactly
 * how a burst of registrations can take the site down.
 */
export async function withTransaction(db, fn) {
  const client = await db.connect();
  let settled = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    settled = true;
    return result;
  } catch (error) {
    if (!settled) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // A failed rollback must not hide the original error.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
