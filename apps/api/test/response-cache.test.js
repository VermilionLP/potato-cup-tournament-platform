import assert from "node:assert/strict";
import { test } from "node:test";

import { ResponseCache } from "../lib/response-cache.js";

test("a warm cache answers without recomputing", async () => {
  const cache = new ResponseCache({ ttlMs: 10_000 });
  let calls = 0;
  const compute = async () => {
    calls += 1;
    return calls;
  };
  assert.equal(await cache.get(compute), 1);
  assert.equal(await cache.get(compute), 1);
  assert.equal(calls, 1);
});

test("concurrent callers share one computation", async () => {
  const cache = new ResponseCache({ ttlMs: 10_000 });
  let calls = 0;
  const compute = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return "value";
  };
  const results = await Promise.all([cache.get(compute), cache.get(compute), cache.get(compute)]);
  assert.deepEqual(results, ["value", "value", "value"]);
  assert.equal(calls, 1);
});

test("invalidate forces the next call to recompute", async () => {
  const cache = new ResponseCache({ ttlMs: 10_000 });
  let calls = 0;
  const compute = async () => {
    calls += 1;
    return calls;
  };
  await cache.get(compute);
  cache.invalidate();
  assert.equal(await cache.get(compute), 2);
});

test("warm fills the cache and swallows failures", async () => {
  const cache = new ResponseCache({ ttlMs: 10_000 });
  await cache.warm(async () => {
    throw new Error("no database");
  });
  assert.equal(cache.isFresh(), false, "a failure must not be cached");

  await cache.warm(async () => "ready");
  assert.equal(cache.isFresh(), true);
  assert.equal(cache.peek(), "ready");
});

test("the value expires after the ttl", async () => {
  const cache = new ResponseCache({ ttlMs: 1 });
  let calls = 0;
  const compute = async () => {
    calls += 1;
    return calls;
  };
  await cache.get(compute);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(await cache.get(compute), 2);
});
