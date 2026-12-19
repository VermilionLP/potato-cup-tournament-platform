import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ratingChange } from '../lib/match-card.js';
import { noticeBatches } from '../lib/bot-notices.js';

test('a match\'s MMR change comes from the ladder history row of that match', () => {
  const history = [
    { game_id: 8, player_id: 'A', rating_before: 1000, rating_after: 1010 },
    { game_id: 9, player_id: 'A', rating_before: 1010.4, rating_after: 1026.2 },
    { game_id: 9, player_id: 'B', rating_before: 983.2, rating_after: 967.4 },
  ];
  assert.deepEqual(ratingChange(history, 9, 'A'), { before: 1010, after: 1026, delta: 16 });
  assert.deepEqual(ratingChange(history, 9, 'B'), { before: 983, after: 967, delta: -16 });
  assert.equal(ratingChange(history, 10, 'A'), null);
});

test('Discord notices: one per match (threads, result cards), items carry the match id', () => {
  const rows = [
    { id: 1, kind: 'result', tournament_id: 'w', match_id: 9, text: 'x', mentions: [], data: { a: 'A', b: 'B', s1: 2, s2: 1, winner: 'A', event: 'W', line: 'l' }, created_at: new Date() },
    { id: 2, kind: 'result', tournament_id: 'w', match_id: 10, text: 'y', mentions: [], data: { a: 'C', b: 'D', s1: 2, s2: 0, winner: 'C', event: 'W', line: 'm' }, created_at: new Date() },
  ];
  const batches = noticeBatches(rows, 'discord');
  assert.deepEqual(batches.map((b) => [b.match_id, b.items.map((x) => x.match_id)]), [[9, [9]], [10, [10]]]);
  const qq = noticeBatches(rows, 'qq');
  assert.equal(qq.length, 1); // QQ still merges an event's results
  assert.equal(qq[0].items, undefined);
});
