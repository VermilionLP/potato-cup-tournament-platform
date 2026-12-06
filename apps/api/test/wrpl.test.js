import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decodeBlk, eventPackets, isReplay, parseReplay, readPackets, readReplayHeader, replayRanges, serverReplayId, serverReplayUrl,
  readFlight, readWeapons, readCamera, cameraEuler, streamCompression, unpackEuler, streamEvents, streamStart, summaryFromParts, writePackets, ReplayError,
  replayPart, orderReplayParts, joinReplayParts, PART_PROBE, HEADER_SIZE,
} from '@potato-cup/shared/wrpl.js';
import { zstdCompressSync, zstdDecompressSync, deflateSync, inflateSync as inflate } from 'node:zlib';
import { buildReplay, cameraPacket, clientResults, encodeBlk, flightPacket, killStream, serverResults, weaponPacket } from './helpers/wrpl-writer.js';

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

// Two aircraft (slots 3 and 4, as in duelKills) flying for 60 s, 4 packets
// a second; slot 3 respawns far away at 40 s.
const flight = Array.from({ length: 240 }, (_, i) => {
  const t = 30 + i / 4;
  const back = t >= 70 ? 20000 : 0;
  return {
    time: t,
    aircraft: [
      // fires 20 rounds, respawns full at 70 s, fires 5 more
      // and its decoy launchers (after the missiles, as the game lists them) drop 3 and 2 from 50 s, full again at 70 s
      {
        slot: 3,
        pos: [1000 + 200 * (t - 30) + back, 5000 + (t - 30), -50],
        weapons: [2, 0],
        ammo: [t < 70 ? 60 - Math.min(20, Math.floor(t - 30)) : 60 - Math.min(5, Math.floor(t - 70))],
        decoys: t < 70 ? [30 - Math.max(0, Math.min(3, Math.floor(t - 50))), 30 - (t >= 52 ? 2 : 0)] : [30, 30],
      },
      { slot: 4, pos: [-1000 - 200 * (t - 30), 4000, 75.4], ammo: [50] },
    ],
  };
});

