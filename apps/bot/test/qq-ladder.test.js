import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAccepted, formatPosted, formatSeason, pickChallenge } from '../src/ladder-qq.js';
import { unglue } from '../src/commands.js';
import { suggestCommand } from '../src/format.js';
import { challengeCard } from '../src/discord/ladder.js';

const period = { id: 1, name: 'S1 Prop', game_mode: 'rb', vehicle_pool: 'prop', starts_on: '2026-12-20', ends_on: '2027-01-16', rewards: '第 1 名：5000 金鹰\n第 2–3 名：2000' };
const challenge = {
  id: 12, kind: 'ranked', status: 'open', challenger: 'Alice', challenger_id: 'alice', opponent: null, best_of: 5,
  vehicle: { name: 'P-51D-5', br: 4 }, standing: { mmr: 3100, tier: '钻石 I' }, period, expires_at: '2026-12-20T12:15:00Z',
};

test('排位 / 练习 replies say how to accept, by number', () => {
  const text = formatPosted(challenge);
  assert.match(text, /排位挑战 #12 已发出（BO5，RB 螺旋桨，今日载具 P-51D-5（BR 4\.0），你的 MMR 3100 钻石 I）/);
  assert.match(text, /「接受 12」/);
  assert.match(text, /取消排位/);
  assert.match(formatPosted({ ...challenge, kind: 'practice', best_of: null }), /练习房 #12 已发出（不计分/);
});

test('接受 reply: the pairing, the lobby or why there is none, how to report', () => {
  const done = { ...challenge, status: 'accepted', opponent: 'Bob', match_id: 100 };
  assert.match(formatAccepted(done), /Alice vs Bob（BO5，载具 P-51D-5/);
  assert.match(formatAccepted(done), /邀请已发到双方的游戏里/);
  assert.match(formatAccepted(done), /报分 3:1.*#100/s);
  assert.match(formatAccepted({ ...done, lobby_error: 'The lobby bot is off' }), /自己开自定义房间/);
  assert.doesNotMatch(formatAccepted({ ...done, kind: 'practice', match_id: null }), /报分/);
});

test('天梯赛 and a bare 接受', () => {
  const season = {
    period, vehicle: { name: 'P-51D-5' },
    rotation: [{ date: '2026-12-20', vehicle: { name: 'P-51D-5' } }, { date: '2026-12-21', vehicle: { name: 'Bf 109 F-4' } }],
    challenges: [{ id: 12, kind: 'ranked', challenger_id: 'alice' }],
  };
  const text = formatSeason(season);
  assert.match(text, /S1 Prop（RB 螺旋桨，BO5/);
  assert.match(text, /12月21日 Bf 109 F-4/);
  assert.match(text, /#12 alice/);
  assert.match(text, /5000 金鹰；第 2–3 名/);
  assert.match(formatSeason({ period: null }), /没有进行中/);
  assert.deepEqual(pickChallenge(season, 'bob'), { id: 12 });
  assert.match(pickChallenge(season, 'alice').message, /没有等待应战/);
  const two = { challenges: [...season.challenges, { id: 13, kind: 'practice', challenger_id: 'carol' }] };
  assert.match(pickChallenge(two, 'bob').message, /#12 alice，#13 carol（练习）/);
});

test('"接受12" typed without a space; near misses suggest the ladder commands', () => {
  assert.equal(unglue('接受12'), '接受 12');
  assert.equal(suggestCommand('排为'), '排位');
});

test('a challenge from QQ on Discord says so', () => {
  const card = challengeCard({ ...challenge, from: 'qq', standing: null }, 'https://example.org');
  assert.match(card.embeds[0].description, /Posted from the QQ group/);
  assert.equal(card.components[0].components[0].custom_id, 'lq:12:accept');
});
