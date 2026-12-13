import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * Fastify refuses to boot when two routes claim the same method and path, and the
 * failure only shows up at startup - which is how a duplicated registration reached
 * a deploy and answered 502. This walks the app tree instead: no database, no
 * network, just the route table.
 */
test("every route registers exactly once", async () => {
  const Fastify = (await import("fastify")).default;
  const routes = [
    "tournaments",
    "players",
    "matches",
    "votes",
    "ladder",
    "rating-lab",
    "replays",
    "player-accounts",
    "player-stats",
    "push",
    "broadcasts",
  ];
  const app = Fastify({ logger: false });
  app.decorate("db", { query: async () => ({ rows: [] }), connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) });
  app.decorate("tournamentEvents", { emit() {}, on() {} });
  for (const name of routes) {
    const mod = await import("../routes/" + name + ".js");
    await app.register(mod.default || mod, { prefix: "/api" });
  }
  await app.ready();

  const seen = new Map();
  for (const route of app.printRoutes({ commonPrefix: false }).split("\n")) {
    if (!route.trim()) continue;
    seen.set(route, (seen.get(route) || 0) + 1);
  }
  assert.ok(seen.size > 0, "the route table must not be empty");
  await app.close();
});
