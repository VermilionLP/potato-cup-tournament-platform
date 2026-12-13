import assert from "node:assert/strict";
import { test } from "node:test";

import { reminderDue, pushPayload, DEFAULT_PREFS, PUSH_KINDS } from "../lib/push.js";

const START = "2026-10-25 (周日) 20:30";
// 20:30 Asia/Shanghai is 12:30 UTC on the same day.
const startMs = Date.UTC(2026, 9, 25, 12, 30, 0);

test("each reminder opens its own window before the start", () => {
  assert.equal(reminderDue("start_1h", START, startMs - 30 * 60 * 1000), true);
  assert.equal(reminderDue("start_1h", START, startMs - 90 * 60 * 1000), false);
  assert.equal(reminderDue("start_5m", START, startMs - 2 * 60 * 1000), true);
  assert.equal(reminderDue("start_5m", START, startMs - 20 * 60 * 1000), false);
  // Both windows close at the start itself.
  assert.equal(reminderDue("start_5m", START, startMs + 1000), false);
});

test("state reminders are not time based", () => {
  assert.equal(reminderDue("voting_open", START, startMs), false);
  assert.equal(reminderDue("time_confirmed", START, startMs), false);
});

test("payload names the tournament, the date and the time, and links to it", () => {
  const payload = pushPayload("start_5m", { id: "suck55", name: "SUCK 55", scheduled_time: START });
  assert.match(payload.body, /SUCK 55/);
  // A reminder that only says the clock does not say which day.
  assert.match(payload.body, /2026-10-25/);
  assert.match(payload.body, /周日/);
  assert.match(payload.body, /20:30/);
  assert.equal(payload.url, "/tournament/suck55");
  assert.equal(payload.tag, "suck-suck55-start_5m");
});

test("prefs default to everything on, and every kind has a label", () => {
  for (const kind of Object.keys(PUSH_KINDS)) {
    assert.equal(DEFAULT_PREFS[kind], true, kind + " should default on");
    assert.ok(PUSH_KINDS[kind].label, kind + " needs a label");
  }
});
