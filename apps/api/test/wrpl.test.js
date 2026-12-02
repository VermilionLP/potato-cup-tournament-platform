import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decodeBlk, eventPackets, isReplay, parseReplay, readPackets, readReplayHeader, replayRanges, serverReplayId, serverReplayUrl,
  streamCompression, streamEvents, streamStart, summaryFromParts, writePackets, ReplayError,
} from '@potato-cup/shared/wrpl.js';
import { zstdCompressSync, zstdDecompressSync, deflateSync } from 'node:zlib';
import { buildReplay, clientResults, encodeBlk, killStream, serverResults } from './helpers/wrpl-writer.js';

// Made-up players; the layout is the one real client and server replays have.
const players = [
  { id: 1001, name: 'Alpha', clan: '[POT]', team: 1, kills: 3, groundKills: 1, deaths: 1, assists: 2, score: 1500, captureZone: 1, crafts: ['f8f1b', 'us_m18_hellcat'] },
  { id: 1002, name: 'Bravo', team: 1, kills: 0, deaths: 2, score: 300, crafts: ['p-51d-30_usaaf_korea'] },
  { id: 2001, name: '土豆', team: 2, kills: 1, aiKills: 4, aiGroundKills: 1, deaths: 3, score: 900, country: 'country_germany', crafts: ['bf-109e-1'] },
];
const settings = { level: 'levels/avg_egypt_sinai.bin', type: 'domination', environment: 'Day', weather: 'clear', mission: [{ difficulty: 'realistic' }, { difficulty: 'hardcore' }] };

test('BLK: values, nested blocks, repeated blocks as lists, longs', () => {
  const blk = decodeBlk(encodeBlk({ a: 1, f: 1.5, s: 'hi', b: true, big: 2 ** 40, inner: { x: 'y', deep: { z: -3 } }, item: [{ n: 1 }, { n: 2 }] }));
  assert.deepEqual(blk, { a: 1, f: 1.5, s: 'hi', b: true, big: 2 ** 40, inner: { x: 'y', deep: { z: -3 } }, item: [{ n: 1 }, { n: 2 }] });
  assert.throws(() => decodeBlk(Uint8Array.from([0x02, 1, 0, 0, 0])), (e) => e instanceof ReplayError && e.code === 'ZSTD');
  assert.throws(() => decodeBlk(Uint8Array.from([0x07])), ReplayError);
  assert.throws(() => decodeBlk(Uint8Array.from([0x01, 5, 0x80])), ReplayError);
});

test('a client replay: map, mission, players, vehicles and who won', () => {
  const file = buildReplay({ settings, results: clientResults({ status: 'fail', author: { id: 1001, name: '[POT] Alpha' }, players }) });
  assert.ok(isReplay(file));
  const s = parseReplay(file);
  assert.equal(s.kind, 'client');
  assert.equal(s.sessionId, '4a65b2a003348be');
  assert.equal(s.level, 'avg_egypt_sinai');
  assert.equal(s.mission, 'test_mission');
  assert.equal(s.gameType, 'domination');
  assert.equal(s.duration, 570);
  assert.deepEqual(s.author, { id: '1001', name: '[POT] Alpha', team: 1 });
  assert.equal(s.outcome, 'loss');
  assert.equal(s.winner, 2);
  assert.deepEqual(s.teams.map((t) => t.team), [1, 2]);
  const [alpha, bravo] = s.teams[0].players;
  assert.equal(alpha.name, 'Alpha');
  assert.equal(bravo.name, 'Bravo');
  assert.equal(alpha.clan, '[POT]');
  assert.equal(alpha.airKills, 3);
  assert.equal(alpha.captures, 1);
  assert.deepEqual(alpha.vehicles, [{ unit: 'f8f1b', type: 'fighter', main: true }, { unit: 'us_m18_hellcat', type: 'fighter', main: false }]);
  assert.equal(s.teams[0].totals.kills, 4);
  const potato = s.teams[1].players[0];
  assert.equal(potato.name, '土豆');
  assert.equal(potato.aiKills, 5);
  assert.equal(potato.country, 'germany');
});

