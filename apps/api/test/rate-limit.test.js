import assert from "node:assert/strict";
import { test } from "node:test";

import { createRateLimiter } from "../lib/rate-limit.js";

test("allows up to max inside the window, then refuses", () => {
  let clock = 0;
  const limiter = createRateLimiter({ windowMs: 1000, max: 3, now: () => clock });
  assert.equal(limiter.consume("ip").allowed, true);
  assert.equal(limiter.consume("ip").allowed, true);
  assert.equal(limiter.consume("ip").allowed, true);
  const blocked = limiter.consume("ip");
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
});

test("keys are independent and the window resets", () => {
  let clock = 0;
  const limiter = createRateLimiter({ windowMs: 1000, max: 1, now: () => clock });
  assert.equal(limiter.consume("a").allowed, true);
  assert.equal(limiter.consume("b").allowed, true, "another caller is unaffected");
  assert.equal(limiter.consume("a").allowed, false);
  clock = 1001;
  assert.equal(limiter.consume("a").allowed, true, "the window rolled over");
});