test('flight state: positions per slot, paths per player, sent compactly', () => {
  assert.deepEqual(readFlight(flightPacket([{ slot: 7, pos: [1.5, 2, -3] }, { slot: 9, pos: [4, 5, 6], weapons: [3] }])), [
    { slot: 7, pos: [1.5, 2, -3], ammo: [], flaps: 0, airbrake: 0, euler: 0 },
    { slot: 9, pos: [4, 5, 6], ammo: [1], flaps: 0, airbrake: 0, euler: 0 },
  ]);
  assert.throws(() => readFlight(flightPacket([{ slot: 7, pos: [1, 2, 3] }]).subarray(0, 10)), ReplayError);
  // older replays (2026, version 101374): each weapon its rounds alone, no countermeasures byte
  const older = flightPacket([{ slot: 2, pos: [3297, 1497, 2797], ammo: [60, 60, 30, 30] }, { slot: 3, pos: [1, 2, 3], ammo: [60, 60, 30, 30] }], { old: true });
  assert.deepEqual(readFlight(older, true).map((a) => [a.slot, a.ammo, a.pos]), [[2, [60, 60, 30, 30], [3297, 1497, 2797]], [3, [60, 60, 30, 30], [1, 2, 3]]]);
  assert.throws(() => readFlight(older), ReplayError, 'not in the newer layout');
  const oldEvents = streamEvents(writePackets([{ type: 2, time: 1, data: older }, { type: 2, time: 1.25, data: older }]));
  assert.deepEqual(oldEvents.flight.map((f) => [f.time, f.slot, f.ammo.length]), [[1, 2, 4], [1, 3, 4], [1.25, 2, 4], [1.25, 3, 4]], 'the stream finds the older layout');
  // older still (2025, version 101301): no sensors byte either; kills with a 2-byte compressed id
  const oldest = flightPacket([{ slot: 1, pos: [-19975, 1501, 7333], ammo: [55, 55, 10, 10] }], { old: 2 });
  assert.deepEqual(readFlight(oldest, 2).map((a) => [a.slot, a.ammo, a.pos]), [[1, [55, 55, 10, 10], [-19975, 1501, 7333]]]);
  const oldestStream = killStream([{ time: 68.13, killer: 2, victim: 3, team: 1, vehicle: 'j2m2', weapon: 'he_frag_t', shortId: true }], [{ time: 60, aircraft: [{ slot: 1, pos: [-19975, 1501, 7333], ammo: [55, 55, 10, 10] }] }]);
  const oldestEvents = streamEvents(oldestStream);
  assert.deepEqual(oldestEvents.kills.map((k) => [k.killer, k.victim, k.vehicle, k.weapon]), [[2, 3, 'j2m2', 'he_frag_t']]);
  assert.deepEqual(streamEvents(writePackets([{ type: 2, time: 1, data: oldest }])).flight.map((f) => [f.slot, f.pos]), [[1, [-19975, 1501, 7333]]]);

  const hits = [{ time: 40, victim: 4 }, { time: 41, victim: 4 }, { time: 42.5, victim: 3 }, { time: 80, victim: 4 }];
  const stream = killStream(duelKills, flight, hits);
  const kept = eventPackets(stream);
  const flights = [];
  readPackets(kept, (p) => p.type === 0x63 && flights.push(p));
  readPackets(kept, (p) => assert.notEqual(p.type, 2, 'flight packets are sent as what was read of them'));
  assert.equal(flights.filter((p) => p.time < 90).length, 240, 'every sample when they fit');
  assert.ok(flights[1].data.length < 40, `compact: ${flights[1].data.length} bytes for two aircraft`);

  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: kept });
  assert.deepEqual(s.tracks.map((t) => [t.name, t.team]), [['Bravo', 2], ['Alpha', 1]], 'slot 3 is Bravo, 4 is Alpha (from the kills)');
  const bravo = s.tracks[0].points;
  assert.deepEqual(bravo[0], [30, 1000, -50, 5000], '[t, x, z, altitude]');
  assert.equal(bravo.filter((p) => p === null).length, 1, 'a break at the respawn');
  assert.deepEqual(s.tracks[1].points[0], [30, -1000, 75, 4000]);
  assert.deepEqual(s.tracks.map((t) => [t.shots, t.hitsTaken]), [[25, 1], [undefined, 3]], 'rounds fired from the ammo (not the refill), hits by the slot hit');
  assert.deepEqual(s.tracks[0].decoys, { load: [30, 30], drops: [[51, 1], [52, 3], [53, 1]] }, 'decoys apart from the guns, not counted as shots');
  assert.equal(s.tracks[1].decoys, undefined);
  assert.deepEqual(s.tracks[0].stores, { load: 2, left: [[30, 2]] }, 'missiles: the weapons of a round or two after the guns');
  assert.deepEqual(s.tracks[0].rounds.left.slice(0, 3), [[30, 60], [31, 59], [32, 58]], 'gun rounds left as they change');
  assert.equal(s.tracks[0].rounds.load, 60);
  assert.ok(s.tracks[0].rounds.left.some(([t, n]) => t >= 70 && n === 60), 'full again after the respawn');

  // Flight only, no kills: paths by slot, no kill list.
  const only = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: killStream([], flight.slice(0, 8)) });
  assert.equal(only.kills, undefined);
  assert.deepEqual(only.tracks.map((t) => [t.slot, t.team]), [[3, null], [4, null]]);
});

test('flaps and airbrake: read per aircraft, kept at changes, one-sample flickers ignored', () => {
  assert.deepEqual(readFlight(flightPacket([{ slot: 7, pos: [1, 2, 3], flaps: 3, airbrake: 15 }]))[0], { slot: 7, pos: [1, 2, 3], ammo: [], flaps: 3, airbrake: 15, euler: 0 });
  const flight = [];
  for (let t = 30; t <= 60; t += 0.5) {
    const flaps = t >= 40 && t < 50 ? 3 : t === 55 ? 15 : 0; // 55: a one-sample flicker
    flight.push({ time: t, aircraft: [{ slot: 5, pos: [100 * t, 3000, 0], flaps, airbrake: t >= 45 && t < 48 ? 15 : 0 }, { slot: 6, pos: [0, 1000, 100 * t] }] });
  }
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: eventPackets(killStream([], flight)) });
  const five = s.tracks.find((t) => t.slot === 5);
  assert.deepEqual(five.controls, [[30, 0, 0], [40, 3, 0], [45, 3, 15], [48, 3, 0], [50, 0, 0]], 'the time each move began, from the start');
  assert.equal(s.tracks.find((t) => t.slot === 6).controls, undefined, 'nothing moved: no controls');
});

