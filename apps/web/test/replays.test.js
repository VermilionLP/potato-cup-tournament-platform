import assert from "node:assert/strict";
import { test } from "node:test";
import { attachBody, mergeReplayFiles, readReplayFile, toBase64 } from "../src/lib/replay/replays.js";
import { airData, flapsLimit, clockLabel, conditionsLabel, durationLabel, mapLabel, matchPlayers, matchTimingLabel, modeLabel, outcomeLabel, unitNames, weaponLabel } from "../src/lib/replay/replay-labels.js";
import { trackRounds } from "../src/lib/replay/tracks.js";
import { deflateSync, zstdCompressSync } from "node:zlib";
import { buildReplay, clientResults, killStream, serverResults } from "../../api/test/helpers/wrpl-writer.js";

const players = [
  { id: 1, name: "Potato_King", clan: "[POT]", team: 1, kills: 2, score: 900, crafts: ["f_15e"] },
  { id: 2, name: "tomato", team: 2, deaths: 2, score: 100, crafts: ["su_27sm"] },
];

const kills = [
  { time: 75.2, killer: 5, victim: 6, team: 1, vehicle: "f_15e", weapon: "us_aim_120a_default", killerId: 1 },
  { time: 130, killer: 5, victim: 6, team: 1, vehicle: "f_15e", weapon: "ap_i_t", killerId: 1 },
];

/** A File-like object over bytes, noting what is read. */
function fileOf(bytes) {
  const reads = [];
  return {
    reads,
    size: bytes.length,
    slice: (a, b) => {
      reads.push([a, b]);
      return { arrayBuffer: async () => bytes.slice(a, b).buffer };
    },
  };
}

test("a replay file: header, settings, results and the kills from the stream are sent", async () => {
  /** @type {[number, (b: Uint8Array) => Uint8Array][]} */
  const formats = [[2, (b) => deflateSync(b)], [10, (b) => zstdCompressSync(b)]];
  for (const [gap, pack] of formats) {
    const stream = killStream(kills, [10, 10.25, 11].map((time) => ({ time, aircraft: [{ slot: 5, pos: [100 * time, 3000, 50] }] })));
    const bytes = buildReplay({ settings: { type: "domination" }, results: clientResults({ status: "fail", author: { id: 2, name: "tomato" }, players }), stream: pack(stream), gap });
    const file = fileOf(bytes);
    const { summary, parts } = await readReplayFile(file);
    assert.equal(summary.winner, 1);
    assert.equal(summary.gameType, "domination");
    assert.deepEqual(summary.kills.map((k) => [k.time, k.killer.name, k.victim.name, k.weapon]), [[75.2, "Potato_King", "tomato", "us_aim_120a_default"], [130, "Potato_King", "tomato", "ap_i_t"]]);
    assert.deepEqual(summary.tracks.map((t) => [t.name, t.points.length]), [["Potato_King", 2]], "flight paths, about one point a second");
    const body = attachBody({ parts }, "x.wrpl");
    assert.equal(body.file_name, "x.wrpl");
    assert.equal(atob(body.parts.header).length, 1224);
    assert.ok(atob(body.parts.events).length < stream.length + 64, "only the kill packets are sent");
  }
  // A stream that cannot be unpacked: the summary without a timeline.
  const plain = fileOf(buildReplay({ results: clientResults({ status: "fail", author: { id: 2, name: "tomato" }, players }), streamBytes: 5000 }));
  const read = await readReplayFile(plain);
  assert.equal(read.summary.kills, undefined);
  assert.equal(read.parts.events, null);
  await assert.rejects(readReplayFile({ size: 2000, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(1224) }) }), /不是战争雷霆录像/);
});

test("weapons and moments in words", () => {
  assert.equal(weaponLabel("us_aim_120a_default"), "AIM-120A");
  assert.equal(weaponLabel("jp_aam4"), "AAM-4");
  assert.equal(weaponLabel("ussr_r_77"), "R-77");
  assert.equal(weaponLabel("ap_i_t"), "机炮 AP-I-T");
  assert.equal(weaponLabel(""), "");
  assert.equal(clockLabel(104.9), "1:44");
});

