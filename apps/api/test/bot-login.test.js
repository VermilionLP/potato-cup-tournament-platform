import test from 'node:test';
import assert from 'node:assert/strict';
import { LOGIN_MESSAGES, claimProblem, cleanPlayerId, cleanProfile, contactFill, platformOf } from '../lib/bot-login.js';
import { hashPlayerKey, keyState } from '../lib/player-key.js';

test('sign-in: which bot an openid came from', () => {
  assert.equal(platformOf('discord-123456789012345678'), 'discord');
  assert.equal(platformOf('E3A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5'), 'qq');
});

test('sign-in: the player ID typed at first sign-in', () => {
  assert.equal(cleanPlayerId('  Vermilion '), 'Vermilion');
  assert.equal(cleanPlayerId(''), null);
  assert.equal(cleanPlayerId('a\nb'), null);
  assert.equal(cleanPlayerId('x'.repeat(41)), null);
});

test('sign-in: only a valid Discord user name is kept from the bot', () => {
  assert.deepEqual(cleanProfile({ username: 'vermilion_lp', name: 'Vermilion' }), { username: 'vermilion_lp', name: 'Vermilion' });
  assert.deepEqual(cleanProfile({ username: 'has space' }), {});
});

test('sign-in: a Discord user name becomes the contact only when there is none', () => {
  assert.equal(contactFill({ qq: '', discord: '' }, { username: 'bob' }, 'discord'), 'bob');
  assert.equal(contactFill({ qq: '12345', discord: '' }, { username: 'bob' }, 'discord'), null);
  assert.equal(contactFill({ qq: '', discord: '' }, {}, 'qq'), null);
});

test('sign-in: an ID someone signed in with needs their key', () => {
  assert.equal(claimProblem({ state: { bound: false, ok: true }, bound: false }), '');
  assert.equal(claimProblem({ state: { bound: true, ok: false }, bound: false }), LOGIN_MESSAGES.taken);
  assert.equal(claimProblem({ state: { bound: true, ok: true }, bound: true }), '');
  assert.equal(claimProblem({ state: { bound: false, ok: true }, bound: true }), LOGIN_MESSAGES.taken);
});

test('keys: a device key or any QQ / Discord sign-in key opens the ID', async () => {
  const device = { p1: hashPlayerKey('dev') };
  const sessions = { p1: [hashPlayerKey('s1'), hashPlayerKey('s2')], p2: [hashPlayerKey('s3')] };
  const db = {
    query: async (sql, [id]) => (/player_sessions/.test(sql)
      ? { rows: (sessions[id] || []).map((key_hash) => ({ key_hash })) }
      : { rows: device[id] ? [{ key_hash: device[id] }] : [] }),
  };
  assert.deepEqual(await keyState(db, 'p1', 'dev'), { bound: true, ok: true });
  assert.deepEqual(await keyState(db, 'p1', 's2'), { bound: true, ok: true });
  assert.deepEqual(await keyState(db, 'p1', 'nope'), { bound: true, ok: false });
  assert.deepEqual(await keyState(db, 'p2', ''), { bound: true, ok: false });
  assert.deepEqual(await keyState(db, 'p2', 's3'), { bound: true, ok: true });
  assert.deepEqual(await keyState(db, 'p3', ''), { bound: false, ok: true });
});
