import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MAX_TRIES, deliverOnce, groupMembers, noticeMessage, pauseMs, withTimeout } from '../src/notices.js';
import { findPlayer, formatSchedule, formatStats, shortTime } from '../src/format.js';
import { attemptLimiter } from '../src/commands.js';
import { readConfig } from '../src/config.js';

const { h } = createRequire(import.meta.url)('koishi');

test('a notice @s each QQ number, then the text', () => {
  const msg = noticeMessage(h, { mentions: ['10001', '10002'], text: '【W】比赛就绪' });
  assert.equal(msg.map(String).join(''), '<at id="10001"/> <at id="10002"/> \n【W】比赛就绪');
  assert.deepEqual(noticeMessage(h, { mentions: [], text: 'x' }).map(String), ['x']);
});

test('pauses between messages are 3 to 7 seconds', () => {
  assert.equal(pauseMs(() => 0), 3000);
  assert.equal(pauseMs(() => 0.9999), 6999);
});

function fakeSite(notices, { failMark = false } = {}) {
  const marked = [];
  return {
    marked,
    notices: async () => notices,
    markSent: async (ids) => {
      if (failMark) throw new Error('site down');
      marked.push(...ids);
    },
  };
}

test('delivery posts in order, marks each sent, and stops at the first failure', async () => {
  const sent = [];
  const bot = { sendMessage: async (group, msg) => { if (msg.at(-1) === 'boom') throw new Error('risk control'); sent.push([group, msg.at(-1)]); } };
  const site = fakeSite([{ id: 1, text: 'a', mentions: [] }, { id: 2, text: 'boom', mentions: [] }, { id: 3, text: 'c', mentions: [] }]);
  const posted = await deliverOnce({ site, getBot: () => bot, groupId: 111, h, pause: async () => {}, logger: { warn() {} } });
  assert.equal(posted, 1);
  assert.deepEqual(sent, [['111', 'a']]);
  assert.deepEqual(site.marked, [1], 'the failed one and the rest wait for the next round');
});

test('a message that keeps failing is given up so the rest go out', async () => {
  const sent = [];
  const bot = { sendMessage: async (group, msg) => { if (msg.at(-1) === 'boom') throw new Error('risk control'); sent.push(msg.at(-1)); } };
  const site = fakeSite([{ id: 2, ids: [2, 5], text: 'boom', mentions: [] }, { id: 3, text: 'c', mentions: [] }]);
  const failures = new Map();
  const round = () => deliverOnce({ site, getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn() {} }, failures });
  for (let i = 1; i < MAX_TRIES; i += 1) assert.equal(await round(), 0);
  assert.deepEqual(site.marked, []);
  assert.equal(await round(), 1);
  assert.deepEqual(sent, ['c']);
  assert.deepEqual(site.marked, [2, 5, 3], 'the stuck one (both its notices) marked so it is not tried forever');
  assert.equal(failures.size, 0);
});

test('only group members are @-ed; a failing message goes again without @', async () => {
  const sent = [];
  const members = { data: [{ user: { id: '111' } }, { user: { id: '222' } }] };
  const bot = {
    getGuildMemberList: async () => members,
    // NapCat refuses a message that @s 333 (retcode 1200).
    sendMessage: async (group, msg) => {
      if (msg.some((p) => p?.attrs?.id === '999')) throw new Error('Error with request send_group_msg, args: {"x":1}, retcode: 1200');
      sent.push(msg.filter((p) => p?.type === 'at').map((p) => p.attrs.id));
    },
  };
  const warns = [];
  const site = fakeSite([{ id: 1, text: 'a', mentions: ['111', '333'] }]);
  assert.equal(await deliverOnce({ site, getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn: (m) => warns.push(m) } }), 1);
  assert.deepEqual(sent, [['111']], '333 is not in the group');
  assert.match(warns[0], /not @-ing 333/);
  // In the list but still refused: sent without any @.
  members.data.push({ user: { id: '999' } });
  const again = fakeSite([{ id: 2, text: 'b', mentions: ['999', '111'] }]);
  assert.equal(await deliverOnce({ site: again, getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn: (m) => warns.push(m) } }), 1);
  assert.deepEqual(sent.at(-1), []);
  assert.deepEqual(again.marked, [2]);
  assert.ok(!warns.at(-1).includes('args'), 'logs keep the gist, not the whole request');
});