test('a won client replay names the recording player\'s team', () => {
  const s = parseReplay(buildReplay({ settings, results: clientResults({ status: 'success', author: { id: 2001, name: '土豆' }, players }) }));
  assert.equal(s.outcome, 'win');
  assert.equal(s.winner, 2);
});

test('a server replay: results from the last part, no winner claimed', () => {
  const s = parseReplay(buildReplay({ results: serverResults({ players }) }));
  assert.equal(s.kind, 'server');
  assert.equal(s.author, null);
  assert.equal(s.winner, null);
  assert.equal(s.teams[1].players[0].vehicles[0].unit, 'bf-109e-1');
  const mid = parseReplay(buildReplay({}));
  assert.equal(mid.hasResults, false);
  assert.deepEqual(mid.teams, []);
});

test('only the needed bytes: header, settings and the results tail', () => {
  const file = buildReplay({ settings, results: clientResults({ author: { id: 1001, name: 'Alpha' }, players }), streamBytes: 5000 });
  const header = readReplayHeader(file.subarray(0, 1224));
  const r = replayRanges(header, file.length);
  assert.deepEqual(r.header, [0, 1224]);
  assert.deepEqual(r.settings, [1224, 1224 + 10 + header.settingsSize], 'the settings with the bytes before them (2 or 10)');
  assert.equal(r.results[1], file.length);
  const s = summaryFromParts(header, { settings: file.subarray(...r.settings), results: file.subarray(r.results[0]) });
  assert.deepEqual(s, parseReplay(file));
});

test('not a replay, or cut short', () => {
  assert.throws(() => readReplayHeader(new Uint8Array(2000)), (e) => e.code === 'NOT_REPLAY');
  assert.throws(() => readReplayHeader(Uint8Array.from([0xe5, 0xac, 0, 0x10])), (e) => e.code === 'TRUNCATED');
});

test('server replay ids from what people paste', () => {
  assert.equal(serverReplayId('4a65b2a003348be'), '4a65b2a003348be');
  assert.equal(serverReplayId('  0x4A65B2A003348BE '), '4a65b2a003348be');
  assert.equal(serverReplayId('https://wt-replays-cdnnow.cdn.gaijin.net/04a65b2a003348be/0003.wrpl'), '4a65b2a003348be');
  assert.equal(serverReplayId(BigInt('0x4a65b2a003348be').toString()), '4a65b2a003348be');
  assert.equal(serverReplayId('https://warthunder.com/en/tournament/replay/' + BigInt('0x4a65b2a003348be').toString()), '4a65b2a003348be');
  assert.equal(serverReplayId('hello'), null);
  assert.equal(serverReplayId(''), null);
  assert.equal(serverReplayUrl('4a65b2a003348be', 2), 'https://wt-replays-cdnnow.cdn.gaijin.net/04a65b2a003348be/0002.wrpl');
});

// A custom 1v1 as a 2026 client writes it: no status, no vehicles in the
// results, a spectator; the kills only in the packet stream.
const duel = [
  { id: 42001, name: 'Alpha', team: 1, kills: 1, deaths: 2, score: 800 },
  { id: 42002, name: 'Bravo', team: 2, kills: 2, deaths: 1, score: 1200 },
  { id: 42003, name: 'Watcher', team: 2 },
];
const duelKills = [
  { time: 104.11, killer: 4, victim: 3, team: 1, vehicle: 'f_15j_kai', weapon: 'us_aim_120a_default', killerId: 42001 },
  { time: 104.48, killer: 3, victim: 4, team: 2, vehicle: 'f_15j_kai', weapon: 'jp_aam4', killerId: 42002 },
  { time: 228.67, killer: 3, victim: 4, team: 2, vehicle: 'f_15j_kai', weapon: 'ap_i_t', killerId: 42002 },
  { time: 478.78, killer: null, victim: 4, team: 2, vehicle: 'f_15j_kai', weapon: 'us_aim_120a' },
];
const duelResults = () => {
  const r = clientResults({ author: { id: 42003, name: 'Watcher' }, players: duel });
  delete r.status;
  delete r.uiScriptsData;
  return r;
};

