import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchKindWord, pickOpenMatch } from '../lib/bot-match-pick.js';

const cup = { id: 1, tournament_id: 'cup-5', tournament_name: 'Prop Cup 5', event_kind: 'weekly' };
const ranked = { id: 2, tournament_id: 'ladder-1', tournament_name: 'Ranked Ladder · S1', event_kind: 'ladder' };

test('one open match: that one, whatever was typed', () => {
  assert.equal(pickOpenMatch([cup]).match, cup);
  assert.equal(pickOpenMatch([cup], { which: 'whatever' }).match, cup);
  assert.equal(pickOpenMatch([], {}).code, 'NO_MATCH');
});

test('a ranked and a tournament match: picked by the thread, a word, or the event name', () => {
  const both = [cup, ranked];
  const several = pickOpenMatch(both);
  assert.equal(several.code, 'SEVERAL');
  assert.match(several.message, /2 场比赛：Prop Cup 5、Ranked Ladder - S1/);
  assert.match(several.message, /报分 3:1 天梯/);
  assert.equal(pickOpenMatch(both, { matchId: '2' }).match, ranked);
  assert.equal(pickOpenMatch(both, { matchId: 99 }).code, 'SEVERAL'); // not theirs: as without
  for (const w of ['天梯', '排位', 'Ranked', 'ladder']) assert.equal(pickOpenMatch(both, { which: w }).match, ranked, w);
  for (const w of ['锦标赛', 'tournament']) assert.equal(pickOpenMatch(both, { which: w }).match, cup, w);
  assert.equal(pickOpenMatch(both, { which: 'prop' }).match, cup);
  assert.equal(pickOpenMatch(both, { which: 'cup-5' }).match, cup);
  // A ladder word with no ladder match doesn't fall back to the tournament one.
  assert.equal(pickOpenMatch([cup], { which: '天梯' }).status, 404);
  assert.match(pickOpenMatch([cup], { which: '天梯' }).message, /没有进行中的天梯比赛/);
  assert.equal(matchKindWord(' RANKED '), 'ladder');
  assert.equal(matchKindWord('prop'), null);
});