test("words for a replay", () => {
  assert.equal(mapLabel("avg_egypt_sinai"), "Egypt Sinai");
  assert.equal(mapLabel("air_mysterious_valley"), "Mysterious Valley");
  assert.equal(modeLabel({ mission: "sinai_02_Conq1" }), "占领");
  assert.equal(modeLabel({ mission: "x", battleClass: "base_dom" }), "争夺");
  assert.equal(conditionsLabel({ environment: "noon", weather: "clear" }), "正午 · 晴朗");
  assert.equal(durationLabel(570), "9:30");
  assert.equal(durationLabel(null), "");
  assert.deepEqual(outcomeLabel({ hasResults: true, winner: 2 }), { text: "队伍 2 获胜", tone: "win" });
  assert.equal(outcomeLabel({ hasResults: true, kind: "server", winner: null }).text, "服务器录像不记录胜负");
  assert.equal(outcomeLabel({ hasResults: false }).text, "没有结算数据");
  assert.equal(toBase64(Uint8Array.from([1, 2, 3])), "AQID");
  assert.equal(toBase64(null), null);
  const day = (d) => d.toISOString().slice(0, 16);
  assert.equal(matchTimingLabel({ started_at: "2026-12-05T12:13:00Z", duration_seconds: 754 }, day), "开始 2026-12-05T12:13 · 时长 12:34");
  assert.equal(matchTimingLabel({ started_at: null, duration_seconds: 60 }, day), "时长 1:00");
  assert.equal(matchTimingLabel({}, day), "");
});

test("replay players matched to the match's players by name", () => {
  const summary = { teams: [{ players: [{ id: "1", name: "Potato_King" }] }, { players: [{ id: "2", name: "Tomato" }, { id: "3", name: "x" }] }] };
  assert.deepEqual(matchPlayers(summary, ["potato king", "tomato", null]), { 1: "potato king", 2: "tomato" });
});

test("unit ids get a display name, Chinese first", () => {
  const names = unitNames({ names: { "f-15e": "f_15e", "F-15E Strike Eagle": "f_15e", "f15e攻击鹰": "f_15e", "su-27sm": ["su_27sm"] } });
  assert.equal(names.get("f_15e"), "F15E攻击鹰");
  assert.equal(names.get("su_27sm"), "su-27sm");
  assert.equal(unitNames({ names: { "f-15e": "f_15e", "f15e攻击鹰": "f_15e" } }, true).get("f_15e"), "f-15e");
});

test("rounds: all aircraft back at their spawns together starts a round", () => {
  const path = (spans) => spans.flatMap(([a, b], i) => [...(i ? [null] : []), ...Array.from({ length: b - a + 1 }, (_, k) => [a + k, 0, 0, 5000])]);
  // two duellists respawn together at 112 and 242 (within 3 s); one more respawn alone at 180
  const tracks = [
    { id: "1", points: path([[29, 104], [112, 170], [180, 228], [242, 300]]) },
    { id: "2", points: path([[29, 104], [113, 228], [244, 300]]) },
  ];
  assert.deepEqual(trackRounds(tracks, 320), [
    { n: 1, start: 29, end: 112 },
    { n: 2, start: 112, end: 242 },
    { n: 3, start: 242, end: 320 },
  ]);
  // an ordinary battle (respawns one by one): one round; no paths: none
  assert.equal(trackRounds([{ id: "1", points: path([[0, 50], [60, 90]]) }, { id: "2", points: path([[0, 90]]) }]).length, 1);
  assert.deepEqual(trackRounds([]), []);
});

