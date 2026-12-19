import assert from "node:assert/strict";
import { test } from "node:test";
import { lobbiesByMatch, lobbyOpen, lobbySides, missionChoice } from "../src/lib/event/match-lobby.js";

test("each match's newest lobby, open or not", () => {
  const byMatch = lobbiesByMatch([{ id: 3, match_id: 1, status: "waiting" }, { id: 2, match_id: 1, status: "closed" }, { id: 1, match_id: 2, status: "failed" }]);
  assert.equal(byMatch.get(1).id, 3);
  assert.equal(lobbyOpen(byMatch.get(1)), true);
  assert.equal(lobbyOpen(byMatch.get(2)), false);
  assert.equal(lobbyOpen(null), false);
});

test("the two sides: who is in, ready, or missed the invitation", () => {
  const lobby = {
    roster: { 11: { player_id: "A", team: 1 }, 22: { player_id: "B", team: 2 }, 33: { player_id: "Admin", team: 0, spectator: true } },
    members: [{ uid: "11", name: "a", team: 1, ready: true }],
    invites: [{ uid: "11", ok: true }, { uid: "22", ok: false, error: "offline" }],
  };
  const [a, b] = lobbySides(lobby, { player1_id: "A", player2_id: "B" });
  assert.equal(a.member.ready, true);
  assert.equal(a.invite, null);
  assert.equal(b.member, null);
  assert.equal(b.invite, "offline");
});

test("the mission: a map of the site, a link or a built-in mission", () => {
  assert.deepEqual(missionChoice("joust", ""), { mission_id: "joust" });
  assert.deepEqual(missionChoice("custom", " http://x/m.blk "), { mission_url: "http://x/m.blk" });
  assert.deepEqual(missionChoice("custom", "avg_stalingrad"), { mission_name: "avg_stalingrad" });
  assert.equal(missionChoice("custom", ""), null);
});