test('weapons in flight: missiles read, kept, and put to who launched them; guns firing', () => {
  assert.deepEqual(readWeapons(weaponPacket([{ id: 7, pos: [100.5, 2000, -300] }])), [{ id: 7, kind: 0, pos: [100.5, 2000, -300] }]);
  const packed = readWeapons(weaponPacket([{ id: 9, kind: 1, pos: [-1234.5, 6000, 777], packed: true }]))[0];
  assert.equal(packed.kind, 1, 'a bomb');
  assert.ok(Math.hypot(packed.pos[0] + 1234.5, packed.pos[1] - 6000, packed.pos[2] - 777) < 0.1, `the packed position: ${packed.pos}`);
  assert.equal(readWeapons(Uint8Array.from([0, 0x02, 0x58, 0x11, 0x22, 1, 2, 3])), null, 'another message');
  assert.deepEqual(readWeapons(weaponPacket([{ id: 7, pos: [1, 2, 3] }]).subarray(0, 12)), [], 'cut short: nothing');

  // slot 4 launches a missile at 40 s (its 2 missiles go to 1: not rounds fired)
  const air = flight.map((f) => ({ ...f, aircraft: f.aircraft.map((a) => (a.slot === 4 ? { ...a, ammo: [50, f.time < 40 ? 2 : 1] } : a)) }));
  const weapons = [];
  for (let t = 40; t < 44; t += 0.02) {
    const list = [{ id: 77, pos: [-3000 - 600 * (t - 40), 4000 + 50 * (t - 40), 75 + 30 * (t - 40) ** 2] }];
    if (t > 42) list.push({ id: 88, pos: [9000, 100, 9000], packed: true }); // far from everyone
    weapons.push({ time: Math.round(t * 100) / 100, list });
  }
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const kept = eventPackets(killStream(duelKills, air, [], weapons));
  let n = 0;
  readPackets(kept, (p) => p.type === 0x65 && n++);
  assert.equal(n, 2, 'one packet a weapon');
  const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: kept });
  assert.equal(s.weapons.length, 2);
  const [missile, far] = s.weapons;
  assert.equal(missile.by.name, 'Alpha', 'launched by slot 4, Alpha');
  assert.equal(missile.kind, 0);
  assert.deepEqual(missile.points[0], [40, -3000, 75, 4000], '[t, x, z, altitude] as tracks');
  assert.ok(missile.points.length > 4 && missile.points.length < 17, `samples every 0.25 s, the straight ones dropped: ${missile.points.length}`);
  assert.equal(far.by, null, 'nobody near where it was first seen');
  const [bravo, alpha] = s.tracks;
  assert.equal(alpha.shots, undefined, 'a missile is not a round fired');
  assert.equal(alpha.firing, undefined);
  assert.deepEqual(bravo.firing, [[30.75, 50], [70.75, 75]], 'when the guns fired (a round a second here)');
});

test('missiles named from the kills: the one that killed, and others made as the same entity', () => {
  const air = [];
  for (let t = 30; t <= 70; t += 0.25) air.push({ time: t, aircraft: [{ slot: 3, pos: [0, 3000, 0] }, { slot: 4, pos: [-5000, 3000, 0] }] });
  const weapons = [];
  // missile 7 (AAM-4 entity) flies from slot 4 into slot 3 by 45 s; 8 (same entity) and 9 (another) miss
  const fly = (id, from, to, z) => {
    for (let t = from; t <= to; t += 0.25) weapons.push({ time: t, list: [{ id, pos: [-5000 + ((t - from) / (to - from)) * 5000, 3000, z] }] });
  };
  fly(7, 40, 45, 0);
  fly(8, 50, 55, 2000);
  fly(9, 60, 65, 2000);
  const made = [{ time: 39.95, entity: [0xec, 0x01, 3] }, { time: 49.95, entity: [0xec, 0x01, 3] }, { time: 59.95, entity: [0xec, 0x01, 2] }];
  const kills = [{ time: 45.1, killer: 4, victim: 3, team: 1, vehicle: 'f_15j_kai', weapon: 'jp_aam4', killerId: 42001 }];
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: eventPackets(killStream(kills, air, [], weapons.sort((a, b) => a.time - b.time), [], made)) });
  assert.deepEqual(s.weapons.map((w) => w.name ?? null), ['jp_aam4', 'jp_aam4', null]);
});