test("trackAt / smoothPiece: curves through the samples", async () => {
  const { trackAt, smoothPiece } = await import("../src/lib/replay/tracks.js");
  const circle = Array.from({ length: 9 }, (_, i) => [i, 1000 * Math.sin(i / 2), 1000 * Math.cos(i / 2), 500 + i]);
  const p = trackAt(circle, 2);
  assert.ok(Math.abs(p.x - circle[2][1]) < 1e-6 && Math.abs(p.alt - 502) < 1e-6, "on a sample: the sample");
  const mid = trackAt(circle, 3.5);
  const r = Math.hypot(mid.x, mid.z);
  assert.ok(Math.abs(r - 1000) < 5, `between samples: on the circle (${r.toFixed(1)}), not cut across`);
  assert.ok(Math.abs(mid.speed - 500 * 3.6) < 40, `speed from the curve: ${mid.speed}`);
  assert.equal(trackAt(circle, -1), null);
  assert.equal(trackAt(circle, 11), null);
  assert.ok(trackAt(circle, 9));
  const dense = smoothPiece(circle, 0.25);
  assert.equal(dense.length, 8 * 4 + 1);
  assert.deepEqual(dense[4], circle[1]);
});

test("controlsAt / controlsLabel: flaps and airbrake at a moment", async () => {
  const { controlsAt, controlsLabel } = await import("../src/lib/replay/tracks.js");
  const c = [[30, 0, 0], [121, 3, 0], [151, 0, 0], [181.5, 0, 15], [211, 0, 0]];
  assert.equal(controlsAt(undefined, 50), null);
  assert.deepEqual(controlsAt(c, 10), { flaps: 0, airbrake: 0 });
  assert.deepEqual(controlsAt(c, 130), { flaps: 20, airbrake: 0 });
  assert.deepEqual(controlsAt(c, 200), { flaps: 0, airbrake: 100 });
  assert.equal(controlsLabel(controlsAt(c, 130)), "襟翼 20%");
  assert.equal(controlsLabel(controlsAt(c, 200)), "减速板 100%");
  assert.equal(controlsLabel(controlsAt(c, 300)), "");
  assert.deepEqual(controlsAt([[0, 4, 0]], 1), { flaps: 33, airbrake: 0 }, "take-off flaps (1/3) are stored as step 4");
});

