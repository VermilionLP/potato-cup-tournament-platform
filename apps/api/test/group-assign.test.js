import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_GROUP_COUNT, assignmentProblem, cleanAssignment, deleteGroup, eventGroupCount, groupSizes, resolveGroups, snakeGroups } from '@potato-cup/shared/group-assign.js';
import { assignGroups, assignedGroupsProblem } from '../lib/group-stage.js';
import { assignedStartProblem } from '../repositories/group-assign-repo.js';

const ids = (n) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const groupsOf = (map) => Object.fromEntries(map);

test('automatic groups are the snake order by seed (as before)', () => {
  const players = ids(8);
  const snake = snakeGroups(players, 4);
  assert.deepEqual([...snake.values()], [1, 2, 3, 4, 4, 3, 2, 1]);
  assert.deepEqual(groupsOf(snake), groupsOf(assignGroups(players.map((id) => ({ id })), 4)));
  assert.deepEqual(groupsOf(resolveGroups(players, 4, null)), groupsOf(snake));
});

test('hand-placed players stay; the others join the smallest group in seed order', () => {
  const players = ids(8);
  const groups = resolveGroups(players, 2, { rev: 1, groups: { p1: 1, p2: 1, p3: 1 } });
  assert.deepEqual(groupsOf(groups), { p1: 1, p2: 1, p3: 1, p4: 2, p5: 2, p6: 2, p7: 1, p8: 2 });
  assert.deepEqual(groupSizes(groups, 2), [4, 4]);
});

test('players who left and groups past the count are ignored', () => {
  assert.deepEqual(cleanAssignment({ p1: 2, gone: 1, p2: 5, p3: '1' }, ids(4), 2), { p1: 2, p3: 1 });
  // Nothing left placed: back to the snake order.
  assert.deepEqual(groupsOf(resolveGroups(ids(4), 2, { groups: { gone: 1 } })), groupsOf(snakeGroups(ids(4), 2)));
});

test('an assignment sent by an admin is checked', () => {
  assert.equal(assignmentProblem(null, ids(4), 2), null);
  assert.equal(assignmentProblem({ p1: 1, p2: 2 }, ids(4), 2), null);
  assert.match(assignmentProblem({ x: 1 }, ids(4), 2), /没有报名/);
  assert.match(assignmentProblem({ p1: 3 }, ids(4), 2), /1–2/);
  assert.match(assignmentProblem([], ids(4), 2), /格式/);
});

test('uneven hand-placed groups must still be playable', () => {
  assert.equal(assignedGroupsProblem([4, 4], { format: 'swiss', rounds: 3, perGroup: 2 }), null);
  assert.match(assignedGroupsProblem([7, 1], { format: 'swiss', rounds: 'auto', perGroup: 1 }), /B 组只有 1 人/);
  assert.match(assignedGroupsProblem([5, 3], { format: 'swiss', rounds: 4, perGroup: 2 }), /最多只能打 3 轮/);
  assert.match(assignedGroupsProblem([6, 2], { format: 'single_elim', perGroup: 2 }), /B 组（2 人）/);
});

test('the start checks hand-placed groups only', () => {
  const t = { playoff_format: 'single_elim', format: 'swiss', swiss_group_size: 4, swiss_rounds: 'auto', advance_per_group: 1 };
  assert.equal(assignedStartProblem({ ...t, group_assignment: null }, ids(8)), null); // 2 groups of 4
  const lopsided = { rev: 1, groups: { p1: 1, p2: 1, p3: 1, p4: 1, p5: 1, p6: 1, p7: 1 } };
  assert.match(assignedStartProblem({ ...t, group_assignment: lopsided }, ids(8)), /B 组只有 1 人/);
  assert.equal(assignedStartProblem({ ...t, group_draft_enabled: true, group_assignment: lopsided }, ids(8)), null);
});

test('the number of groups: set in 管理小组, else from an old group size, else two', () => {
  assert.equal(eventGroupCount({ group_count: 3 }, 10), 3);
  assert.equal(eventGroupCount({ swiss_group_size: 4 }, 10), 3);
  assert.equal(eventGroupCount({}, 10), DEFAULT_GROUP_COUNT);
  assert.equal(eventGroupCount({ group_count: 3, swiss_group_size: 2 }, 10), 3);
});

test('deleting a group unplaces its players and moves the later groups up', () => {
  assert.deepEqual(deleteGroup({ a: 1, b: 2, c: 3, d: 3 }, 2, 3), { a: 1, c: 2, d: 2 });
  assert.deepEqual(deleteGroup({ a: 1, b: 2 }, 2, 2), { a: 1 });
});

test('automatic groups are checked by their real sizes at the start too', () => {
  const t = { playoff_format: 'single_elim', format: 'swiss', group_count: 5, swiss_rounds: 'auto', advance_per_group: 1, group_assignment: null };
  assert.match(assignedStartProblem(t, ids(8)), /只有 1 人/);
  assert.equal(assignedStartProblem({ ...t, group_count: 2 }, ids(8)), null);
});