test('attitude: the replay\'s heading, pitch and bank, kept where they move', () => {
  // pack_euler: heading 10 bits << 19 (sign bit 31), pitch 9 bits << 10 (bit 30), bank 10 bits (bit 29)
  const pack = (h, p, b) => (((h < 0 ? 1 : 0) << 31) | ((p < 0 ? 1 : 0) << 30) | ((b < 0 ? 1 : 0) << 29) | (Math.round((Math.abs(h) * 1023) / 180) << 19) | (Math.round((Math.abs(p) * 511) / 90) << 10) | Math.round((Math.abs(b) * 1023) / 180)) >>> 0;
  assert.deepEqual(unpackEuler(pack(-42.6, 10, -120)), [-42.6, 10, -120]);
  assert.deepEqual(unpackEuler(0), [0, 0, 0]);
  const air = [];
  for (let t = 30; t <= 40; t += 0.25) {
    const bank = t < 35 ? 0 : Math.min(60, (t - 35) * 30); // rolls into a 60° bank at 35 s
    air.push({ time: t, aircraft: [{ slot: 5, pos: [100 * t, 3000, 0], euler: pack(-90, 2, bank) }, { slot: 6, pos: [0, 1000, 100 * t] }] });
  }
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: eventPackets(killStream([], air)) });
  const five = s.tracks.find((t) => t.slot === 5).attitude;
  assert.deepEqual(five[0], [30, -90, 2, 0]);
  assert.ok(five.some((a) => a[0] === 32), 'kept every 2 s when nothing moves');
  assert.deepEqual(five[five.length - 1].slice(1), [-90, 2, 60]);
  assert.ok(five.length < 20, `only where it moves: ${five.length}`);
  assert.equal(s.tracks.find((t) => t.slot === 6).attitude, undefined, 'none in the replay: none');
});

// The axes the replay page turns heading, pitch and bank into (nose +x); a camera looks along the nose.
function axesOf([heading, pitch, bank]) {
  const [h, p, b] = [heading, pitch, bank].map((d) => (d * Math.PI) / 180);
  const turn = (v) => {
    let [x, y, z] = v;
    [y, z] = [y * Math.cos(b) - z * Math.sin(b), y * Math.sin(b) + z * Math.cos(b)];
    [x, y] = [x * Math.cos(p) - y * Math.sin(p), x * Math.sin(p) + y * Math.cos(p)];
    [x, z] = [x * Math.cos(h) + z * Math.sin(h), -x * Math.sin(h) + z * Math.cos(h)];
    return [x, y, z];
  };
  return { f: turn([1, 0, 0]), u: turn([0, 1, 0]), z: turn([0, 0, 1]) };
}
// The quaternion turning the camera's x, y, z onto r, u, f (r = u × f).
function quatOf({ f, u }) {
  const r = [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]];
  const m = [[r[0], u[0], f[0]], [r[1], u[1], f[1]], [r[2], u[2], f[2]]];
  const tr = m[0][0] + m[1][1] + m[2][2];
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    return [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, s / 4];
  }
  const i = m[0][0] > m[1][1] && m[0][0] > m[2][2] ? 0 : m[1][1] > m[2][2] ? 1 : 2;
  const [j, k] = [(i + 1) % 3, (i + 2) % 3];
  const s = Math.sqrt(1 + m[i][i] - m[j][j] - m[k][k]) * 2;
  const q = [0, 0, 0, (m[k][j] - m[j][k]) / s];
  q[i] = s / 4;
  q[j] = (m[j][i] + m[i][j]) / s;
  q[k] = (m[k][i] + m[i][k]) / s;
  return q;
}

