import assert from "node:assert/strict";
import { test } from "node:test";
import { battleLength, lobbiesByMatch, lobbyBattles, lobbyOpen, lobbySides, lobbySpectators, missionChoice, presetBody, presetPick } from "../src/lib/event/match-lobby.js";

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

test("battles: who won by UID, waiting for the replay, spectators", () => {
  const lobby = {
    roster: { 11: { player_id: "A", team: 1 }, 22: { player_id: "B", team: 2 }, 55: { player_id: null, team: 0, spectator: true, name: "Caster" } },
    members: [{ uid: "55", name: "Caster" }],
    invites: [],
    results: [
      { session_id: "1", started_at: "s", ended_at: "e", result: { winner_team: 1, draw: false, duration: 192, players: [
        { uid: "11", name: "Ace", team: 2, air_kills: 3, deaths: 1 }, { uid: "22", name: "Bob", team: 1, air_kills: 1, deaths: 3 },
      ] } },
      { session_id: "2", started_at: "s", ended_at: null, result: null },
    ],
  };
  const [one, two] = lobbyBattles(lobby, { player1_id: "A", player2_id: "B" });
  // Bob played in team 1 this time: the winner follows the UID.
  assert.equal(one.winnerId, "B");
  assert.equal(one.lines[0].playerId, "A");
  assert.equal(two.result, false);
  assert.equal(two.running, true);
  assert.equal(battleLength(one.duration), "3:12");
  assert.equal(lobbyBattles({ results: [{ session_id: "3", result: { winner_team: 0, draw: true, players: [] } }] }, {})[0].draw, true);
  const [caster] = lobbySpectators(lobby);
  assert.deepEqual([caster.uid, caster.name, Boolean(caster.member)], ["55", "Caster", true]);
});

test("lobby defaults: the saved map comes back, a removed one falls back to the first map", () => {
  const missions = [{ id: "joust" }, { id: "duel" }];
  assert.deepEqual(presetPick({ mission_id: "duel" }, missions), { pick: "duel", custom: "" });
  assert.deepEqual(presetPick({ mission_id: "gone" }, missions), { pick: "joust", custom: "" });
  assert.deepEqual(presetPick({ mission_custom: "http://x/m.blk" }, missions), { pick: "custom", custom: "http://x/m.blk" });
  assert.deepEqual(presetPick(null, []), { pick: "custom", custom: "" });
  assert.deepEqual(presetBody({ pick: "custom", custom: " m ", spectate: 1, giveVehicle: false, spectators: [{ uid: 55, name: "Caster", player_id: "C" }, { nick: "Ref" }] }), {
    mission_id: null, mission_custom: "m", spectate: true, give_vehicle: false, auto_score: true, auto_start: true, start_minutes: 0, room_rules: "manual", limited_ammo: true, limited_fuel: true, spectators: [{ uid: "55", name: "Caster" }, { nick: "Ref" }],
  });
  assert.equal(presetBody({ pick: "joust", custom: "", spectate: false, giveVehicle: true }).mission_id, "joust");
  assert.equal(presetBody({ pick: "joust", custom: "", spectate: false, giveVehicle: true, limitedAmmo: false, limitedFuel: false }).limited_fuel, false);
});
