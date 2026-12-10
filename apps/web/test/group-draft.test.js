import assert from "node:assert/strict";
import { test } from "node:test";
import { draftOrderText, draftStartMessage, draftView, usesGroupDraft } from "../src/lib/group-draft.js";
import { startBlockedMessage } from "../src/lib/tournament.js";

const players = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, seed: i + 1 }));
const event = (extra = {}) => ({ status: "registration", playoff_format: "single_elim", format: "swiss", swiss_group_size: 3, group_draft_enabled: true, players: players(6), ...extra });

test("the order text and whether the event drafts its groups", () => {
  assert.equal(draftOrderText(4), "A → D → C → B");
  assert.equal(usesGroupDraft(event()), true);
  assert.equal(usesGroupDraft(event({ playoff_format: null })), false);
});

test("the page's view: groups, pool, turn, and the start waits for it", () => {
  assert.equal(draftView(event()), null);
  assert.match(draftStartMessage(event()), /开始并完成选人/);
  const draft = { rev: 2, captains: ["p1", "p2"], picks: [{ player: "p6", group: 1 }, { player: "p3", group: 2 }] };
  const view = draftView(event({ group_draft: draft }));
  assert.deepEqual(view.groups.map((g) => g.members), [["p1", "p6"], ["p2", "p3"]]);
  assert.deepEqual(view.pool, ["p4", "p5"]);
  assert.deepEqual(view.turn, { group: 1, captain: "p1", pick: 3, round: 2 });
  assert.equal(view.order, "A → B");
  assert.match(draftStartMessage(event({ group_draft: draft })), /还有 2 人未分组/);
  const done = { ...draft, picks: [...draft.picks, { player: "p4", group: 1 }, { player: "p5", group: 2 }] };
  assert.equal(draftStartMessage(event({ group_draft: done })), null);
  assert.equal(draftView(event({ group_draft: done })).turn, null);
  const drafted = { groupSize: null, perGroup: 1, playoffFormat: "single_elim", groupDraft: true };
  assert.match(startBlockedMessage("swiss", 7, null, drafted), /至少需要 8 名选手/);
  assert.equal(startBlockedMessage("swiss", 8, null, drafted), null);
});