test('the member list is cached, and a failing read filters nobody', async () => {
  let reads = 0;
  const bot = { getGuildMemberList: async () => { reads += 1; return { data: [{ user: { id: '1' } }] }; } };
  const cache = {};
  assert.deepEqual([...await groupMembers(bot, 5, cache, 0)], ['1']);
  await groupMembers(bot, 5, cache, 1000);
  assert.equal(reads, 1);
  assert.equal(await groupMembers({ getGuildMemberList: async () => { throw new Error('x'); } }, 5, {}), null);
});

test('a send that never answers times out', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 20, 'no answer'), /no answer/);
  assert.equal(await withTimeout(Promise.resolve(7), 20), 7);
  const site = fakeSite([{ id: 1, text: 'a', mentions: [] }]);
  const stuck = { sendMessage: () => new Promise(() => {}) };
  assert.equal(await deliverOnce({ site, getBot: () => stuck, groupId: 1, h, pause: async () => {}, logger: { warn() {} }, timeoutMs: 20 }), 0);
});

test('no online bot: nothing fetched; a failed mark stops the round', async () => {
  let asked = false;
  const site = { notices: async () => { asked = true; return []; } };
  assert.equal(await deliverOnce({ site, getBot: () => null, groupId: 1, h }), 0);
  assert.equal(asked, false);
  const sent = [];
  const bot = { sendMessage: async (g, m) => sent.push(m) };
  const failing = fakeSite([{ id: 1, text: 'a' }, { id: 2, text: 'b' }], { failMark: true });
  assert.equal(await deliverOnce({ site: failing, getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn() {} } }), 1);
  assert.equal(sent.length, 1, 'not posted twice while the site cannot record it');
});

