import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import {
  QQ_INTERACTION, RETRY_MS, acceptKeyboard, acceptedId, createButtonSender, createChallengePoster, guardInteractions, hearsClicks, pngSize, tapFilter,
} from '../src/qq-buttons.js';
import { registerCommands } from '../src/commands.js';
import { deliverOnce } from '../src/notices.js';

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
  assert.equal(acceptedId(button(challenge).action.data), '12');
  const typed = button({ ...challenge, kind: 'practice' }, { callback: false });
  assert.deepEqual([typed.render_data.label, typed.action.type, typed.action.data], ['加入练习', 2, '接受 12']);
  assert.equal(acceptedId('ladder:cancel:12'), null);
  assert.equal(acceptedId(undefined), null);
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
  const pictures = { cards: { ladderChallenge: async (c, now, button) => { drawn.push(button || 'commands'); return png(2, 2); } }, h: { image: () => 'PICTURE' } };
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

test('a challenge from Discord: the official bot with the button, else the community bot', async () => {
  const run = async (official, notice, online = true) => {
    notice ||= { id: 5, kind: 'ladder_challenge', text: 't', data: { ...challenge, from: 'discord' } };
    const drawn = [];
    const cards = { ladderChallenge: async (c, now, button) => { drawn.push(button || 'commands'); return png(2, 2); } };
    const community = [];
    const marked = [];
    const first = createChallengePoster({ getBot: () => official, group: 'GROUP', cards, logger: quiet, buttons: createButtonSender({ logger: quiet, fetchImpl }) });
    await deliverOnce({
      site: { notices: async () => [notice], markSent: async (ids) => marked.push(...ids) },
      getBot: () => (online ? { sendMessage: async (g, m) => community.push(m) } : null), groupId: '1',
      h: { image: () => 'PICTURE' }, logger: quiet, pause: async () => {}, cards, first,
    });
    return { community: community.length, marked, drawn };
  };
  const good = fakeBot();
  assert.deepEqual(await run(good), { community: 0, marked: [5], drawn: ['tap'] });
  const [, group, sent] = good.calls.find((c) => c[0] === 'SEND');
  assert.equal(group, 'GROUP');
  assert.deepEqual([sent.msg_id, sent.msg_seq], [undefined, undefined]);
  assert.deepEqual(await run(fakeBot({ refuse: true })), { community: 1, marked: [5], drawn: ['tap', 'commands'] });
  assert.deepEqual(await run(null), { community: 1, marked: [5], drawn: ['commands'] });
  // NapCat down: the official bot still posts it; what it cannot send stays queued.
  assert.deepEqual(await run(fakeBot(), null, false), { community: 0, marked: [5], drawn: ['tap'] });
  assert.deepEqual((await run(fakeBot({ refuse: true }), null, false)).marked, []);
  assert.deepEqual((await run(fakeBot(), { id: 6, kind: 'open', text: 't' }, false)).marked, []);
  const other = fakeBot();
  assert.equal((await run(other, { id: 6, kind: 'open', text: 't' })).community, 1);
  assert.equal(other.calls.length, 0);
});