test('camera: the recording player\'s look, put on their aircraft', () => {
  for (const hpb of [[-42.6, 0, 0], [120, 35, -70], [-170, -60, 150], [10, 5, 0]]) {
    const got = cameraEuler(quatOf(axesOf(hpb)));
    got.forEach((v, i) => assert.ok(Math.abs(v - hpb[i]) < 0.15, `${hpb} → ${got}`));
  }
  const pack = (h) => ((h < 0 ? 1 << 31 : 0) | (Math.round((Math.abs(h) * 1023) / 180) << 19)) >>> 0;
  const air = [];
  const cameras = [];
  for (let t = 30; t <= 40; t += 0.25) air.push({ time: t, aircraft: [{ slot: 5, pos: [0, 3000, 100 * t], euler: pack(-90) }, { slot: 6, pos: [500, 2000, 100 * t], euler: pack(-90) }] });
  const plane = axesOf([-90, 0, 0]);
  for (let t = 30; t <= 40; t += 0.05) {
    const look = t < 35 ? [-90, 0, 0] : [-90 + Math.min(90, (t - 35) * 60), -10, 0]; // looks to the side from 35 s
    const cam = axesOf(look);
    const far = t > 39; // a kill camera somewhere else
    const off = [0, 1, 2].map((k) => (far ? 400 : 1) * (-17 * cam.f[k] + 4 * cam.u[k]));
    const local = [plane.f, plane.u, plane.z].map((a) => a[0] * off[0] + a[1] * off[1] + a[2] * off[2]);
    cameras.push({ time: t, q: quatOf(cam), off, local });
  }
  const one = readCamera(cameraPacket(cameras[0]));
  assert.ok(one && Math.abs(one.local[0] + 17) < 0.01, 'read back');
  assert.equal(readCamera(weaponPacket([{ id: 7, pos: [1, 2, 3] }])), null, 'another message: none');
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const stream = killStream([], air, [], [], cameras);
  for (const events of [eventPackets(stream), stream]) {
    const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events });
    const views = s.tracks.find((t) => t.slot === 5).camera;
    assert.deepEqual(views[0], [30, -90, 0, 0]);
    assert.ok(views.some((v) => v[1] === 0 && v[2] === -10), 'turned to the side');
    assert.ok(views[views.length - 1][0] <= 39, 'the kill camera left out');
    assert.ok(views.length < 60, `only where it turns: ${views.length}`);
    assert.equal(s.tracks.find((t) => t.slot === 6).camera, undefined, 'only the recorder');
  }
});

test('flight slots numbered unlike the kills: matched by who aimed at whom; players\' cameras in a spectator\'s replay', () => {
  const pack = (h) => ((h < 0 ? 1 << 31 : 0) | (Math.round((Math.abs(h) * 1023) / 180) << 19)) >>> 0;
  const air = [];
  const cameras = [];
  for (let t = 30; t <= 75; t += 0.25) {
    air.push({ time: t, aircraft: [
      // flight slot 4 chases flight slot 3, which the kills call slot 3 and 4 the other way round
      { slot: 4, pos: [0, 3000, 100 * t], euler: pack(-90) },
      { slot: 3, pos: [0, 3050, 100 * t + 300], euler: pack(0) },
    ] });
  }
  for (let t = 30; t <= 75; t += 0.1) {
    const back = (f) => f.map((v) => -18 * v);
    cameras.push({ time: t, unit: '81aa01', q: quatOf(axesOf([-90, 0, 0])), off: back([0, 0, 1]), aim: [0, 0, 1] });
    cameras.push({ time: t, unit: t < 60 ? '81bb02' : '82cc03', q: quatOf(axesOf([0, 0, 0])), off: back([1, 0, 0]), aim: [1, 0, 0] });
  }
  const kills = [
    { time: 50, killer: 3, victim: 4, team: 2, vehicle: 'f_15j_kai', weapon: 'ap_i_t', killerId: 42002 },
    { time: 60, killer: 3, victim: 4, team: 2, vehicle: 'f_15j_kai', weapon: 'ap_i_t', killerId: 42002 },
    { time: 70, killer: 4, victim: 3, team: 1, vehicle: 'f_15j_kai', weapon: 'ap_i_t', killerId: 42001 },
  ];
  assert.equal(readCamera(cameraPacket(cameras[0])).unit, '81aa01');
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const stream = killStream(kills, air, [{ time: 55, victim: 4 }], [], cameras);
  for (const events of [eventPackets(stream), stream]) {
    const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events });
    const bravo = s.tracks.find((t) => t.name === 'Bravo');
    const alpha = s.tracks.find((t) => t.name === 'Alpha');
    assert.equal(bravo.points[0][2], 30 * 100, 'Bravo (the killer) flies the chasing aircraft, flight slot 4');
    assert.equal(alpha.points[0][2], 30 * 100 + 300);
    assert.equal(alpha.hitsTaken, 1, 'hits are numbered as the kills');
    assert.deepEqual(bravo.camera[0], [30, -90, 0, 0], 'each player\'s camera on their own aircraft');
    assert.deepEqual(alpha.camera[0], [30, 0, 0, 0]);
    assert.ok(alpha.camera.some((v) => v[0] > 65), 'the camera after the respawn too');
  }
});

