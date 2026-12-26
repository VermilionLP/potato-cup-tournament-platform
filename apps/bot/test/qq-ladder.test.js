import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAccepted, formatPosted, formatSeason, pickChallenge } from '../src/ladder-qq.js';
import { unglue } from '../src/commands.js';
import { suggestCommand } from '../src/format.js';
import { challengeCard } from '../src/discord/ladder.js';
import { ladderChallengeCard, ladderDayCard, ladderPictures, ladderSeasonCard } from '../src/ladder-cards.js';

/** Every string in a card tree. */
const words = (node) => (node == null || node === false ? '' : typeof node === 'string' || typeof node === 'number' ? `${node}|`
  : Array.isArray(node) ? node.map(words).join('') : words(node.props?.children));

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
  assert.match(formatPosted({ ...challenge, kind: 'practice', best_of: null, vehicle: { name: 'Bf 109 F-4', chosen: true } }), /无限重生，载具 Bf 109 F-4/);
});

test('接受 reply: the pairing, the lobby or why there is none, how the score counts', () => {
  const done = { ...challenge, status: 'accepted', opponent: 'Bob', match_id: 100 };
  assert.match(formatAccepted(done), /Alice vs Bob（BO5，载具 P-51D-5/);
  assert.match(formatAccepted(done), /邀请已发到双方的游戏里/);
  assert.match(formatAccepted(done), /自动记分，不用报分。比赛编号 #100/);
  assert.match(formatAccepted({ ...done, lobby_error: 'The lobby bot is off' }), /自己开自定义房间/);
  assert.match(formatAccepted({ ...done, lobby_error: 'The lobby bot is off' }), /报分 3:1.*#100/s, 'no bot lobby: report by hand');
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

test('QQ ladder cards are in Chinese, with the vehicle and the command to send', () => {
  const open = words(ladderChallengeCard({ ...challenge, from: 'discord' }));
  for (const w of ['排位挑战 #12', 'Alice', 'MMR 3100 · 钻石 I', 'P-51D-5', 'BR 4.0', '接受 12', '取消排位', '等待应战']) assert.ok(open.includes(w), w);
  assert.match(open, /S1 Prop · BO5 RB 螺旋桨 · 来自 Discord/);
  const tap = words(ladderChallengeCard(challenge, {}, new Date(), undefined, 'tap'));
  assert.match(tap, /点下方「接受挑战」按钮，先到先得/);
  assert.match(tap, /取消排位/);
  assert.ok(!tap.includes('接受 12'));
  assert.match(words(ladderChallengeCard({ ...challenge, kind: 'practice' }, {}, new Date(), undefined, 'fill')), /点下方「加入练习」按钮，再点发送/);
  const done = words(ladderChallengeCard({ ...challenge, status: 'accepted', opponent: 'Bob', match_id: 100, lobby_error: 'x' }));
  for (const w of ['比赛开始', 'Bob', '没能自动开好', '报分 3:1', '比赛编号 #100']) assert.ok(done.includes(w), w);
  assert.ok(words(ladderChallengeCard({ ...challenge, kind: 'practice', best_of: null })).includes('练习房 #12'));
  const day = words(ladderDayCard({ period: 'S1 Prop', date: '2026-12-21', vehicle: { name: 'Yak-3' }, tomorrow: { name: 'Bf 109 F-4' }, first: true }));
  for (const w of ['今日排位载具 · 12月21日', 'Yak-3', '明天', 'Bf 109 F-4', '新赛期开始', '排位']) assert.ok(day.includes(w), w);
  const season = words(ladderSeasonCard({
    period, vehicle: { name: 'P-51D-5' }, rotation: [{ date: '2026-12-20', vehicle: { name: 'P-51D-5' } }, { date: '2026-12-21', vehicle: { name: 'Yak-3' } }],
    challenges: [{ id: 12, challenger: 'Alice', kind: 'ranked' }],
  }));
  for (const w of ['天梯赛', '12月20日 – 1月16日', '12月21日', 'Yak-3', '#12', '接受 12', '本期奖励：第 1 名：5000 金鹰；第 2–3 名：2000']) assert.ok(season.includes(w), w);
  assert.ok(words(ladderSeasonCard({ period: null, upcoming: { name: 'S2', starts_on: '2027-01-17' } })).includes('下一期「S2」1月17日开始'));
});

test('QQ ladder cards fetch the vehicle pictures from the site; a missing one is left out', async () => {
  const urls = [];
  const fetcher = async (url) => {
    urls.push(url);
    return url.includes('/images/') ? { ok: false } : { ok: true, headers: new Map([['content-type', 'image/png']]), arrayBuffer: async () => new Uint8Array([1]).buffer };
  };
  const pics = await ladderPictures('challenge', { vehicle: { unit: 'yak_3_qq' } }, 'http://api', fetcher);
  assert.deepEqual(urls, ['http://api/api/vehicle-images/images/yak_3_qq.png', 'http://api/api/vehicle-images/slots/yak_3_qq.png']);
  assert.match(pics.vehicle, /^data:image\/png;base64,/);
  assert.deepEqual(await ladderPictures('season', { period: null }, 'http://api', fetcher), {});
});

test('a match thread name gives its match id', async () => {
  const { matchOfThreadName, threadName } = await import('../src/discord/threads.js');
  assert.equal(matchOfThreadName(threadName({ match_id: 123, a: 'A', b: 'B' })), 123);
  assert.equal(matchOfThreadName('general'), null);
});

test('the several-matches reply has English for Discord', async () => {
  const { en } = await import('../src/discord/text.js');
  const zh = '你同时有 2 场比赛：Prop Cup 5、Ranked Ladder - S1。请在指令后面写上是哪一场：天梯比赛写「天梯」，锦标赛写赛事名，例如「报分 3:1 天梯」「确认 天梯」；在 Discord 上也可以直接在那场比赛的子区里发。';
  assert.match(en(zh), /^You have 2 matches at once \(Prop Cup 5、Ranked Ladder - S1\)\. Say which one/);
});