test('attitude: along the flight, level when straight, banked into a turn', async () => {
  const { attitude } = await import('../src/lib/replay/tracks.js');
  const { planeModel } = await import('../src/lib/replay/plane-models.js');
  const close = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
  const straight = attitude({ vx: 0, vz: 200, valt: 0 }, { vx: 0, vz: 200, valt: 0 }, 0.25);
  assert.ok(close(straight.f, [0, 0, 1]) && close(straight.u, [0, 1, 0]) && close(straight.r, [1, 0, 0]));
  assert.equal(attitude({ vx: 0, vz: 1, valt: 0 }, null, 0.25), null, 'standing still: no direction');
  // turning towards +x (its right) at 200 m/s, 0.2 rad/s: about 76° of bank
  const b = { vx: 200 * Math.sin(0.05), vz: 200 * Math.cos(0.05), valt: 0 };
  const turn = attitude({ vx: 0, vz: 200, valt: 0 }, b, 0.25);
  assert.ok(turn.u[0] > 0.9 && turn.r[1] < -0.9, 'up leans into the turn, the right wing down');
  const climb = attitude({ vx: 0, vz: 100, valt: 100 }, null, 0.25);
  assert.ok(climb.u[2] < 0 && climb.u[1] > 0, 'climbing: up tilts back');
  const m = planeModel(straight, 2);
  assert.deepEqual(m.body[0].map((c) => Math.round(c * 10) / 10), [0, 0, 10.4], 'the nose ahead, twice the size');
  assert.equal(m.body.length, 16);
  assert.ok(m.fin.every((p) => p[1] >= 0));
  assert.ok(m.side.every((p) => p[0] === 0) && m.section.every((p) => Math.abs(p[2] - m.section[0][2]) < 1e-9), 'the fuselage: upright, and its cross-section square to the flight');
  const { modelFor, PLANE_MODELS } = await import('../src/lib/replay/plane-models.js');
  assert.equal(modelFor('f_15j_kai'), PLANE_MODELS.f15);
  assert.equal(modelFor('rafale_c_f3'), PLANE_MODELS.rafale);
  assert.equal(modelFor('mig_15bis'), PLANE_MODELS.mig15);
  assert.equal(modelFor('mig_17pf'), PLANE_MODELS.mig17);
  assert.equal(modelFor('yak_3p'), PLANE_MODELS.yak3);
  assert.equal(modelFor('yak_30'), PLANE_MODELS.generic, 'not the Yak-30');
  assert.equal(modelFor('bf-109f-4'), PLANE_MODELS.bf109);
  assert.equal(modelFor(null), PLANE_MODELS.generic);
  const more = { 'f_16a_block_10': 'f16', 'mig_29_9_12': 'mig29', 'su_30sm': 'su27', 'j_11b': 'su27', 'f_14b': 'f14', 'f-4e': 'f4',
    'f-4ej_kai': 'f4', 'mirage_2000_5f': 'mirage2000', 'saab_jas39c': 'gripen', 'ef_2000a': 'typhoon', 'j_10a': 'typhoon', 'fa_18c_late': 'f18',
    'mig-21_bis': 'mig21', 'f-86f-25': 'f86', 'spitfire_ix': 'spitfire', 'p-51d-5': 'p51', 'fw-190d-9': 'fw190', 'a6m5_zero': 'a6m',
    'la-7': 'la', 'ki_84_ko': 'ki84', 'j2m3': 'j2m', 'p-47d': 'p47', 'tempest_mkv': 'tempest', 'f8f1b': 'f8f', 'yak-9t': 'yak3' };
  for (const [id, key] of Object.entries(more)) assert.equal(modelFor(id), PLANE_MODELS[key], id);
  assert.equal(modelFor('f-104g'), PLANE_MODELS.generic, 'not the F-4');
  assert.equal(modelFor('mig_23mla'), PLANE_MODELS.generic);
  for (const [key, m] of Object.entries(PLANE_MODELS)) {
    const tip = Math.max(...m.wing.map(([x]) => x));
    assert.ok(Math.abs(tip * 2 - m.span) < 0.05, `${key}: wing reaches half the span`);
    assert.ok(m.wing.every((p) => p.every(Number.isFinite)) && m.side.length > 3, key);
  }
  const eagle = planeModel(straight, 1, PLANE_MODELS.f15);
  assert.equal(eagle.fins.length, 2, 'twin fins');
  assert.ok(Math.abs(Math.max(...eagle.body.map((p) => p[0])) - 6.52) < 1e-9, 'half the span to the right');
  const mig = planeModel(straight, 1, PLANE_MODELS.mig15);
  assert.equal(mig.fins.length, 2, 'the fin and the tailplane up on it');
  assert.ok(mig.fins[1].every((p) => Math.abs(p[1] - 2) < 1e-9));
});

test('eulerAxes / attitudeAt: the replay\'s own heading, pitch and bank', async () => {
  const { attitudeAt, eulerAxes, attitude } = await import('../src/lib/replay/tracks.js');
  const near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
  const level = eulerAxes([0, 0, 0]);
  assert.ok(near(level.f, [1, 0, 0]) && near(level.u, [0, 1, 0]), 'no turn: the nose along +x');
  // a negative heading points towards +z, as the flight state's positions go
  const h = eulerAxes([-90, 0, 0]);
  assert.ok(near(h.f, [0, 0, 1]));
  const same = attitude({ vx: 0, vz: 100, valt: 0 }, null, 0.25);
  assert.ok(near(h.r, same.r), 'the right wing as attitude() has it');
  assert.ok(near(eulerAxes([0, 30, 0]).f, [Math.cos(Math.PI / 6), 0.5, 0]), 'pitch up');
  const banked = eulerAxes([-90, 0, 60]);
  assert.ok(banked.u[1] > 0.49 && banked.u[1] < 0.51, 'banked 60°: up half way over');
  const list = [[10, -90, 0, 0], [11, -90, 0, 60]];
  assert.equal(attitudeAt(list, 9), null);
  const mid = attitudeAt(list, 10.5);
  assert.ok(Math.abs(mid.u[1] - Math.cos(Math.PI / 6)) < 0.01, `half way through the roll: ${mid.u}`);
  assert.ok(near(attitudeAt(list, 11.2).u, banked.u));
});