test('flight slots unlike the kills, kills no help: the hits say who was in front of whose nose', () => {
  const pack = (h) => ((h < 0 ? 1 << 31 : 0) | (Math.round((Math.abs(h) * 1023) / 180) << 19)) >>> 0;
  const air = [];
  for (let t = 30; t <= 75; t += 0.25) {
    air.push({ time: t, aircraft: [
      // flight slot 4 chases flight slot 3, which the kills call slot 3 and 4 the other way round
      { slot: 4, pos: [0, 3000, 100 * t], euler: pack(-90) },
      { slot: 3, pos: [0, 3050, 100 * t + 300], euler: pack(0) },
    ] });
  }
  // the kills come after the samples (no aiming to vote on), as when a round ends on the first hit
  const kills = [
    { time: 90, killer: 3, victim: 4, team: 2, vehicle: 'f_15j_kai', weapon: 'ap_i_t', killerId: 42002 },
    { time: 95, killer: 4, victim: 3, team: 1, vehicle: 'f_15j_kai', weapon: 'ap_i_t', killerId: 42001 },
  ];
  const hits = [40, 41, 45, 50, 62].map((time) => ({ time, victim: 4 }));
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const stream = killStream(kills, air, hits);
  for (const events of [eventPackets(stream), stream]) {
    const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events });
    const bravo = s.tracks.find((t) => t.name === 'Bravo');
    const alpha = s.tracks.find((t) => t.name === 'Alpha');
    assert.equal(bravo.points[0][2], 30 * 100, 'Bravo flies the chasing aircraft, flight slot 4');
    assert.equal(alpha.points[0][2], 30 * 100 + 300, 'Alpha, hit 5 times, the one in front');
    assert.equal(alpha.hitsTaken, 5);
  }
});

test('flight paths: a shot-down aircraft falling is left out up to its respawn', () => {
  const flight = [];
  for (let t = 30; t <= 60; t += 0.5) {
    if (t > 45 && t < 52) continue; // gone after the wreck, back at 52
    const pos = t < 40 ? [100 * (t - 30), 3000, 0] : t <= 45 ? [1000, 3000 - 200 * (t - 40), 50] : [9000 + 100 * (t - 52), 2000, 2000];
    flight.push({ time: t, aircraft: [{ slot: 5, pos }, { slot: 6, pos: [0, 1000 + (t - 30) * 10, 5000] }] });
  }
  const kills = [{ time: 40.2, killer: 6, victim: 5, team: 1, vehicle: 'yak-3', weapon: 'frag_i_t' }];
  const file = buildReplay({ results: duelResults() });
  const header = readReplayHeader(file);
  const s = summaryFromParts(header, { results: file.subarray(header.resultsOffset), events: eventPackets(killStream(kills, flight)) });
  const five = s.tracks.find((t) => t.slot === 5 || t.points.some((p) => p && p[1] === 9000)).points;
  const breaks = five.flatMap((p, i) => (p === null ? [i] : []));
  assert.equal(breaks.length, 1);
  assert.ok(five[breaks[0] - 1][0] <= 40.5, `the first piece ends at the kill: ${five[breaks[0] - 1]}`);
  assert.equal(five[breaks[0] + 1][0], 52, 'the next starts at the respawn');
  assert.ok(five.length < 40, `straight flight keeps few points: ${five.length}`);
});

