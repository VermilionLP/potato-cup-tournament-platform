import assert from "node:assert/strict";
import { test } from "node:test";

// Each case imports the module under a unique query string: the allowlists are
// read from process.env once at import time (same trick as stream-secret.test.js).

function withEnv(orgGroups, fn) {
  return async () => {
    const previous = process.env.ORGANIZER_QQ_GROUPS;
    if (orgGroups === undefined) delete process.env.ORGANIZER_QQ_GROUPS;
    else process.env.ORGANIZER_QQ_GROUPS = orgGroups;
    try {
      await fn();
    } finally {
      if (previous === undefined) delete process.env.ORGANIZER_QQ_GROUPS;
      else process.env.ORGANIZER_QQ_GROUPS = previous;
    }
  };
}

test("default organizer allowlist contains only 460309159", withEnv(undefined, async () => {
  const mod = await import("../lib/qq-groups.js?case=default-list");
  assert.deepEqual(mod.ORGANIZER_QQ_GROUPS, ["460309159"]);
}));

test("isOrganizer accepts 460309159", withEnv(undefined, async () => {
  const { isOrganizer } = await import("../lib/qq-groups.js?case=default-accept");
  assert.equal(isOrganizer("460309159"), true);
  assert.equal(isOrganizer(460309159), true);
  assert.equal(isOrganizer("  460309159  "), true);
}));

test("isOrganizer rejects empty, null and the replay-upload group", withEnv(undefined, async () => {
  const { isOrganizer } = await import("../lib/qq-groups.js?case=default-reject");
  for (const value of [undefined, null, "", "   ", "1002072430", 1002072430, "46030915"]) {
    assert.equal(isOrganizer(value), false, `expected false for ${JSON.stringify(value)}`);
  }
}));

test("ORGANIZER_QQ_GROUPS overrides the default at import time", withEnv("1002072430, 460309159", async () => {
  const { ORGANIZER_QQ_GROUPS, ALLOWED_QQ_GROUPS, isOrganizer, isAllowedQQGroup } = await import(
    "../lib/qq-groups.js?case=env-override",
  );
  assert.deepEqual(ORGANIZER_QQ_GROUPS, ["1002072430", "460309159"]);
  assert.equal(isOrganizer("1002072430"), true);
  assert.equal(isOrganizer("460309159"), true);
  // The replay/stream allowlist must stay untouched by the organizer override.
  assert.deepEqual(ALLOWED_QQ_GROUPS, ["460309159", "1002072430"]);
  assert.equal(isAllowedQQGroup("1002072430"), true);
}));

test("ORGANIZER_QQ_GROUPS alone does not grant replay-upload access", withEnv("111222333", async () => {
  const { isOrganizer, isAllowedQQGroup } = await import("../lib/qq-groups.js?case=isolation");
  assert.equal(isOrganizer("111222333"), true);
  assert.equal(isAllowedQQGroup("111222333"), false);
  assert.equal(isOrganizer("460309159"), false);
  assert.equal(isAllowedQQGroup("460309159"), true);
}));

test("requireOrganizer answers 403 with the organizer message", async () => {

  const forbidden = (message) => {
    const err = new Error(message);
    err.statusCode = 403;
    return err;
  };
  const fastify = { httpErrors: { forbidden: (message) => forbidden(message) } };
  const { requireOrganizer } = await import("../lib/organizer.js");

  assert.doesNotThrow(() =>
    requireOrganizer(fastify, { headers: { "x-qq-group": "460309159" } }),
  );
  // api.js url-encodes the header, so the guard must decode it first.
  assert.doesNotThrow(() =>
    requireOrganizer(fastify, { headers: { "x-qq-group": "460309159%20" } }),
  );
  for (const headers of [
    {},
    { "x-qq-group": "" },
    { "x-qq-group": "1002072430" },
  ]) {
    assert.throws(
      () => requireOrganizer(fastify, { headers }),
      (err) => err.statusCode === 403 && err.message === "仅 SUCK 组委群可执行该操作",
    );
  }
});