test('cameraAt: the player\'s look between samples, none across a gap', async () => {
  const { cameraAt, eulerAxes } = await import('../src/lib/replay/tracks.js');
  const list = [[10, 0, 0, 0], [10.5, 30, 0, 0], [11, 60, 0, 0], [20, 60, 0, 0], [20.5, 60, 0, 0]];
  assert.equal(cameraAt(list, 9), null, 'before');
  assert.equal(cameraAt(undefined, 10), null);
  const mid = cameraAt(list, 10.75);
  const want = eulerAxes([45, 0, 0]).f;
  assert.ok(mid.f.every((v, i) => Math.abs(v - want[i]) < 0.01));
  assert.equal(cameraAt(list, 15), null, 'nine seconds without samples: something else was shown');
  assert.ok(cameraAt(list, 20.2));
});

test("airData: Mach and indicated airspeed in the standard atmosphere", () => {
  const sea = airData(0, 100);
  assert.ok(Math.abs(sea.mach - 100 / 340.29) < 1e-3);
  assert.ok(Math.abs(sea.ias - 360) < 1); // at sea level IAS is the true airspeed
  const high = airData(10000, 250);
  assert.ok(Math.abs(high.mach - 250 / 299.5) < 0.01);
  assert.ok(high.ias > 540 && high.ias < 570, String(high.ias)); // EAS 523 km/h, CAS a little more
  assert.ok(airData(11000, 600).mach > 2 && airData(11000, 600).ias > 1000);
});

test("flapsLimit: the speed flaps break at, between the flight model's points", () => {
  const list = [[0.1, 500], [0.5, 450], [1, 280]];
  assert.equal(flapsLimit(list, 0), null);
  assert.equal(flapsLimit(list, 0.05), 500);
  assert.equal(flapsLimit(list, 0.3), 475);
  assert.equal(flapsLimit(list, 1), 280);
  assert.equal(flapsLimit([], 0.5), null);
  assert.ok(Math.abs(airData(0, 100).rho - 1.225) < 0.001);
});

test("duelSeries: range, closure, nose and tail angles, who is on whose tail", async () => {
  const { duelSeries, duelTotals, duelPair, piecesOf } = await import("../src/lib/replay/duel.js");
  // A flies north 1 km behind B, both at 100 m/s, then B turns round to face A
  const line = (x0, z0, vz, from, to) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, x0, z0 + vz * (from + i), 3000]);
  const a = { id: "1", team: 1, points: line(0, 0, 100, 0, 20) };
  const b = { id: "2", team: 2, points: [...line(0, 1000, 100, 0, 10), null, ...line(0, 4000, -100, 12, 20)] };
  const s = duelSeries(a, b, 1);
  const at = (t) => s.find((x) => x.t === t);
  assert.ok(Math.abs(at(5).range - 1000) < 1);
  assert.ok(Math.abs(at(5).closure) < 1, "same speed: not closing");
  assert.ok(at(5).a.ata < 1 && at(5).a.aot < 1, "A points at B, right behind it");
  assert.ok(at(5).b.ata > 179 && at(5).b.aot > 179);
  assert.equal(at(5).side, 1);
  assert.equal(at(11), undefined, "B's gap: no sample");
  assert.equal(at(15).side, 0, "head on is neutral");
  assert.ok(Math.abs(at(15).closure - 720) < 5, "head on at 2 × 100 m/s");
  const tot = duelTotals(s, 1);
  assert.ok(tot.a >= 10 && tot.b === 0);
  assert.deepEqual(duelPair([{ team: 1, points: [[0, 0, 0, 0]] }, { team: 1, points: [[0, 0, 0, 0]] }, { team: 2, points: [[0, 0, 0, 0]] }]), [0, 2]);
  assert.equal(duelPair([{ team: 1, points: [] }]), null);
  assert.equal(piecesOf([[0], null, [1], [2]]).length, 2);
});

