import assert from "node:assert/strict";
import { test } from "node:test";
import { eventPhases, groupStageDone } from "../src/lib/event/event-phases.js";

const ids = (t) => eventPhases(t).map((s) => s.id);
const now = (t) => eventPhases(t).find((s) => s.state === "current");
const stateOf = (t, id) => eventPhases(t).find((s) => s.id === id)?.state;

/** @returns {any} */
const m = (round, position, extra = {}) => ({ bracket: "main", round, position, player1_id: "a", player2_id: "b", status: "pending", ...extra });

test("single-stage steps; check-in only when the event uses it", () => {
  assert.deepEqual(ids({ status: "voting", format: "single_elim" }), ["voting", "registration", "play", "review", "completed"]);
  assert.deepEqual(ids({ status: "voting", format: "single_elim", checkin_enabled: true }), ["voting", "registration", "checkin", "play", "review", "completed"]);
  const optional = eventPhases({ status: "voting", format: "single_elim", checkin_enabled: true }).filter((s) => s.optional).map((s) => s.id);
  assert.deepEqual(optional, ["voting", "checkin"]);
});

test("two-stage events show the group stage and the playoff apart", () => {
  const t = { status: "registration", format: "swiss", playoff_format: "double_elim", advance_per_group: 2 };
  assert.deepEqual(ids(t), ["voting", "registration", "group", "playoff", "review", "completed"]);
  const group = eventPhases(t).find((s) => s.id === "group");
  assert.match(group.hint, /瑞士轮/);
  assert.match(group.hint, /每组前 2 名/);
});

test("a time vote nobody voted in is skipped; one with votes is done", () => {
  assert.equal(stateOf({ status: "registration", format: "single_elim", votes: [] }, "voting"), "skipped");
  assert.equal(stateOf({ status: "registration", format: "single_elim", votes: [{ player_id: "a" }] }, "voting"), "done");
  assert.equal(stateOf({ status: "voting", format: "single_elim" }, "voting"), "current");
});

test("registration, then check-in once it opens", () => {
  assert.equal(now({ status: "registration", format: "single_elim", checkin_enabled: true, checkin: { open: false } }).id, "registration");
  assert.equal(now({ status: "registration", format: "single_elim", checkin_enabled: true, checkin: { open: true } }).id, "checkin");
});

test("a running elimination event waits for review once the final and every playable match are decided", () => {
  const final = m(1, 1);
  const semis = [m(2, 1, { status: "completed", winner_id: "a" }), m(2, 2, { status: "completed", winner_id: "b" })];
  const t = { status: "in_progress", format: "single_elim", matches: [final, ...semis] };
  assert.equal(now(t).id, "play");
  final.status = "completed";
  final.winner_id = "a";
  const step = now(t);
  assert.equal(step.id, "review");
  assert.match(step.note, /等待管理员/);
  assert.equal(stateOf(t, "play"), "done");
});

test("Swiss waits for review after the last round", () => {
  const sw = (round, status) => ({ bracket: "sw", round, position: 1, player1_id: "a", player2_id: "b", status });
  const t = { status: "in_progress", format: "swiss", swiss_rounds_effective: 2, matches: [sw(1, "completed"), sw(2, "pending")] };
  assert.equal(now(t).id, "play");
  t.matches[1].status = "completed";
  assert.equal(now(t).id, "review");
  // All decided but rounds still to come.
  assert.equal(now({ ...t, swiss_rounds_effective: 3 }).id, "play");
});

test("two-stage: group stage, a note when every group is done, then the playoff", () => {
  const t = { status: "in_progress", format: "swiss", playoff_format: "single_elim", current_stage: "group", group_stage: { groups: [{ complete: true }, { complete: false }] }, matches: [] };
  assert.equal(now(t).id, "group");
  assert.equal(now(t).note, undefined);
  t.group_stage.groups[1].complete = true;
  assert.ok(groupStageDone(t));
  assert.match(now(t).note, /开始淘汰赛/);
  assert.equal(now({ ...t, current_stage: "playoff", matches: [m(1, 1)] }).id, "playoff");
});

test("a finished event is on its last step, with everything before done", () => {
  const steps = eventPhases({ status: "completed", format: "single_elim", votes: [{}], points_table: [{ place: 1, points: 10 }] });
  assert.deepEqual(steps.map((s) => s.state), ["done", "done", "done", "done", "current"]);
  assert.match(steps.at(-1).hint, /积分榜/);
  assert.deepEqual(eventPhases(null), []);
});
