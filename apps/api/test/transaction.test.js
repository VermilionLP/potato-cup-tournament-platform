import assert from "node:assert/strict";
import { test } from "node:test";

import { withTransaction } from "../lib/transaction.js";

function fakeDb(log, { failOn = null } = {}) {
  const client = {
    async query(sql) {
      log.push(sql);
      if (failOn && sql.startsWith(failOn)) throw new Error("boom");
      return { rows: [] };
    },
    release() {
      log.push("release");
    },
  };
  return { connect: async () => client };
}

test("commits and releases on success", async () => {
  const log = [];
  const out = await withTransaction(fakeDb(log), async (client) => {
    await client.query("UPDATE t SET a = 1");
    return "done";
  });
  assert.equal(out, "done");
  assert.deepEqual(log, ["BEGIN", "UPDATE t SET a = 1", "COMMIT", "release"]);
});

test("rolls back, releases and rethrows on failure", async () => {
  const log = [];
  await assert.rejects(
    withTransaction(fakeDb(log), async () => {
      throw new Error("nope");
    }),
    /nope/,
  );
  assert.deepEqual(log, ["BEGIN", "ROLLBACK", "release"]);
});

test("releases even when the rollback itself fails", async () => {
  const log = [];
  await assert.rejects(
    withTransaction(fakeDb(log, { failOn: "ROLLBACK" }), async () => {
      throw new Error("nope");
    }),
    /nope/,
  );
  assert.ok(log.includes("release"), "the pool slot is always returned");
});