test("energySeries / energyTotals: energy height, excess power, turn rate, load factor", async () => {
  const { energySeries, energyTotals } = await import("../src/lib/replay/duel.js");
  // a level circle at 100 m/s and 10°/s (radius v/ω), then a straight climb trading speed for height
  const w = (10 * Math.PI) / 180;
  const r = 100 / w;
  const circle = Array.from({ length: 41 }, (_, i) => [i * 0.5, r * Math.sin(w * i * 0.5), r * (1 - Math.cos(w * i * 0.5)), 2000]);
  const s = energySeries({ points: circle }, 0.5);
  const mid = s[Math.floor(s.length / 2)];
  assert.ok(Math.abs(mid.turn - 10) < 0.5, `turn ${mid.turn}`);
  assert.ok(Math.abs(mid.speed - 360) < 5);
  assert.ok(Math.abs(mid.ps) < 1, "level, steady: no energy change");
  const n = Math.hypot(1, (100 * w) / 9.81);
  assert.ok(Math.abs(mid.g - n) < 0.1, `g ${mid.g} vs ${n}`);
  assert.ok(Math.abs(mid.es - (2000 + 100 * 100 / 19.62)) < 10);
  // losing 20 m/s of energy height every second while turning
  const fake = Array.from({ length: 10 }, (_, i) => ({ t: i * 0.5, speed: 300, alt: 1000, es: 0, ps: -20, turn: 15, g: 3 }));
  const tot = energyTotals(fake, 0.5);
  assert.equal(tot.turned, 75);
  assert.equal(tot.turnLost, 100);
  assert.equal(tot.efficiency, 75);
  assert.equal(tot.sustained, 0);
  assert.equal(tot.maxG, 3);
});

test("duelMerges / energyAngles: a head-on pass, both turning the same way, then one behind", async () => {
  const { duelSeries, duelMerges, energyAngles, angleAdvantage, energySeries } = await import("../src/lib/replay/duel.js");
  // A flies north, B south, 200 m apart sideways; they pass at t = 10 and both turn right (clockwise): two circles
  const turnRight = (x0, z0, heading, from, to, rate) =>
    Array.from({ length: (to - from) * 2 + 1 }, (_, i) => {
      const t = from + i / 2;
      const dt = Math.max(0, t - 10);
      const h = heading + ((rate * Math.PI) / 180) * dt;
      // straight until 10 s, then a circle of radius v/ω
      const v = 150;
      const w = (rate * Math.PI) / 180;
      const before = Math.min(t, 10);
      const sx = x0 + v * Math.sin(heading) * before;
      const sz = z0 + v * Math.cos(heading) * before;
      const r = v / w;
      return [t, sx + r * (Math.cos(heading) - Math.cos(h)), sz + r * (Math.sin(h) - Math.sin(heading)), 3000];
    });
  const a = { id: "1", team: 1, points: turnRight(0, -1500, 0, 0, 30, 15) };
  const b = { id: "2", team: 2, points: turnRight(200, 1500, Math.PI, 0, 30, 15) };
  const s = duelSeries(a, b, 0.5);
  const m = duelMerges(s, energySeries(a), energySeries(b));
  assert.equal(m.length, 1);
  assert.ok(Math.abs(m[0].t - 10) <= 1, `merge at ${m[0].t}`);
  assert.ok(m[0].cross > 170);
  assert.equal(m[0].kind, "two");
  assert.ok(m[0].turn.a > 100 && m[0].turn.b > 100);
  // angle advantage: right behind and pointing at it is +180, head on 0
  assert.equal(angleAdvantage({ a: { ata: 0, aot: 0 }, b: { ata: 180, aot: 180 } }), 180);
  assert.equal(angleAdvantage({ a: { ata: 0, aot: 180 }, b: { ata: 0, aot: 180 } }), 0);
  const ea = energyAngles(s, energySeries(a), energySeries(b), 0.5);
  assert.ok(ea.points.length > 10);
  assert.ok(ea.time.even > 0, "same speed and height, head on: even");
});

