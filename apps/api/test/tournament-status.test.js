import assert from "node:assert/strict";
import { test } from "node:test";

import tournamentsRoutes from "../routes/tournaments.js";

// Minimal in-memory stand-in for axsuck.tournaments: the status route is the only
// thing under test, so the fake applies the UPDATE statements it recognises.
function harness(row) {
  const table = { ...row };

  async function query(sql, params = []) {
    const text = sql.replace(/\s+/g, " ").trim();
    if (text.startsWith("SELECT") && text.includes("FROM axsuck.tournaments t")) {
      if (!params.includes(table.id) && params.length) return { rows: [], rowCount: 0 };
      return { rows: [{ ...table }], rowCount: 1 };
    }
    if (text.startsWith("UPDATE axsuck.tournaments SET status = $1, scheduled_time = $2, updated_at")) {
      table.status = params[0];
      table.scheduled_time = params[1];
    }
    // The branch updateStatus takes when it is told nothing about the time: it
    // leaves scheduled_time alone, which is exactly the bug this test pins down.
    if (text.startsWith("UPDATE axsuck.tournaments SET status = $1, updated_at")) {
      table.status = params[0];
    }
    return { rows: [], rowCount: 1 };
  }

  const handlers = {};
  const register = (method) => (path, handler) => {
    handlers[`${method} ${path}`] = handler;
  };
  const fastify = {
    db: { query, connect: async () => ({ query, release() {} }) },
    tournamentEvents: { emit() {} },
    httpErrors: {
      badRequest: (m) => Object.assign(new Error(m), { statusCode: 400 }),
      notFound: (m) => Object.assign(new Error(m), { statusCode: 404 }),
      forbidden: (m) => Object.assign(new Error(m), { statusCode: 403 }),
    },
    get: register("GET"),
    post: register("POST"),
    patch: register("PATCH"),
    delete: register("DELETE"),
  };
  return { fastify, handlers, table };
}

const ORGANIZER = { "x-qq-group": "460309159" };

async function statusRoute(row) {
  const { fastify, handlers, table } = harness(row);
  await tournamentsRoutes(fastify);
  const handler = handlers["POST /tournaments/:id/status"];
  assert.ok(handler, "status route must be registered");
  return { table, handler };
}

test("reverting to voting erases the previously confirmed match time", async () => {
  const { table, handler } = await statusRoute({
    id: "t1",
    name: "SUCK#55",
    status: "registration",
    scheduled_time: "2026-12-06 (周日) 20:00",
  });

  const res = await handler({
    params: { id: "t1" },
    body: { status: "voting" },
    headers: ORGANIZER,
  });

  assert.equal(res.status, "voting");
  assert.equal(res.scheduled_time, "");
  assert.equal(table.scheduled_time, "");
});

test("ending voting still records the confirmed match time", async () => {
  const { table, handler } = await statusRoute({
    id: "t2",
    name: "SUCK#56",
    status: "voting",
    scheduled_time: "",
  });

  const res = await handler({
    params: { id: "t2" },
    body: { status: "registration", scheduled_time: "2026-12-13 (周日) 20:00" },
    headers: ORGANIZER,
  });

  assert.equal(res.status, "registration");
  assert.equal(table.scheduled_time, "2026-12-13 (周日) 20:00");
});
