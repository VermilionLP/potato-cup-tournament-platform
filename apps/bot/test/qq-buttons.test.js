import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import {
  QQ_INTERACTION, RETRY_MS, acceptKeyboard, createButtonSender, eventsKeyboard, guardInteractions, hearsClicks, noticeKeyboard, pngSize, tapFilter, tapOf,
} from '../src/qq-buttons.js';
import { registerCommands } from '../src/commands.js';
import { deliverOnce } from '../src/notices.js';
import { checkinCard, confirmCard, openCard } from '../src/notice-cards.js';
import { createGroupsPoster, createOfficialPoster, markdownOf } from '../src/official-notices.js';

const quiet = { warn() {}, info() {} };
/** The first bytes of a PNG of this size. */
function png(width, height) {
  const b = Buffer.alloc(33);
  b.write('IHDR', 12);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

/** A bot whose QQ API records its calls; `refuse`: the message is refused. */
function fakeBot({ refuse = false, intents = (1 << 25) | QQ_INTERACTION } = {}) {
  const calls = [];
  const http = async (path, { method, data }) => {
    calls.push([method, path, data]);
    if (path.endsWith('/prepare')) return { data: { upload_id: 'u1', presigned_url: 'https://cos.example/put' } };
    if (path.endsWith('/complete')) return { data: { image_id: 'i1', url: 'qqbot-media://image/v1/tok' } };
    return { data: {} };
  };
  const sendMessage = async (channel, data) => {
    calls.push(['SEND', channel, data]);
    if (refuse) throw Object.assign(new Error('Bad Request'), { response: { status: 400, data: { code: 305007, message: '键盘样式参数错误' } } });
    return { id: 'm1' };
  };
  return { calls, http, internal: { sendMessage }, config: { intents } };
}
const fetchImpl = async () => ({ ok: true, headers: new Headers({ etag: '"abc"' }) });
const groupSession = (bot) => ({ platform: 'qq', isDirect: false, channelId: 'g1', userId: 'o1', messageId: 'msg1', bot });
const challenge = { id: 12, kind: 'ranked', status: 'open', challenger: 'Alice', best_of: 5, vehicle: { name: 'P-51D-5' }, period: {} };

test('the button: a callback, or the command for the input box', () => {
  const button = (c, o) => acceptKeyboard(c, o).content.rows[0].buttons[0];
  assert.deepEqual([button(challenge).render_data.label, button(challenge).action.type, button(challenge).action.data], ['接受挑战', 1, 'ladder:accept:12']);
  assert.deepEqual(tapOf(button(challenge).action.data), { action: 'ladder:accept', id: '12' });
  const typed = button({ ...challenge, kind: 'practice' }, { callback: false });
  assert.deepEqual([typed.render_data.label, typed.action.type, typed.action.data], ['加入练习', 2, '接受 12']);
  assert.deepEqual(tapOf('event:checkin:weekly-40'), { action: 'event:checkin', id: 'weekly-40' });
  for (const other of ['ladder:cancel:12', 'match:confirm:x', 'event:register:', undefined]) assert.equal(tapOf(other), null);
});

test('a card with buttons: uploaded, sent as Markdown in reply, deleted from the store', async () => {
  const bot = fakeBot();
  const session = groupSession(bot);
  assert.deepEqual(pngSize(png(1520, 900)), { width: 1520, height: 900 });
  assert.equal(await createButtonSender({ logger: quiet, fetchImpl }).sendCard(session, png(1520, 900), acceptKeyboard(challenge), '排位挑战'), true);
  assert.deepEqual(bot.calls.map((c) => c[1]), ['/v2/media-images/prepare', '/v2/media-images/complete', 'g1', '/v2/media-images/i1/delete']);
  assert.equal(bot.calls[1][2].md5, 'abc');
  const sent = bot.calls[2][2];
  assert.equal(sent.msg_type, 2);
  assert.equal(sent.markdown.content, '![排位挑战 #760px #450px](qqbot-media://image/v1/tok)');
  assert.deepEqual([sent.msg_id, sent.msg_seq], ['msg1', 1]);
});

test('refused: false, the image is still deleted, not tried again for a while', async () => {
  let t = 0;
  const bot = fakeBot({ refuse: true });
  const session = groupSession(bot);
  const buttons = createButtonSender({ logger: quiet, fetchImpl, now: () => t });
  assert.equal(buttons.usable(session), true);
  assert.equal(await buttons.sendCard(session, png(2, 2), {}), false);
  assert.equal(bot.calls.at(-1)[0], 'DELETE');
  assert.equal(buttons.usable(session), false);
  t = RETRY_MS;
  assert.equal(buttons.usable(session), true);
  assert.equal(buttons.usable({ ...session, isDirect: true }), false);
  assert.equal(buttons.usable({ ...session, platform: 'discord' }), false);
});

/** The commands registered on a stand-in Koishi context. */
function register(site, buttons, drawn = []) {
  const actions = {};
  const events = {};
  const ctx = {
    platform: () => ctx,
    middleware() {},
    on: (name, fn) => { events[name] = fn; },
    command(def) {
      const c = { alias: () => c, action: (fn) => { actions[def.split(' ')[0]] = fn; return c; } };
      return c;
    },
  };
  const pictures = { cards: { ladderChallenge: async (c, now, button) => { drawn.push(button || 'commands'); return png(2, 2); }, openEvents: async () => png(2, 2) }, h: { image: () => 'PICTURE' } };
  registerCommands(ctx, site, quiet, pictures, buttons);
  return { actions, events };
}

test('排位: the card with its button, or the plain card when that fails or in a private chat', async () => {
  const site = { ladderPost: async () => challenge };
  const drawn = [];
  const run = (bot, extra = {}) => {
    const { actions } = register(site, createButtonSender({ logger: quiet, fetchImpl }), drawn);
    return actions['排位']({ session: { ...groupSession(bot), ...extra } }, '');
  };
  const good = fakeBot();
  assert.equal(await run(good), undefined);
  assert.equal(good.calls.find((c) => c[0] === 'SEND')[2].keyboard.content.rows[0].buttons[0].action.type, 1);
  const deaf = fakeBot({ intents: 1 << 25 });
  await run(deaf);
  assert.equal(deaf.calls.find((c) => c[0] === 'SEND')[2].keyboard.content.rows[0].buttons[0].action.type, 2);
  assert.equal(await run(fakeBot({ refuse: true })), 'PICTURE');
  const direct = fakeBot();
  assert.equal(await run(direct, { isDirect: true }), 'PICTURE');
  assert.equal(direct.calls.length, 0);
  assert.deepEqual(drawn, ['tap', 'fill', 'tap', 'commands', 'commands'], 'a card without its button shows the commands');
});

test('a tap accepts the challenge as the one who tapped, once', async () => {
  const accepted = [];
  const site = {
    ladderAccept: async (openid, id, lang) => {
      accepted.push([openid, id, lang]);
      if (openid === 'late') throw Object.assign(new Error('这个挑战已经被接受了。'), { status: 409 });
      return { ...challenge, status: 'accepted', opponent: 'Bob' };
    },
  };
  const { events } = register(site);
  const sent = [];
  const tap = (userId, data, platform = 'qq') => events['interaction/button']({ platform, userId, event: { button: { id: 'accept', data } }, send: async (m) => sent.push(m) });
  await tap('bob', 'ladder:accept:12');
  await tap('bob', 'ladder:accept:12');
  await tap('late', 'ladder:accept:12');
  await tap('bob', 'something else');
  await tap('bob', 'ladder:accept:13', 'discord');
  assert.deepEqual(accepted, [['bob', '12', 'zh'], ['late', '12', 'zh']]);
  assert.deepEqual(sent, ['PICTURE', '接受挑战 #12：这个挑战已经被接受了。']);
  let t = 0;
  const first = tapFilter(() => t);
  assert.deepEqual([first('a'), first('a'), first('b')], [true, false, true]);
  t = 10_000;
  assert.equal(first('a'), true);
});

test('QQ refuses the button intent: the bot goes on without it', () => {
  const connect = (bot, code, ready = false) => {
    const socket = new EventEmitter();
    socket.addEventListener = socket.on;
    bot.adapter.accept(socket);
    if (ready) socket.emit('message', { data: JSON.stringify({ op: 0, t: 'READY' }) });
    socket.emit('close', { code });
  };
  const make = () => {
    const bot = { config: { intents: (1 << 25) | QQ_INTERACTION }, adapter: { accept() {} } };
    guardInteractions(bot, quiet);
    return bot;
  };
  const refused = make();
  connect(refused, 4014);
  assert.equal(refused.config.intents, 1 << 25);
  const flaky = make();
  connect(flaky, 1006);
  assert.equal(hearsClicks(flaky), true, 'one dropped connection says nothing');
  connect(flaky, 1006, true);
  connect(flaky, 4009);
  assert.equal(hearsClicks(flaky), true, 'it was ready in between');
  connect(flaky, 4000);
  assert.equal(hearsClicks(flaky), false);
});

test('taps on 报名, 签到, 确认比分 and 有异议 act for the one who tapped', async () => {
  const calls = [];
  const site = {
    register: async (...a) => { calls.push(['register', ...a]); return { player_id: 'Bob', name: 'Weekly', scheduled_time: '2026-12-26T20:00', checkin_enabled: true }; },
    checkin: async (...a) => { calls.push(['checkin', ...a]); return { player_id: 'Bob', checked_in: [a[1]] }; },
    confirm: async (...a) => { calls.push(['confirm', ...a]); return { result: 'confirmed', tournament: 'Weekly', me: 'Bob', opponent: 'Al', report: { mine: 1, theirs: 2 } }; },
    dispute: async (...a) => { calls.push(['dispute', ...a]); throw Object.assign(new Error('你现在没有可以提出异议的结果。'), { status: 404 }); },
  };
  const { events } = register(site);
  const sent = [];
  for (const data of ['event:register:w40', 'event:checkin:w40', 'match:confirm:7', 'match:dispute:7']) {
    await events['interaction/button']({ platform: 'qq', userId: 'bob', event: { button: { data } }, send: async (m) => sent.push(m) });
  }
  assert.deepEqual(calls, [['register', 'bob', 'w40'], ['checkin', 'bob', 'w40'], ['confirm', 'bob', undefined, 7], ['dispute', 'bob', undefined, 7]]);
  assert.match(sent[0], /^Bob 报名成功：Weekly（12-26 20:00）/);
  assert.equal(sent[1], 'Bob 签到成功。');
  assert.match(sent[2], /Bob 1 : 2 Al，比分已生效/);
  assert.equal(sent[3], '有异议：你现在没有可以提出异议的结果。');
});

test('报名: buttons under the list for events with a place left or check-in open', async () => {
  const events = [
    { id: 'a', name: 'A', player_count: 3, player_capacity: 8, checkin_open: true },
    { id: 'b', name: 'B', player_count: 8, player_capacity: 8 },
    { id: 'c', name: 'C', player_count: 0, player_capacity: 8 },
  ];
  const labels = (k) => k.content.rows.map((r) => r.buttons.map((b) => `${b.render_data.label}=${b.action.data}`));
  assert.deepEqual(labels(eventsKeyboard(events)), [['报名 1=event:register:a', '签到 1=event:checkin:a'], ['报名 3=event:register:c']]);
  assert.equal(eventsKeyboard([events[1]]), null);
  const run = (bot, list) => {
    const { actions } = register({ openEvents: async () => ({ player_id: 'Bob', events: list }) }, createButtonSender({ logger: quiet, fetchImpl }));
    return actions['报名']({ session: groupSession(bot) }, '');
  };
  const good = fakeBot();
  assert.equal(await run(good, events), undefined);
  assert.equal(good.calls.filter((c) => c[0] === 'SEND').length, 1);
  assert.equal(await run(fakeBot(), []), 'PICTURE');
  assert.equal(await run(fakeBot({ refuse: true }), events), 'PICTURE');
});

test('buttons under notices', () => {
  const of = (n, o) => noticeKeyboard(n, o)?.content.rows[0].buttons.map((b) => [b.render_data.label, b.action.type, b.action.data]) ?? null;
  assert.deepEqual(of({ kind: 'open', tournament_id: 'w40', event: 'Weekly #40' }), [['报名', 1, 'event:register:w40']]);
  assert.deepEqual(of({ kind: 'checkin', tournament_id: 'w40', event: 'Weekly #40' }, { callback: false }), [['签到', 2, '签到 Weekly #40']]);
  assert.deepEqual(of({ kind: 'confirm', match_id: 7 }), [['确认比分', 1, 'match:confirm:7'], ['有异议', 1, 'match:dispute:7']]);
  assert.equal(of({ kind: 'result', tournament_id: 'w40', match_id: 7 }), null);
});

/** One round of the notice loop with the official bot first; what each bot sent. */
async function round(official, notice, { online = true, poster = null } = {}) {
  const drawn = [];
  const cards = {
    ladderChallenge: async (c, now, button) => { drawn.push(button || 'commands'); return png(2, 2); },
    final: async () => png(4, 4),
  };
  const community = [];
  const marked = [];
  const first = poster || createOfficialPoster({ getBot: () => official, group: 'GROUP', cards, logger: quiet, fetchImpl });
  await deliverOnce({
    site: { notices: async () => [notice], markSent: async (ids) => marked.push(...ids) },
    getBot: () => (online ? { sendMessage: async (g, m) => community.push(m) } : null), groupId: '1',
    h: { image: () => 'PICTURE', at: (id) => `@${id}` }, logger: quiet, pause: async () => {}, cards, first,
  });
  return { community: community.length, marked, drawn };
}
const sentBy = (bot) => bot.calls.filter((c) => c[0] === 'SEND').map((c) => c[2]);

test('a challenge from Discord: the official bot with the button, else its text, else the community bot', async () => {
  const notice = { id: 5, kind: 'ladder_challenge', text: 't', data: { ...challenge, from: 'discord' } };
  const good = fakeBot();
  assert.deepEqual(await round(good, notice), { community: 0, marked: [5], drawn: ['tap'] });
  const [sent] = sentBy(good);
  assert.equal(good.calls.find((c) => c[0] === 'SEND')[1], 'GROUP');
  assert.deepEqual([sent.msg_type, sent.msg_id, sent.markdown.content], [2, undefined, '![卡片 #1px #1px](qqbot-media://image/v1/tok)']);
  assert.deepEqual(await round(fakeBot({ refuse: true }), notice), { community: 1, marked: [5], drawn: ['tap', 'commands'] });
  assert.deepEqual(await round(null, notice), { community: 1, marked: [5], drawn: ['commands'] });
  // No community bot: what the official bot cannot send stays queued.
  assert.deepEqual((await round(fakeBot({ refuse: true }), notice, { online: false })).marked, []);
});

test('other notices: @s by openid, names kept from becoming tags or Markdown, plain text without either', async () => {
  const bot = fakeBot();
  assert.deepEqual((await round(bot, { id: 6, kind: 'confirm', match_id: 7, text: '【W】请确认：_A_ 2 : 1 <qqbot-at-user id="x" />\n第二行', mentions: ['10001'], mention_openids: ['OB', 'OC'] }, { online: false })).marked, [6]);
  const [rich] = sentBy(bot);
  assert.equal(rich.markdown.content, '<qqbot-at-user id="OB" /> <qqbot-at-user id="OC" />\n\n【W】请确认：\\_A\\_ 2 : 1 ＜qqbot-at-user id="x" />\n\n第二行');
  assert.equal(rich.keyboard.content.rows[0].buttons.length, 2);
  assert.equal(markdownOf('# a\n- b'), '\\# a\n\n\\- b');
  const plain = fakeBot();
  await round(plain, { id: 7, kind: 'result', text: '赛果 _A_' });
  assert.deepEqual(sentBy(plain), [{ msg_type: 0, content: '赛果 _A_' }]);
  const final = fakeBot();
  await round(final, { id: 8, kind: 'final', text: '结束', data: { rows: [1] } });
  assert.match(sentBy(final)[0].markdown.content, /^结束\n\n!\[卡片 #2px #2px\]/);
});

test('sign-up, check-in and confirm notices are cards: the @s above, the button named on the card, the commands without buttons', async () => {
  const words = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : Array.isArray(n) ? n.map(words).join(' ') : words(n.props?.children));
  const event = { event: 'Weekly #42', scheduled_time: '2026-12-26T20:00', capacity: 16, checkin: true, player_count: 9, checked_in: 2, game_mode: 'rb' };
  const score = { event: 'Weekly #42', a: 'Alice', b: 'Bob', s1: 2, s2: 1, by: 'Alice' };
  assert.match(words(openCard(event, undefined, undefined, 'tap')), /WEEKLY|Weekly #42.*12\/26 周六 20:00.*16.*点下方「报名」按钮/);
  assert.match(words(checkinCard(event, undefined, undefined, 'fill')), /2 \/ 9.*点下方「签到」按钮，再点发送/);
  assert.match(words(confirmCard(score, undefined, undefined, 'tap')), /Alice.*2.*:.*1.*Bob.*点「确认比分」/);
  assert.match(words(confirmCard(score)), /发送 确认 发送 有异议/);
  const bot = fakeBot();
  const drawn = [];
  const cards = { noticeCheckin: async (d, now, button) => { drawn.push([d, button]); return png(4, 4); } };
  const post = createOfficialPoster({ getBot: () => bot, group: 'G', cards, logger: quiet, fetchImpl });
  assert.equal(await post({ id: 1, kind: 'checkin', tournament_id: 'w42', text: 't', data: event, mention_openids: ['OB'] }), true);
  assert.deepEqual(drawn, [[event, 'tap']]);
  assert.match(sentBy(bot)[0].markdown.content, /^<qqbot-at-user id="OB" \/>\n\n!\[卡片/);
});

test('refusals: Markdown refused goes as text, not allowed to speak pauses, a bad notice is left alone', async () => {
  let t = 0;
  const make = (answer) => {
    const bot = fakeBot();
    bot.internal.sendMessage = async (g, data) => { bot.calls.push(['SEND', g, data]); const code = answer(data); if (code) throw Object.assign(new Error('no'), { response: { status: 400, data: { code, message: 'x' } } }); };
    return [bot, createOfficialPoster({ getBot: () => bot, group: 'G', logger: quiet, now: () => t, fetchImpl })];
  };
  const notice = { id: 9, kind: 'confirm', match_id: 7, text: 'hi', mention_openids: ['OB'] };
  const [md, mdPost] = make((d) => (d.msg_type === 2 ? 40034127 : 0));
  assert.equal(await mdPost(notice), true);
  assert.deepEqual(sentBy(md).map((d) => d.msg_type), [2, 0]);
  const [off, offPost] = make(() => 40034105);
  assert.deepEqual([await offPost(notice), await offPost(notice), sentBy(off).length], [false, false, 1]);
  t = 10 * 60_000;
  await offPost(notice);
  assert.equal(sentBy(off).length, 2);
  const [bad, badPost] = make((d) => (d.content === 'bad' ? 1 : 0));
  for (let i = 0; i < 5; i += 1) assert.equal(await badPost({ id: 1, kind: 'x', text: 'bad' }), false);
  assert.equal(sentBy(bad).length, 3);
  assert.equal(await badPost({ id: 2, kind: 'x', text: 'ok' }), true);
});

test('several groups: each with its own @s, one group\'s refusal leaves the others alone, nothing twice', async () => {
  const bot = fakeBot();
  let mainRefuses = true;
  bot.internal.sendMessage = async (g, data) => {
    if ((g === 'MAIN' && mainRefuses) || g === 'SHUT') throw Object.assign(new Error('no'), { response: { status: 400, data: { code: g === 'SHUT' ? 40034105 : 1 } } });
    bot.calls.push(['SEND', g, data]);
  };
  const post = createGroupsPoster({ getBot: () => bot, groups: ['MAIN', 'SHUT', 'B'], logger: quiet, fetchImpl });
  const notice = { id: 1, kind: 'ready', text: 'hi', mention_openids: ['X', 'Y'], mention_groups: { X: { B: 'XB' }, Y: { MAIN: 'YM' } } };
  const sent = () => bot.calls.filter((c) => c[0] === 'SEND').map((c) => [c[1], (c[2].markdown?.content || c[2].content).match(/id="\w+"/g)]);
  assert.equal(await post(notice), false, 'the main group still waits');
  assert.deepEqual(sent(), [['B', ['id="XB"']]]);
  mainRefuses = false;
  assert.equal(await post(notice), true);
  assert.deepEqual(sent().slice(1), [['MAIN', ['id="X"', 'id="YM"']]]);
  assert.equal(await post({ id: 2, kind: 'admin', text: 'x' }), true);
  assert.equal(sent().length, 3, 'admin alerts: the main group only');
});