test("pursuit: lag on the target's own circle, lead inside it, pure straight behind and an overshoot", async () => {
  const { duelSeries, pursuitTotals, pursuitKind } = await import("../src/lib/replay/duel.js");
  // counter-clockwise circles at 10°/s around the origin
  const circle = (r, lagDeg) =>
    Array.from({ length: 41 }, (_, i) => {
      const t = i / 2;
      const a = ((10 * t - lagDeg) * Math.PI) / 180;
      return [t, r * Math.cos(a), r * Math.sin(a), 2000];
    });
  const target = { id: "2", team: 2, points: circle(1000, 0) };
  // on the target's own circle, 30° behind: pointing behind it (lag), half the arc
  const same = duelSeries({ id: "1", team: 1, points: circle(1000, 30) }, target, 0.5);
  const mid = same[Math.floor(same.length / 2)];
  assert.equal(pursuitKind(mid.a.lead), "lag");
  assert.ok(Math.abs(mid.a.lead + 15) < 3, `lag ${mid.a.lead}`);
  // inside the circle and turning at the same rate, the nose cuts ahead of it: lead
  const inside = duelSeries({ id: "1", team: 1, points: circle(500, 20) }, target, 0.5);
  assert.equal(pursuitKind(inside[Math.floor(inside.length / 2)].a.lead), "lead");
  const tot = pursuitTotals(inside, "a", 0.5);
  assert.ok(tot.lead > 15 && tot.lag === 0, JSON.stringify(tot));
  // the target is not chasing (A is behind it)
  assert.equal(pursuitTotals(inside, "b", 0.5).time, 0);
  // straight behind, faster: pure pursuit, then it flies past (an overshoot)
  const line = (z0, v) => Array.from({ length: 21 }, (_, i) => [i / 2, 0, z0 + v * (i / 2), 2000]);
  const pass = duelSeries({ id: "1", team: 1, points: line(-600, 200).map(([t, , z, h]) => [t, 20, z, h]) }, { id: "2", team: 2, points: line(0, 100) }, 0.5);
  assert.equal(pursuitKind(pass[0].a.lead), "pure");
  const p = pursuitTotals(pass, "a", 0.5);
  assert.equal(p.overshoots.length, 1);
  assert.ok(Math.abs(p.overshoots[0] - 6) <= 1, `overshoot at ${p.overshoots[0]}`);
});

test("server replay parts dropped together: merged in the browser, then read as one", async () => {
  // a kill and a flight path in each part; ZSTD parts after the 10-byte gap, results in the last
  const part = (n, last, pack = (b) => zstdCompressSync(b)) => {
    const from = n * 100;
    const stream = killStream([{ ...kills[0], time: from + 75.2 }], [10, 10.25, 11].map((t) => ({ time: from + t, aircraft: [{ slot: 5, pos: [100 * t, 3000, 50] }] })));
    const b = buildReplay({ gap: 10, stream: pack(stream), header: { sessionId: 0x39c496a800245d03n, version: 101421 }, results: last ? serverResults({ players }) : null });
    b[740] = n;
    return new File([b], `${String(n).padStart(4, "0")}.wrpl`);
  };
  const steps = [];
  const m = await mergeReplayFiles([part(1, true), part(0, false, (b) => deflateSync(b))], (f, label) => steps.push([f, label]));
  assert.equal(m.name, "39c496a800245d03_merged.wrpl");
  assert.deepEqual(m.warnings, []);
  assert.equal(steps.at(-1)[0], 1);
  const { summary } = await readReplayFile(new File([m.bytes], m.name));
  assert.equal(summary.kind, "server");
  assert.deepEqual(summary.kills.map((k) => [k.time, k.killer.name]), [[75.2, "Potato_King"], [175.2, "Potato_King"]], "kills from both parts");
  assert.equal(summary.tracks.length, 1);
  assert.ok(summary.tracks[0].points.some((p) => p && p[0] > 100), "the flight path goes on into the second part");

  const short = await mergeReplayFiles([part(0, false), part(2, true)]);
  assert.match(short.warnings.join(), /不连续/);
  const broken = new File([new Uint8Array(await part(1, true).arrayBuffer()).slice(0, 1300)], "0001.wrpl");
  await assert.rejects(mergeReplayFiles([part(0, false), broken]), /解压失败|找不到数据包流/);
});
