import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandLine, createChannelLog, who } from '../src/discord/log.js';

const quiet = { log() {}, warn() {} };
const at = () => new Date('2026-12-19T12:00:05Z');

test('log lines are batched into one message, never @ anyone, Beijing time', async () => {
  const sent = [];
  const log = createChannelLog({
    getBot: () => ({}), channel: '42', logger: quiet, now: at, flushMs: 60_000,
    send: async (bot, ch, payload) => sent.push({ ch, payload }),
  });
  log.info('<@1> /help');
  log.warn('posting #3 failed');
  await log.flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].ch, '42');
  assert.deepEqual(sent[0].payload.allowed_mentions, { parse: [] });
  assert.equal(sent[0].payload.content, '`20:00:05` ▫️ <@1> /help\n`20:00:05` ⚠️ posting #3 failed');
});

test('long logs split under 2000 characters; no channel means console only', async () => {
  const sent = [];
  const log = createChannelLog({
    getBot: () => ({}), channel: '42', logger: quiet, now: at, flushMs: 60_000,
    send: async (bot, ch, payload) => sent.push(payload.content),
  });
  for (let i = 0; i < 30; i += 1) log.info('x'.repeat(100));
  await log.flush();
  assert.ok(sent.length >= 2);
  assert.ok(sent.every((t) => t.length <= 2000));

  const none = [];
  const off = createChannelLog({ getBot: () => ({}), channel: null, logger: quiet, send: async () => none.push(1) });
  off.info('hi');
  await off.flush();
  assert.equal(none.length, 0);
});

test('lines wait while the bot is offline', async () => {
  const sent = [];
  let bot = null;
  const log = createChannelLog({
    getBot: () => bot, channel: '42', logger: quiet, now: at, flushMs: 60_000,
    send: async (b, ch, payload) => sent.push(payload.content),
  });
  log.info('started');
  await log.flush();
  assert.equal(sent.length, 0);
  bot = {};
  await log.flush();
  assert.equal(sent.length, 1);
  await log.flush(); // nothing left
  assert.equal(sent.length, 1);
});

test('command line and who', () => {
  assert.equal(commandLine('report', ['2:1']), '/report 2:1');
  assert.equal(commandLine('stats', [undefined]), '/stats');
  assert.equal(who({ userId: '99' }), '<@99>');
});
