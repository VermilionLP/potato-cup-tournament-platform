import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachBody, conditionsLabel, durationLabel, mapLabel, matchPlayers, modeLabel, outcomeLabel, readReplayFile, toBase64, unitNames,
} from "../src/lib/replays.js";
import { buildReplay, clientResults } from "../../api/test/helpers/wrpl-writer.js";

const players = [
  { id: 1, name: "Potato_King", clan: "[POT]", team: 1, kills: 2, score: 900, crafts: ["f_15e"] },
  { id: 2, name: "tomato", team: 2, deaths: 2, score: 100, crafts: ["su_27sm"] },
];

test("a replay file is read from its header and tail only", async () => {
  const bytes = buildReplay({ settings: { type: "domination" }, results: clientResults({ status: "fail", author: { id: 2, name: "tomato" }, players }), streamBytes: 50000 });
  const reads = [];
  const file = {
    size: bytes.length,
    slice: (a, b) => {
      reads.push([a, b]);
      return { arrayBuffer: async () => bytes.slice(a, b).buffer };
    },
  };
  const { summary, parts } = await readReplayFile(file);
  assert.equal(summary.winner, 1);
  assert.ok(reads.every(([a, b]) => b - a < 5000), "no big reads");
  const body = attachBody({ parts }, "x.wrpl");
  assert.equal(body.file_name, "x.wrpl");
  assert.equal(atob(body.parts.header).length, 1224);
  await assert.rejects(readReplayFile({ size: 2000, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(1224) }) }), /不是战争雷霆录像/);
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
