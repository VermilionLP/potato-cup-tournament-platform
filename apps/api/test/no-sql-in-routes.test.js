import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * The route layer should describe HTTP, not SQL. Every query left in routes/ is a
 * query that cannot be tested without a database and cannot be cached or timed
 * centrally. The ceiling only goes down: lower it in the commit that moves queries
 * into a repository.
 */
const CEILING = 0;

test("the route layer only shrinks its SQL", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "routes");
  const perFile = [];
  let total = 0;
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".js"))) {
    const source = readFileSync(join(dir, file), "utf8");
    const hits = (source.match(/fastify\.db\.query\(/g) || []).length;
    if (!hits) continue;
    total += hits;
    perFile.push(file + ":" + hits);
  }
  assert.ok(
    total <= CEILING,
    "expected at most " + CEILING + " queries in routes/, found " + total + " (" + perFile.join(", ") + ")",
  );
});