test('schedule reply lists events and what needs doing now', () => {
  assert.match(formatSchedule({ player_id: 'Alpha', events: [], now: [] }), /没有报名未结束的比赛/);
  const text = formatSchedule({
    player_id: 'Alpha',
    events: [
      { name: 'Weekly #40', status: 'registration', scheduled_time: '2026-11-14T20:00', checkin_enabled: true, checked_in: false },
      { name: 'Weekly #39', status: 'in_progress', scheduled_time: '2026-11-07T20:00' },
    ],
    now: [
      { tournament: 'Weekly #39', kind: 'confirm', opponent: 'Bravo', score: [1, 2] },
      { tournament: 'Weekly #39', kind: 'ban', opponent: 'Bravo' },
    ],
  });
  assert.match(text, /Weekly #40 — 11-14 20:00 · 报名中 · 需签到/);
  assert.match(text, /Weekly #39 — 11-07 20:00 · 进行中/);
  assert.match(text, /请确认与 Bravo 的比分（1 : 2）/);
  assert.match(text, /轮到你禁用（对手 Bravo）/);
  assert.equal(shortTime(''), '时间待定');
  assert.equal(shortTime('2026-1-5'), '01-05');
});

test('stats reply and finding a player by name', () => {
  const players = [{ id: 'Alpha', display_name: 'Alpha', tournaments_played: 12, matches_won: 30, matches_lost: 10, maps_won: 70, maps_lost: 40, championships: 3, runner_ups: 2 }];
  assert.equal(findPlayer(players, 'alpha'), players[0]);
  assert.equal(findPlayer(players, 'nobody'), null);
  const text = formatStats(players[0]);
  assert.match(text, /参赛 12 次 · 30 胜 10 负（胜率 75%）/);
  assert.match(text, /小局 70 : 40 · 冠军 3 · 亚军 2/);
  assert.match(formatStats({ id: 'New' }), /0 胜 0 负（胜率 —）/);
});

test('binding attempts are limited per person', () => {
  let t = 0;
  const may = attemptLimiter(2, 1000, () => t);
  assert.equal(may('a'), true);
  assert.equal(may('a'), true);
  assert.equal(may('a'), false);
  assert.equal(may('b'), true, 'others are not affected');
  t = 1001;
  assert.equal(may('a'), true, 'allowed again after the window');
});

test('notice group defaults to the first allowed group and must be one of them', () => {
  const base = { ONEBOT_SELF_ID: '123456', ONEBOT_TOKEN: 't', ONEBOT_GROUPS: '111,222' };
  assert.equal(readConfig(base).onebot.noticeGroup, '111');
  assert.equal(readConfig({ ...base, ONEBOT_NOTICE_GROUP: '222' }).onebot.noticeGroup, '222');
  assert.equal(readConfig({ ...base, ONEBOT_NOTICE_GROUP: '333' }).problems.length, 1);
  assert.equal(readConfig(base).botToken, null);
  assert.equal(readConfig({ ...base, BOT_TOKEN: ' x ' }).botToken, 'x');
});

import { formatCheckedIn, formatOpenEvents, formatRegistered, pickEvent } from '../src/format.js';

const open = [
  { id: 'w40', name: 'Weekly #40', scheduled_time: '2026-11-14T20:00', player_count: 12, player_capacity: 32, checkin_enabled: true, registered: false },
  { id: 'w41', name: 'Weekly #41', scheduled_time: '2026-11-21T20:00', player_count: 32, player_capacity: 32, registered: false },
  { id: 'm1', name: 'Monthly', scheduled_time: '', player_count: 3, player_capacity: 16, checkin_enabled: true, registered: true, checked_in: true },
];

test('the 报名 list numbers events and says what to send next', () => {
  const text = formatOpenEvents({ player_id: 'Alpha', events: open });
  assert.match(text, /1\. Weekly #40 — 11-14 20:00 · 12\/32 人\n/);
  assert.match(text, /2\. Weekly #41 — 11-21 20:00 · 32\/32 人 · 已满/);
  assert.match(text, /3\. Monthly — 时间待定 · 3\/16 人 · 已报名，已签到/);
  assert.match(text, /发送「报名 1」报名/);
  assert.match(formatOpenEvents({ player_id: null, events: open }), /还没有绑定选手/);
  assert.equal(formatOpenEvents({ events: [] }), '目前没有正在报名的赛事。');
});

test('events are picked by number, id or name; withdraw falls back to the only one', () => {
  assert.equal(pickEvent(open, '2').id, 'w41');
  assert.equal(pickEvent(open, ' w40 ').id, 'w40');
  assert.equal(pickEvent(open, 'Monthly').id, 'm1');
  assert.equal(pickEvent(open, '9'), null);
  assert.equal(pickEvent(open, ''), null);
  assert.equal(pickEvent(open, '', (es) => es.find((e) => e.registered)).id, 'm1');
});

test('registration and check-in replies', () => {
  assert.match(formatRegistered(open[0]), /报名成功：Weekly #40（11-14 20:00）。这场需要签到/);
  assert.doesNotMatch(formatRegistered(open[1]), /签到/);
  assert.equal(formatCheckedIn(['Weekly #40', 'Monthly']), '签到成功：Weekly #40、Monthly。');
  assert.match(formatCheckedIn([]), /现在没有可以签到的比赛/);
});

import { unglue } from '../src/commands.js';

test('a number typed straight after the command still counts', () => {
  assert.equal(unglue('绑定123456'), '绑定 123456');
  assert.equal(unglue('/绑定123456'), '绑定 123456');
  assert.equal(unglue('登录123456'), '登录 123456');
  assert.equal(unglue(' BIND123456 '), 'BIND 123456');
  assert.equal(unglue('报名1'), '报名 1');
  assert.equal(unglue('取消报名12'), '取消报名 12');
  assert.equal(unglue('签到2'), '签到 2');
  assert.equal(unglue('绑定 123456'), null, 'spaced commands go through the normal parser');
  assert.equal(unglue('绑定abc'), null);
  assert.equal(unglue('战绩Alpha'), null, 'names are not split');
});

import { createRenderer, dateParts, eventTagList, helpCard, openEventsCard, scheduleCard, signupSteps, statsCard, whenText } from '../src/cards.js';

test('date tiles read Beijing dates and weekdays', () => {
  assert.deepEqual(dateParts('2026-11-14T20:00'), { month: 11, day: 14, weekday: '周六', time: '20:00' });
  assert.deepEqual(dateParts('2026-1-5'), { month: 1, day: 5, weekday: '周一', time: '' });
  assert.equal(dateParts(''), null);
});

test('cards render to PNG with the site font, and long names do not break them', async () => {
  const r = createRenderer();
  const png = await r.schedule({
    player_id: 'Alpha',
    events: [{ name: 'Potato Cup 超长的赛事名称 '.repeat(4), status: 'registration', scheduled_time: '2026-11-14T20:00', checkin_enabled: true }],
    now: [{ tournament: 'W', kind: 'confirm', opponent: 'Bravo', score: [1, 2] }],
  }, new Date('2026-11-10T03:00:00Z'));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1440, '2x width');
  const ladder = {
    mmr: 1714, games: 46, tier: { group: 'diamond', name: '钻石 II' },
    history: Array.from({ length: 12 }, (_, i) => ({ won: i % 3 !== 0, opponent_name: `P${i}`, mmr_before: 1600 + i * 9, mmr_after: 1609 + i * 9, mmr_delta: 9 })).reverse(),
  };
  const full = await r.stats({ id: 'Alpha', flag: 'cn', team: 'T', matches_won: 30, matches_lost: 10, championships: 3 }, ladder);
  assert.equal(full.subarray(1, 4).toString(), 'PNG');
  assert.equal((await r.help()).subarray(1, 4).toString(), 'PNG');
  for (const tree of [openEventsCard({ events: [] }), statsCard({ id: 'New' }), statsCard({ id: 'Zero', matches_won: 0, matches_lost: 0 }, null), scheduleCard({ player_id: 'X', events: [], now: [] }), helpCard()]) {
    const out = await r.render(tree);
    assert.equal(out.subarray(1, 4).toString(), 'PNG');
  }
});

test('a failing card falls back to the text reply', async () => {
  const { createRequire } = await import('node:module');
  const { Context } = createRequire(import.meta.url)('koishi');
  const { registerCommands } = await import('../src/commands.js');
  const handlers = {};
  const fakeCtx = { platform: () => fakeCtx, middleware() {}, on() {}, command: (decl) => {
    const cmd = { alias: () => cmd, action: (fn) => { handlers[decl.split(' ')[0]] = fn; return cmd; } };
    return cmd;
  } };
  const site = { whois: async () => 'Alpha', schedule: async () => ({ player_id: 'Alpha', events: [], now: [] }) };
  const broken = { cards: { schedule: async () => { throw new Error('no font'); } }, h: { image: () => 'IMAGE' } };
  registerCommands(fakeCtx, site, { warn() {} }, broken);
  assert.match(await handlers['赛程']({ session: { userId: 'OPENID' } }), /没有报名未结束的比赛/);
  const working = { cards: { schedule: async () => Buffer.from('png') }, h: { image: (buf, type) => `IMAGE:${type}:${buf}` } };
  registerCommands(fakeCtx, site, { warn() {} }, working);
  assert.equal(await handlers['赛程']({ session: { userId: 'OPENID' } }), 'IMAGE:image/png:png');
  void Context;
});

const stateOf = (steps) => Object.fromEntries(steps.map((s) => [s.id, s.state]));

test('the sign-up guide follows the player: bind, register, check in, play', () => {
  const open = (over = {}) => ({ id: 'e', name: 'E', player_count: 3, player_capacity: 8, checkin_enabled: false, registered: false, ...over });
  // Not bound: binding first, with the command.
  let steps = signupSteps({ player_id: null, events: [open()] });
  assert.deepEqual(stateOf(steps), { bind: 'current', register: 'todo', play: 'todo' });
  assert.equal(steps[0].cmd, '绑定 123456');
  // Bound: register, pointing at the first event that has room.
  steps = signupSteps({ player_id: 'A', events: [open({ player_count: 8 }), open()] });
  assert.deepEqual(stateOf(steps), { bind: 'done', register: 'current', play: 'todo' });
  assert.equal(steps[1].cmd, '报名 2');
  // Registered for an event with check-in: check-in is next.
  steps = signupSteps({ player_id: 'A', events: [open({ registered: true, checkin_enabled: true, checkin_open: true })] });
  assert.deepEqual(stateOf(steps), { bind: 'done', register: 'done', checkin: 'current', play: 'todo' });
  assert.equal(steps[2].sub, '签到已开放，现在就签');
  // Registered only where no check-in is needed: that step is done.
  steps = signupSteps({ player_id: 'A', events: [open({ registered: true }), open({ checkin_enabled: true })] });
  assert.deepEqual(stateOf(steps), { bind: 'done', register: 'done', checkin: 'done', play: 'current' });
});

test("events carry the site's tags and times", () => {
  assert.deepEqual(eventTagList({ tier: 'C', event_kind: 'weekly', game_mode: 'rb', vehicle_pool: 'prop', format: 'double_elim' }),
    [['C 级 · 周赛', 'info'], ['RB', 'neutral'], ['螺旋桨', 'neutral'], ['双败淘汰', 'neutral']]);
  assert.deepEqual(eventTagList({ format: 'single_elim', two_stage: true }), [['小组赛 + 淘汰赛', 'neutral']]);
  assert.deepEqual(eventTagList({}), []);
  assert.equal(whenText('2026-11-20T20:00'), '11/20 周五 20:00');
  assert.equal(whenText(''), '时间待定');
});

test('an event\'s final placings go with a results picture; text only when drawing fails', async () => {
  const data = { event: 'Weekly #40', rows: [{ id: 'A', name: 'A', from: 1, to: 1, place: '1' }] };
  const notice = { id: 9, kind: 'final', text: '【Weekly #40】比赛结束！', mentions: ['10001'], data };
  const sent = [];
  const bot = { sendMessage: async (_g, msg) => sent.push(msg) };
  const cards = { final: async (d) => (assert.equal(d, data), Buffer.from('png')) };
  await deliverOnce({ site: fakeSite([notice]), getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn() {} }, cards });
  assert.ok(sent[0].some((p) => String(p).startsWith('<img')), 'has the picture');
  const broken = { final: async () => { throw new Error('font'); } };
  const site = fakeSite([notice]);
  await deliverOnce({ site, getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn() {} }, cards: broken });
  assert.ok(!sent[1].some((p) => String(p).startsWith('<img')));
  assert.deepEqual(site.marked, [9]);
});

test('the ladder\'s challenge and vehicle of the day go to the QQ group as their card alone', async () => {
  const data = { id: 12, kind: 'ranked', status: 'open', challenger: 'Alice', from: 'discord' };
  const notice = { id: 5, kind: 'ladder_challenge', text: '【天梯赛】Alice 发起排位挑战 #12', mentions: [], data };
  const sent = [];
  const bot = { sendMessage: async (_g, msg) => sent.push(msg) };
  const cards = { ladderChallenge: async (d) => (assert.equal(d, data), Buffer.from('png')) };
  await deliverOnce({ site: fakeSite([notice]), getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn() {} }, cards });
  assert.equal(sent[0].length, 1);
  assert.ok(String(sent[0][0]).startsWith('<img'));
  // Drawing fails: the text.
  await deliverOnce({ site: fakeSite([notice]), getBot: () => bot, groupId: 1, h, pause: async () => {}, logger: { warn() {} }, cards: { ladderChallenge: async () => { throw new Error('font'); } } });
  assert.match(sent[1].map(String).join(''), /发起排位挑战 #12/);
});

test('the Discord loop reads and marks its own queue and does not read the member list', async () => {
  const calls = [];
  const site = {
    notices: async (platform) => { calls.push(['notices', platform]); return [{ id: 7, text: 'x', mentions: ['123456789012345678'] }]; },
    markSent: async (ids, platform) => { calls.push(['mark', platform, ids]); },
  };
  const sent = [];
  const bot = { getGuildMemberList: async () => { throw new Error('needs a privileged intent'); }, sendMessage: async (channel, msg) => { sent.push([channel, msg.map(String).join('')]); } };
  const posted = await deliverOnce({ site, getBot: () => bot, groupId: '999', h, pause: async () => {}, logger: { warn() {} }, platform: 'discord' });
  assert.equal(posted, 1);
  assert.deepEqual(sent, [['999', '<at id="123456789012345678"/> \nx']]);
  assert.deepEqual(calls, [['notices', 'discord'], ['mark', 'discord', [7]]]);
});

test('Discord users are bound as "discord-<id>", QQ users by their openid', async () => {
  const { userKey } = await import('../src/commands.js');
  assert.equal(userKey({ platform: 'discord', userId: '123456789012345678' }), 'discord-123456789012345678');
  assert.equal(userKey({ platform: 'qq', userId: 'ABCDEF0123' }), 'ABCDEF0123');
});