test('server replay parts: found, put in order and joined into one file', () => {
  // three parts of one battle, the stream cut between them, results only in the last
  const piece = (from) => writePackets([0, 1, 2].map((i) => ({ type: 4, time: from + i * 20, data: Uint8Array.from([0, 2, 0x58, 0x2d, from, i]) })));
  const part = (n, last, pack = zstdCompressSync, sessionId = 0x39c496a800245d03n) => {
    const b = buildReplay({ gap: 10, stream: pack(piece(n * 60)), header: { sessionId, version: 101421 }, results: last ? serverResults({ players }) : null });
    b[740] = n;
    return b;
  };
  const files = { '0002.wrpl': part(2, true), '0000.wrpl': part(0, false), '0001.wrpl': part(1, false) };
  const list = Object.entries(files).map(([name, b]) => ({ name, bytes: b, info: replayPart(b.subarray(0, HEADER_SIZE + PART_PROBE), b.length) }));
  assert.equal(list[1].info.streamStart, 1234, 'after the 10-byte gap');
  assert.equal(list[1].info.compression, 'zstd');
  assert.equal(list[1].info.resultsStart, null);
  assert.ok(list[0].info.resultsStart > 1234);

  const { parts, warnings } = orderReplayParts(list);
  assert.deepEqual(parts.map((p) => p.name), ['0000.wrpl', '0001.wrpl', '0002.wrpl']);
  assert.deepEqual(warnings, []);
  const stream = Buffer.concat(parts.map((p) => zstdDecompressSync(p.bytes.subarray(p.info.streamStart, p.info.streamEnd))));
  const last = parts[2];
  const merged = joinReplayParts(parts[0].bytes.subarray(0, parts[0].info.streamStart), deflateSync(stream), last.bytes.subarray(last.info.resultsStart));

  const s = parseReplay(merged);
  assert.equal(s.kind, 'server');
  assert.equal(s.sessionId, '39c496a800245d03');
  assert.equal(s.teams[1].players[0].vehicles[0].unit, 'bf-109e-1', 'the last part\'s results');
  const info = replayPart(merged.subarray(0, HEADER_SIZE + PART_PROBE), merged.length);
  assert.equal(info.compression, 'zlib');
  const times = [];
  readPackets(inflate(merged.subarray(info.streamStart, info.streamEnd)), (p) => times.push(p.time));
  assert.deepEqual(times, [0, 20, 40, 60, 80, 100, 120, 140, 160], 'every part, in order');

  // a missing part and no results at the end are said; other battles' parts refused
  const gap = orderReplayParts(list.filter((p) => p.name !== '0001.wrpl'));
  assert.match(gap.warnings.join(), /不连续（0→2）/);
  assert.match(orderReplayParts(list.filter((p) => p.name !== '0002.wrpl')).warnings.join(), /没有结算数据/);
  const other = part(3, false, zstdCompressSync, 0x1234abcd5678n);
  assert.throws(() => orderReplayParts([...list, { name: '0003.wrpl', info: replayPart(other, other.length) }]), /不同的场次/);
  // names without their own numbers: the header's part numbers
  const unnamed = orderReplayParts(list.map((p) => ({ ...p, name: 'part.wrpl' })));
  assert.deepEqual(unnamed.parts.map((p) => p.info.part), [0, 1, 2]);
  assert.match(unnamed.warnings.join(), /文件头里的分段号/);
  // zlib parts too; a file without a stream is refused
  const z = part(0, false, (b) => deflateSync(b));
  assert.equal(replayPart(z, z.length).compression, 'zlib');
  assert.throws(() => replayPart(buildReplay({ stream: new Uint8Array(30) }).subarray(0, HEADER_SIZE + PART_PROBE), 5000), /找不到数据包流/);
});
