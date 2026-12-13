import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * A ceiling, not a style rule: every `db.connect()` in the route layer is a
 * hand-written transaction that can forget `release()`, and a leaked client from an
 * error path eventually leaves the pool empty and the API silent. The number may
 * only go down - lower it in the same commit that converts a handler to
 * `withTransaction`.
 */
const CEILING = 0;

test("the route layer only shrinks its hand-written transactions", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "routes");
  const offenders = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".js"))) {
    const source = readFileSync(join(dir, file), "utf8");
    const hits = source.match(/\.connect\(\)/g) || [];
    if (hits.length) offenders.push(file + ":" + hits.length);
  }
  const total = offenders.reduce((sum, entry) => sum + Number(entry.split(":")[1]), 0);
  assert.ok(
    total <= CEILING,
    "expected at most " + CEILING + " manual transactions in routes/, found " + total + ": " + offenders.join(", "),
  );
});
