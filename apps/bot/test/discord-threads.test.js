import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThreads, matchOf, pickThread, threadName } from '../src/discord/threads.js';

const quiet = { info() {}, warn() {}, log() {} };

function fakeBot({ active = [], archived = [], lockFails = false } = {}) {
  const calls = [];
  const http = {
    async get(path) {
      calls.push(['GET', path]);
      if (path === '/channels/100') return { id: '100', guild_id: '9' };
      if (path === '/guilds/9/threads/active') return { threads: active };
      if (path.startsWith('/channels/100/threads/archived/public')) return { threads: archived };
      return null;
    },
    async post(path, body) {
      calls.push(['POST', path, body]);
      return { id: '777' };
    },
    async patch(path, body) {
      calls.push(['PATCH', path, body]);
      if (lockFails && body.locked) throw new Error('Forbidden');
      return {};
    },
  };
  return { http, calls };
}

const site = {
  openMatch: async (id) => ({ match_id: id, a: 'Alice', b: 'Bob', event: 'Weekly #5', banpick: true, discord: [] }),
  banpickBoard: async () => { throw new Error('no board'); },
};

function setup(opts) {
  const bot = fakeBot(opts);
  const sent = [];
  const threads = createThreads({
    site, channel: '100', publicUrl: 'https://x', logger: quiet,
    send: async (b, ch, payload) => { sent.push({ ch, payload }); return { id: `m${sent.length}` }; },
  });
  return { bot, sent, threads };
}

test('names, match of a notice, finding a thread by name', () => {
  assert.equal(threadName({ match_id: 12, a: 'A', b: 'B' }), '#12 · A vs B');
  assert.equal(matchOf({ match_id: 5 }), 5);
  assert.equal(matchOf({ items: [{ match_id: 7 }] }), 7);
  assert.equal(matchOf({ kind: 'open' }), null);
  const list = [{ id: 'a', parent_id: '100', name: '#120 · X vs Y' }, { id: 'b', parent_id: '100', name: '#12 · A vs B' }, { id: 'c', parent_id: '200', name: '#12 · A vs B' }];
  assert.equal(pickThread(list, '100', 12).id, 'b');
  assert.equal(pickThread(list, '100', 1), null);
});

test('a match notice opens a thread from a starter line and goes into it', async () => {
  const { bot, sent, threads } = setup();
  const id = await threads.post(bot, { kind: 'ready', match_id: 12, mentions: ['123456789012345678'], items: [{ a: 'Alice', b: 'Bob', event: 'Weekly #5' }] });
  assert.equal(id, '777');
  assert.equal(sent[0].ch, '100'); // starter in the channel
  assert.match(sent[0].payload.content, /Alice.*Bob/);
  const create = bot.calls.find((c) => c[0] === 'POST');
  assert.equal(create[1], '/channels/100/messages/m1/threads');
  assert.equal(create[2].name, '#12 · Alice vs Bob');
  assert.equal(sent[1].ch, '777'); // the notice in the thread
  assert.match(sent[1].payload.content, /<@123456789012345678>/);
  // The next notice of the match reuses it (no second thread).
  await threads.post(bot, { kind: 'ban', match_id: 12, mentions: [], items: [{}] });
  assert.equal(bot.calls.filter((c) => c[0] === 'POST').length, 1);
  assert.equal(sent.at(-1).ch, '777');
});

test('not for threads: other kinds and played matches', async () => {
  const { bot, threads } = setup();
  assert.equal(await threads.post(bot, { kind: 'result', match_id: 12, items: [{}] }), null);
  assert.equal(await threads.post(bot, { kind: 'open', items: [{}] }), null);
  const gone = createThreads({
    site: { openMatch: async () => { const e = new Error('gone'); e.status = 404; throw e; } },
    channel: '100', logger: quiet, send: async () => ({ id: 'm' }),
  });
  assert.equal(await gone.post(fakeBot(), { kind: 'ready', match_id: 3, items: [{}] }), null);
});

test('the result closes the thread (found by name after a restart): archived and locked', async () => {
  const { bot, sent, threads } = setup({ active: [{ id: '555', parent_id: '100', name: '#12 · Alice vs Bob' }] });
  assert.equal(await threads.close(bot, 12, '300'), true);
  assert.equal(sent[0].ch, '555');
  assert.match(sent[0].payload.content, /<#300>/);
  assert.deepEqual(bot.calls.find((c) => c[0] === 'PATCH'), ['PATCH', '/channels/555', { archived: true, locked: true }]);
  // No thread: nothing to do.
  assert.equal(await setup().threads.close(fakeBot(), 99), false);
  // Without Manage Threads: archived only.
  const s2 = setup({ archived: [{ id: '556', parent_id: '100', name: '#13 · C vs D' }], lockFails: true });
  assert.equal(await s2.threads.close(s2.bot, 13), true);
  assert.deepEqual(s2.bot.calls.filter((c) => c[0] === 'PATCH').at(-1), ['PATCH', '/channels/556', { archived: true }]);
});
