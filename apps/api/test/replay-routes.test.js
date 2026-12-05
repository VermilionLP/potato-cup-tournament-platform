import assert from 'node:assert/strict';
import { test } from 'node:test';
import replayRoutes, { summaryOfParts } from '../routes/replays.js';
import { createServerReplays } from '../lib/server-replays.js';
import { buildRoutes, fakeDb } from './helpers/route-harness.js';
import { buildReplay, clientResults, killStream, serverResults } from './helpers/wrpl-writer.js';
import { readReplayHeader, replayRanges } from '@potato-cup/shared/wrpl.js';

const players = [
  { id: 11, name: 'Alpha', team: 1, kills: 2, score: 800, crafts: ['f_15e'] },
  { id: 22, name: 'Bravo', team: 2, kills: 1, deaths: 2, score: 300, crafts: ['su_27sm'] },
];
const b64 = (u8) => Buffer.from(u8).toString('base64');

/** The parts the browser sends: header, settings, results. */
function partsOf(file) {
  const r = replayRanges(readReplayHeader(file), file.length);
  return { header: b64(file.subarray(0, 1224)), settings: r.settings ? b64(file.subarray(...r.settings)) : null, results: r.results ? b64(file.subarray(r.results[0])) : null };
}

test('a client replay is summarised from the parts the browser sends', () => {
  const file = buildReplay({ settings: { type: 'domination' }, results: clientResults({ status: 'success', author: { id: 11, name: 'Alpha' }, players }) });
  const s = summaryOfParts(partsOf(file));
  assert.equal(s.kind, 'client');
  assert.equal(s.winner, 1);
  assert.deepEqual(s.teams.map((t) => t.players.map((p) => p.name)), [['Alpha'], ['Bravo']]);
  assert.throws(() => summaryOfParts({ header: b64(file.subarray(0, 100)) }), /文件头不完整/);
  assert.throws(() => summaryOfParts(partsOf(buildReplay({}))), /没有结算数据/);
  assert.throws(() => summaryOfParts({ header: '<script>' }), /格式不对/);
  // The kill packets the page picked out of the stream: read again here.
  const events = killStream([{ time: 61.5, killer: 7, victim: 9, team: 1, vehicle: 'f_15e', weapon: 'us_aim_9m', killerId: 11 }]);
  const withKills = summaryOfParts({ ...partsOf(file), events: b64(events) });
  assert.deepEqual(withKills.kills.map((k) => [k.time, k.killer.name, k.weapon]), [[61.5, 'Alpha', 'us_aim_9m']]);
  assert.throws(() => summaryOfParts({ ...partsOf(file), events: 'A'.repeat(4 * 1024 * 1024) }), /格式不对/);
});

// A fake CDN with `count` parts; the last has the results. Honors Range.
function fakeCdn(count, { range = true } = {}) {
  const last = buildReplay({ results: serverResults({ players }), streamBytes: 3000 });
  const mid = buildReplay({ streamBytes: 3000 });
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push(`${init.method || 'GET'} ${url}`);
    const m = String(url).match(/\/0([0-9a-f]+)\/(\d{4})\.wrpl$/);
    const part = Number(m?.[2]);
    if (!m || m[1] !== '4a65b2a003348be' || part >= count) return new Response(null, { status: 404 });
    const body = part === count - 1 ? last : mid;
    if (init.method === 'HEAD') return new Response(null, { status: 200 });
    const want = init.headers?.Range?.match(/bytes=(\d+)-(\d*)/);
    if (!range || !want) return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } });
    const slice = body.subarray(Number(want[1]), want[2] ? Number(want[2]) + 1 : body.length);
    return new Response(slice, { status: 206, headers: { 'content-length': String(slice.length) } });
  };
  return { fetch, calls };
}

