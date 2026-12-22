import test from 'node:test';
import assert from 'node:assert/strict';
import { LOBBY_BOT_REPORTER } from '@potato-cup/shared/reporters.js';
import { applyReport, settlementOf } from '../lib/match-flow.js';

test('settlementOf: an admin entering a result both reports and settles it', () => {
  assert.deepEqual(settlementOf('admin', 'ref'), { reportedBy: 'admin', settledBy: 'admin', reporterId: 'ref', settlerId: 'ref' });
  assert.deepEqual(settlementOf('system'), { reportedBy: 'system', settledBy: 'system', reporterId: null, settlerId: null });
});

test('settlementOf: a report keeps its reporter, the lobby bot told apart from players', () => {
  assert.deepEqual(settlementOf('player', 'b', { by: 'a' }), { reportedBy: 'player', settledBy: 'player', reporterId: 'a', settlerId: 'b' });
  assert.deepEqual(settlementOf('timer', null, { by: LOBBY_BOT_REPORTER }), {
    reportedBy: 'bot', settledBy: 'timer', reporterId: LOBBY_BOT_REPORTER, settlerId: null,
  });
});

test('applyReport stores the settlement inside the transaction of the result', async () => {
  const calls = [];
  const match = { id: 7, tournament_id: 't', bracket: 'gf', position: 2, player1_id: 'a', player2_id: 'b', winner_id: 'a', status: 'completed' };
  const client = {
    async query(text, params) {
      calls.push([text.trim().split('\n')[0], params]);
      return { rows: /tournaments/.test(text) ? [{ loser_advances: 0 }] : [match], rowCount: 1 };
    },
    release() {},
  };
  await applyReport({ connect: async () => client, query: client.query }, 't', 7, { kind: 'score', by: LOBBY_BOT_REPORTER, score1: 2, score2: 1 }, 'timer');
  const at = (re) => calls.findIndex(([text]) => re.test(text));
  assert.deepEqual(calls[at(/match_settlements/)][1], [7, 'score', 'bot', 'timer', LOBBY_BOT_REPORTER, null]);
  assert.ok(at(/^BEGIN/) < at(/match_settlements/) && at(/match_settlements/) < at(/^COMMIT/));
});