test('packets: framing round trip, times, the kill packets kept', () => {
  const stream = killStream(duelKills);
  const seen = [];
  readPackets(stream, (p) => seen.push(p));
  assert.equal(seen[0].type, 1);
  assert.equal(seen.filter((p) => p.type === 4).length, 1 + duelKills.length + 3);
  const again = [];
  readPackets(writePackets(seen), (p) => again.push(p));
  assert.deepEqual(again.map((p) => [p.type, p.time.toFixed(3), p.data.length]), seen.map((p) => [p.type, p.time.toFixed(3), p.data.length]));
  const kept = eventPackets(stream);
  assert.ok(kept.length < stream.length);
  assert.deepEqual(streamEvents(kept).kills, streamEvents(stream).kills);
  assert.deepEqual(streamEvents(stream).kills.map((k) => [k.time, k.killer, k.victim, k.weapon]), duelKills.map((k) => [k.time, k.killer, k.victim, k.weapon]));
  // a cut-off stream stops cleanly
  assert.doesNotThrow(() => readPackets(stream.subarray(0, 37), () => {}));
});

test('a 2026 replay: settings after 10 bytes, ZSTD stream, kill timeline with names', () => {
  const stream = killStream(duelKills);
  const file = buildReplay({ settings, results: duelResults(), gap: 10, stream: zstdCompressSync(stream), header: { version: 101421 } });
  const header = readReplayHeader(file);
  const r = replayRanges(header, file.length);
  const start = streamStart(header, file.subarray(...r.settings));
  const raw = file.subarray(start, header.resultsOffset);
  assert.equal(streamCompression(raw), 'zstd');
  assert.equal(streamCompression(deflateSync(stream)), 'zlib');
  const events = eventPackets(zstdDecompressSync(raw));
  const s = summaryFromParts(header, { settings: file.subarray(...r.settings), results: file.subarray(r.results[0]), events });
  assert.equal(s.gameType, 'domination', 'settings found after the longer gap');
  assert.equal(s.winner, null);
  assert.deepEqual(s.kills.map((k) => [k.time, k.killer?.name ?? null, k.victim?.name, k.weapon, k.team]), [
    [104.11, 'Alpha', 'Bravo', 'us_aim_120a_default', 1],
    [104.48, 'Bravo', 'Alpha', 'jp_aam4', 2],
    [228.67, 'Bravo', 'Alpha', 'ap_i_t', 2],
    [478.78, null, 'Alpha', 'us_aim_120a', 2],
  ]);
  const alpha = s.teams.flatMap((t) => t.players).find((p) => p.name === 'Alpha');
  assert.deepEqual(alpha.vehicles, [{ unit: 'f_15j_kai', type: null, main: false }], 'vehicles from the kills when the results have none');
  // The old layout (2 bytes) still reads, and so do settings sent from the BLK itself.
  const old = buildReplay({ settings, results: duelResults() });
  const oh = readReplayHeader(old);
  assert.equal(summaryFromParts(oh, { settings: old.subarray(...replayRanges(oh, old.length).settings) }).gameType, 'domination');
  assert.equal(summaryFromParts(oh, { settings: old.subarray(1226, 1226 + oh.settingsSize) }).gameType, 'domination');
  assert.equal(streamStart(oh, old.subarray(1224, 1224 + oh.settingsSize + 10)), 1226 + oh.settingsSize);
});

test('kills without reward packets: slots named by kill counts', () => {
  const kills = duelKills.map(({ killerId, ...k }) => k);
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: killStream(kills) });
  assert.deepEqual(s.kills.map((k) => [k.killer?.name ?? null, k.victim?.name]), [['Alpha', 'Bravo'], ['Bravo', 'Alpha'], ['Bravo', 'Alpha'], [null, 'Alpha']]);
  // unreadable event bytes leave the timeline out
  assert.equal(summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: Uint8Array.from([0xff, 1, 2]) }).kills, undefined);
});