test('a server replay: the last part is found and only its ends are read', async () => {
  for (const count of [1, 2, 5, 13]) {
    const cdn = fakeCdn(count);
    const replays = createServerReplays({ fetch: cdn.fetch, base: 'https://cdn.test' });
    const s = await replays.summary('4a65b2a003348be');
    assert.equal(s.parts, count);
    assert.equal(s.kind, 'server');
    assert.equal(s.teams.length, 2);
    assert.ok(cdn.calls.filter((c) => c.startsWith('GET')).every((c) => c.endsWith(`${String(count - 1).padStart(4, '0')}.wrpl`)));
    assert.ok(cdn.calls.length <= 2 * Math.log2(count + 1) + 4, `${count} parts: ${cdn.calls.length} requests`);
    const made = cdn.calls.length;
    await replays.summary('4a65b2a003348be');
    assert.equal(cdn.calls.length, made, 'cached');
  }
  const whole = createServerReplays({ fetch: fakeCdn(3, { range: false }).fetch, base: 'https://cdn.test' });
  assert.equal((await whole.summary('4a65b2a003348be')).teams[0].players[0].name, 'Alpha');
  await assert.rejects(createServerReplays({ fetch: fakeCdn(0).fetch, base: 'https://cdn.test' }).summary('4a65b2a003348be'), (e) => e.code === 'REPLAY_NOT_FOUND');
  const down = createServerReplays({ fetch: async () => { throw new Error('offline'); }, base: 'https://cdn.test' });
  await assert.rejects(down.summary('4a65b2a003348be'), (e) => e.code === 'REPLAY_UNREACHABLE');
});

test('attaching: the two players or an admin; removing: the uploader or an admin', async () => {
  const db = fakeDb({ row: { player1_id: 'p1', player2_id: 'p2', match_id: 't1', uploaded_by: 'p1', session_id: 'x', kind: 'client' } });
  const serverReplays = createServerReplays({ fetch: fakeCdn(2).fetch, base: 'https://cdn.test' });
  const { inject } = await buildRoutes([(f) => replayRoutes(f, { serverReplays })], db);
  const file = buildReplay({ results: clientResults({ author: { id: 11, name: 'Alpha' }, players }) });
  const attach = (headers, body) => inject({ method: 'POST', url: '/tournaments/t1/matches/1/replays', headers, body });

  assert.equal((await attach({ 'x-player-id': 'p3' }, { parts: partsOf(file) })).statusCode, 403);
  assert.equal(db.writes.length, 0);
  const ok = await attach({ 'x-player-id': 'p1' }, { parts: partsOf(file), file_name: 'a.wrpl' });
  assert.equal(ok.statusCode, 200, ok.error?.message);
  assert.ok(db.writes.some((w) => w.startsWith('INSERT INTO axsuck.wt_replays')));
  // The match's start and length follow its replays.
  assert.ok(db.writes.includes('UPDATE axsuck.matches SET'));
  assert.ok('timing' in ok.payload.meta);
  const viaServer = await attach({ 'x-player-id': 'p2' }, { server: '4a65b2a003348be' });
  assert.equal(viaServer.statusCode, 200, viaServer.error?.message);
  assert.equal((await attach({ 'x-player-id': 'p2' }, { server: 'nope' })).statusCode, 400);
  assert.equal((await attach({ 'x-player-id': 'p2' }, {})).statusCode, 400);

  const remove = (headers) => inject({ method: 'DELETE', url: '/tournaments/t1/matches/1/replays/5', headers });
  const before = db.writes.length;
  assert.equal((await remove({ 'x-player-id': 'p2' })).statusCode, 403);
  assert.equal(db.writes.length, before);
  const writes = db.writes.length;
  const removed = await remove({ 'x-player-id': 'p1' });
  assert.equal(removed.statusCode, 200);
  assert.deepEqual(db.writes.slice(writes), ['DELETE FROM axsuck.wt_replays', 'UPDATE axsuck.matches SET']);

  // the list says who the match's players are (the replay page marks them)
  const list = await inject({ method: 'GET', url: '/tournaments/t1/matches/1/replays' });
  assert.equal(list.statusCode, 200);
  assert.deepEqual([list.payload.match.player1_id, list.payload.match.player2_id], ['p1', 'p2']);

  const preview = await inject({ method: 'GET', url: '/replays/server/4a65b2a003348be' });
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.payload.data.kind, 'server');
  assert.equal((await inject({ method: 'GET', url: '/replays/server/zzz' })).statusCode, 400);
});
