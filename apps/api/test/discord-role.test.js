import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.BOT_TOKEN ||= 'test-bot-token';
const { queueDiscordRole } = await import('../lib/bot-notices.js');
const { unregisterPlayer } = await import('../lib/registration.js');

function fakeDb({ discord = ['555555555555555555'], other = false } = {}) {
  const inserted = [];
  const db = {
    inserted,
    connect: async () => ({ query: (...a) => db.query(...a), release() {} }),
    query: async (sql, params = []) => {
      if (/FROM axsuck.qq_bindings/.test(sql)) return { rows: discord.map((id) => ({ player_id: params[0][0], openid: `discord-${id}` })) };
      if (/INSERT INTO axsuck.bot_notices/.test(sql)) {
        inserted.push({ sql, params, data: JSON.parse(params[2]) });
        return { rows: [{ id: inserted.length }] };
      }
      if (/JOIN axsuck.tournaments x/.test(sql)) return { rows: other ? [{ '?column?': 1 }] : [] };
      if (/SELECT 1 FROM axsuck.tournament_players WHERE/.test(sql)) return { rows: [{}] };
      if (/FROM axsuck.tournaments/.test(sql)) return { rows: [{ id: 'w1', name: 'Weekly #30', status: 'registration', vehicle_pool: 'prop', seed_mode: 'manual' }] };
      return { rows: [] };
    },
  };
  return db;
}

test('a Discord role notice: Discord only (QQ marked sent), only for players with Discord bound', async () => {
  const db = fakeDb();
  assert.equal(await queueDiscordRole(db, { playerId: 'Alice', eventType: 'prop', event: { id: 'w1', name: 'Weekly #30' } }, {}), 1);
  assert.match(db.inserted[0].sql, /sent_at.*'discord_role'/s);
  assert.deepEqual(db.inserted[0].data, { player_id: 'Alice', event_type: 'prop', event: 'Weekly #30', remove: false });
  assert.deepEqual(db.inserted[0].params[3], ['Alice']);
  const none = fakeDb({ discord: [] });
  assert.equal(await queueDiscordRole(none, { playerId: 'Bob', eventType: 'prop' }, {}), null);
  assert.equal(none.inserted.length, 0);
});

test('withdrawing takes the role back unless another unfinished event of the type has them', async () => {
  const fastify = (db) => ({ db, log: {}, tournamentEvents: { emit() {} }, httpErrors: {} });
  const db = fakeDb();
  assert.equal(await unregisterPlayer(fastify(db), { tournamentId: 'w1', playerId: 'Alice' }), true);
  assert.equal(db.inserted.length, 1);
  assert.equal(db.inserted[0].data.remove, true);
  const still = fakeDb({ other: true });
  await unregisterPlayer(fastify(still), { tournamentId: 'w1', playerId: 'Alice' });
  assert.equal(still.inserted.length, 0);
});
