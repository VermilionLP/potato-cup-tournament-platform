import assert from "node:assert/strict";
import { test } from "node:test";
import {
  VOTE_TIME_SLOTS, beijingClock, formatVoteTime, nextVoteOccurrence, rankedOptions,
  suggestedVoteTimes, upcomingSuggestions, voteIso, voteOptionsFrom, voteTimeLabel, voteWeeks,
} from "../src/lib/event/votes.js";

test("time slots run 13:00 to 23:30 every half hour", () => {
  assert.equal(VOTE_TIME_SLOTS.length, 22);
  assert.equal(VOTE_TIME_SLOTS[0], "13:00");
  assert.equal(VOTE_TIME_SLOTS[1], "13:30");
  assert.equal(VOTE_TIME_SLOTS.at(-1), "23:30");
});

test("next occurrence skips to next week once the time has passed", () => {
  const thu = new Date(2026, 9, 29, 21, 0); // Thursday 21:00
  assert.equal(voteIso(nextVoteOccurrence(4, 20, 30, thu)), "2026-11-05T20:30:00");
  assert.equal(voteIso(nextVoteOccurrence(4, 22, 0, thu)), "2026-10-29T22:00:00");
});

test("suggestions are unique, at most six, and move with the week offset", () => {
  const now = new Date(2026, 9, 26, 12, 0); // Monday
  const s = suggestedVoteTimes({ top_slots: [{ weekday: 4, time: "20:30" }] }, 0, now);
  assert.ok(s.length <= 6 && s.length >= 5);
  assert.equal(new Set(s.map((x) => x.proposed_time)).size, s.length);
  assert.equal(s[0].proposed_time, "2026-10-29T20:30:00");
  assert.equal(suggestedVoteTimes(null, 1, now)[0].proposed_time, "2026-11-05T20:30:00");
});

test("the Beijing clock does not depend on the viewer's time zone", () => {
  assert.equal(voteIso(beijingClock(new Date("2026-12-24T17:15:00Z"))), "2026-12-25T01:15:00");
});

const FRIDAY = new Date(2026, 11, 25, 20, 30); // 2026-12-25 20:30
const vote = (player_id, proposed_time) => ({ player_id, proposed_time });

test("four weeks of suggestions, none of them past", () => {
  const times = upcomingSuggestions(null, FRIDAY).map((s) => s.proposed_time);
  assert.equal(new Set(times).size, times.length);
  assert.ok(times.every((t) => t > voteIso(FRIDAY)));
  assert.ok(times.includes("2026-12-26T20:30:00") && times.includes("2027-01-16T20:30:00"));
});

test("vote options merge votes with suggestions and mark the past ones", () => {
  const options = voteOptionsFrom(
    [vote("a", "2026-12-20T20:30:00"), vote("a", "2026-12-26T20:30:00"), vote("b", "2026-12-26T20:30:00")],
    [{ proposed_time: "2026-12-26T20:30:00" }, { proposed_time: "2026-12-25T20:30:00" }],
    FRIDAY,
  );
  assert.deepEqual(options.map((o) => [o.proposed_time.slice(5, 16), o.count, o.past]), [
    ["12-20T20:30", 1, true], ["12-25T20:30", 0, true], ["12-26T20:30", 2, false],
  ]);
});

test("ranking ignores past and empty times; the earlier time wins a tie", () => {
  const options = voteOptionsFrom([
    vote("a", "2026-12-20T20:30:00"), vote("b", "2026-12-20T20:30:00"), vote("c", "2026-12-20T20:30:00"),
    vote("a", "2026-12-31T20:30:00"), vote("a", "2026-12-26T15:00:00"),
    vote("a", "2026-12-27T20:30:00"), vote("b", "2026-12-27T20:30:00"),
  ], [{ proposed_time: "2027-01-02T20:30:00" }], FRIDAY);
  assert.deepEqual(rankedOptions(options).map((o) => o.proposed_time.slice(5, 16)), ["12-27T20:30", "12-26T15:00", "12-31T20:30"]);
});

test("the calendar starts on this week's Monday and pages without gaps", () => {
  const options = voteOptionsFrom([], upcomingSuggestions(null, FRIDAY), FRIDAY);
  const days = voteWeeks(options, FRIDAY).flat();
  assert.equal(days.length, 35);
  assert.deepEqual([days[0].date, days[0].weekday, days[0].past], ["2026-12-21", "周一", true]);
  assert.ok(days[4].today && !days[4].past);
  assert.equal(days.reduce((n, day) => n + day.options.length, 0), options.length);
  assert.equal(voteWeeks(options, FRIDAY, 1)[0][0].date, "2027-01-25");
});

test("formatting", () => {
  assert.equal(voteTimeLabel("2026-12-26T20:30:00"), "12/26 周六 20:30");
  assert.equal(formatVoteTime("2026-10-31T20:30:00"), "2026-10-31 (周六) 20:30");
  assert.equal(formatVoteTime("本周六晚8点"), "本周六晚8点");
});
