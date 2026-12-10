import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DRAFT_GROUP_COUNT, draftAct, draftAssignment, draftGroupSize, draftComplete, draftGroups, draftOrder, draftPool, draftPrune, draftTurn, newDraft,
} from '@potato-cup/shared/group-draft.js';
import { draftStartProblem } from '../repositories/group-draft-repo.js';
import { bracketSettingsProblem } from '../lib/bracket-settings.js';
import { startBlockedReason } from '../lib/tournament-config.js';

const ids = (n) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const admin = { admin: true };

test('drafted events play in four groups of players ÷ 4', () => {
  assert.equal(DRAFT_GROUP_COUNT, 4);
  assert.equal(draftGroupSize(16), 4);
  assert.equal(draftGroupSize(18), 5);
});

test('the pick order is A, then the last group back to B, every round', () => {
  assert.deepEqual(draftOrder(4), [1, 4, 3, 2]);
  assert.deepEqual(draftOrder(2), [1, 2]);
  assert.deepEqual(draftOrder(3), [1, 3, 2]);
});

test('captains pick in turn until the pool is empty', () => {
  const players = ids(12);
  let draft = newDraft(players.slice(0, 4));
  assert.deepEqual(draftPool(draft, players), players.slice(4));
  const turns = [];
  for (const p of players.slice(4)) {
    const turn = draftTurn(draft, players);
    turns.push(turn.group);
    const out = draftAct(draft, { action: 'pick', player: p }, { playerIds: players, who: { id: turn.captain } });
    assert.ok(!out.error, out.error);
    draft = out.draft;
  }
  assert.deepEqual(turns, [1, 4, 3, 2, 1, 4, 3, 2]);
  assert.equal(draftTurn(draft, players), null);
  assert.ok(draftComplete(draft, players));
  assert.equal(draft.rev, 8);
  const groups = draftGroups(draft);
  assert.deepEqual(groups.map((g) => g.label), ['A', 'B', 'C', 'D']);
  assert.deepEqual(groups[0].members, ['p1', 'p5', 'p9']);
  assert.deepEqual(groups[3].members, ['p4', 'p6', 'p10']);
  assert.equal(draftAssignment(draft).get('p6'), 4);
});

test('only the captain on turn (or an admin) picks; only admins undo', () => {
  const players = ids(6);
  const draft = newDraft(['p1', 'p2']);
  assert.equal(draftAct(draft, { action: 'pick', player: 'p3' }, { playerIds: players, who: { id: 'p2' } }).status, 403);
  assert.equal(draftAct(draft, { action: 'pick', player: 'p3' }, { playerIds: players, who: { id: 'p5' } }).status, 403);
  assert.equal(draftAct(draft, { action: 'pick', player: 'p2' }, { playerIds: players, who: { id: 'p1' } }).status, 400, 'a captain is not in the pool');
  const one = draftAct(draft, { action: 'pick', player: 'p3' }, { playerIds: players, who: admin }).draft;
  assert.equal(one.picks[0].by, 'admin');
  assert.equal(draftTurn(one, players).captain, 'p2');
  assert.equal(draftAct(one, { action: 'undo' }, { playerIds: players, who: { id: 'p1' } }).status, 403);
  const back = draftAct(one, { action: 'undo' }, { playerIds: players, who: admin }).draft;
  assert.equal(back.picks.length, 0);
  assert.equal(draftTurn(back, players).captain, 'p1');
});

test('late sign-ups join the pool; players who leave drop out of their group', () => {
  let players = ids(4);
  let draft = newDraft(['p1', 'p2']);
  draft = draftAct(draft, { action: 'pick', player: 'p3' }, { playerIds: players, who: admin }).draft;
  draft = draftAct(draft, { action: 'pick', player: 'p4' }, { playerIds: players, who: admin }).draft;
  assert.ok(draftComplete(draft, players));
  players = ids(5);
  assert.ok(!draftComplete(draft, players));
  assert.deepEqual(draftTurn(draft, players), { group: 1, captain: 'p1', pick: 3, round: 2 });
  players = ['p1', 'p2', 'p4'];
  assert.ok(draftComplete(draft, players));
  assert.deepEqual(draftAssignment(draftPrune(draft, players)), new Map([['p1', 1], ['p2', 2], ['p4', 2]]));
  // A captain who left stops the draft.
  assert.equal(draftTurn(draftPrune(draft, ['p1', 'p3', 'p4', 'p5']), ['p1', 'p3', 'p4', 'p5']), null);
  assert.ok(!draftComplete(draft, ['p1', 'p3', 'p4']));
});

test('the start waits for the draft', () => {
  const t = { group_draft_enabled: true, playoff_format: 'single_elim' };
  assert.match(draftStartProblem(t, ids(4)), /开始并完成选人/);
  const draft = newDraft(['p1', 'p2']);
  assert.match(draftStartProblem({ ...t, group_draft: draft }, ids(4)), /还有 2 人未分组/);
  let done = draftAct(draft, { action: 'pick', player: 'p3' }, { playerIds: ids(4), who: admin }).draft;
  done = draftAct(done, { action: 'pick', player: 'p4' }, { playerIds: ids(4), who: admin }).draft;
  assert.equal(draftStartProblem({ ...t, group_draft: done }, ids(4)), null);
  assert.match(draftStartProblem({ ...t, group_draft: done }, ['p2', 'p3', 'p4']), /重新开始选人/);
  assert.equal(draftStartProblem({ group_draft_enabled: false }, ids(4)), null);
  // Always four groups of players ÷ 4.
  const drafted = { groupSize: null, perGroup: 2, playoffFormat: 'single_elim', groupDraft: true };
  assert.match(startBlockedReason('swiss', 7, null, drafted), /至少需要 8 名选手/);
  assert.equal(startBlockedReason('swiss', 8, null, drafted), null);
  assert.match(startBlockedReason('swiss', 8, null, { ...drafted, perGroup: 3 }), /最小的组只有 2 人/);
  assert.match(startBlockedReason('swiss', 9, 3, drafted), /最多只能打 1 轮/);
  assert.equal(startBlockedReason('double_elim', 16, null, drafted), null);
  assert.equal(bracketSettingsProblem({ format: 'swiss', playoff_format: 'single_elim', advance_per_group: 2, group_draft_enabled: true }), '');
});

test('drafted events seed by the points leaderboard, then by the ladder', async () => {
  const { orderByPoints } = await import('../lib/draft-seeds.js');
  const ladder = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
  const board = [{ player_id: 'd', total: 30, rank: 1 }, { player_id: 'x', total: 20, rank: 2 }, { player_id: 'b', total: 20, rank: 2 }];
  const out = orderByPoints(ladder, board);
  assert.deepEqual(out.map((p) => p.id), ['d', 'b', 'a', 'c', 'e']);
  assert.deepEqual([out[0].season_points, out[0].season_rank, out[2].season_points], [30, 1, undefined]);
  assert.deepEqual(orderByPoints(ladder, []).map((p) => p.id), ['a', 'b', 'c', 'd', 'e']);
});
