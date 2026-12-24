import test from "node:test";
import assert from "node:assert/strict";
import {
  beijingNow,
  buildVoteOptions,
  rankedOptions,
  slotLabel,
  suggestedSlots,
  voteWeeks,
} from "../src/lib/time-votes.js";

const NOW = "2026-12-25T20:30"; // a Friday
const vote = (player_id, proposed_time) => ({ player_id, proposed_time });

test("beijingNow is Beijing wall-clock time whatever the viewer's zone", () => {
  assert.equal(beijingNow(new Date("2026-12-24T17:15:00Z")), "2026-12-25T01:15");
});

test("slotLabel names the weekday", () => {
  assert.equal(slotLabel("2026-12-26T20:30"), "12/26 周六 20:30");
});

test("suggestions skip slots that already started and follow days off", () => {
  const slots = suggestedSlots(NOW);
  assert.ok(!slots.some((slot) => slot.startsWith("2026-12-25")));
  assert.deepEqual(slots.slice(0, 3), ["2026-12-26T15:00", "2026-12-26T20:00", "2026-12-26T20:30"]);
  assert.deepEqual(slots.filter((slot) => slot.startsWith("2026-12-28")), ["2026-12-28T20:30"]);
});

test("votes stored with and without seconds are the same slot", () => {
  const options = buildVoteOptions(
    [vote("a", "2026-12-26T20:30"), vote("b", "2026-12-26T20:30:00")],
    NOW,
  );
  const slot = options.filter((option) => option.proposed_time === "2026-12-26T20:30");
  assert.equal(slot.length, 1);
  assert.equal(slot[0].count, 2);
});

test("ranking ignores past and empty slots; the earlier slot wins a tie", () => {
  const options = buildVoteOptions(
    [
      vote("a", "2026-12-20T20:00"),
      vote("b", "2026-12-20T20:00"),
      vote("a", "2026-12-31T20:30"),
      vote("a", "2026-12-26T20:00"),
      vote("a", "2026-12-27T20:30"),
      vote("b", "2026-12-27T20:30"),
    ],
    NOW,
  );
  assert.deepEqual(
    rankedOptions(options).map((option) => option.proposed_time),
    ["2026-12-27T20:30", "2026-12-26T20:00", "2026-12-31T20:30"],
  );
});

test("the calendar starts on this week's Monday and pages without gaps", () => {
  const options = buildVoteOptions([], NOW);
  const first = voteWeeks(options, NOW).flat();
  assert.equal(first[0].iso, "2026-12-21");
  assert.ok(first[0].past);
  assert.ok(first[4].today);
  assert.equal(first.length, 35);
  assert.equal(voteWeeks(options, NOW, 1).flat()[0].iso, "2027-01-25");
  // Every suggestion is on the first page.
  assert.equal(first.reduce((n, day) => n + day.options.length, 0), options.length);
});
