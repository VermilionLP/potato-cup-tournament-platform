import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { missionProblems, scanBlocks } from '@potato-cup/shared/mission-blk.js';
import { missionAreas, placeObjects } from '@potato-cup/shared/mission-areas.js';
import { flatTriggers, missionLogic, addWaitBefore, moveItem, removeItem, removeParam, setEnabled, setParam, setTriggerProp, addParamValue } from '@potato-cup/shared/mission-triggers.js';
import { fixAllChecks, fixCheck, missionChecks } from '@potato-cup/shared/mission-checks.js';

// The mission editor's map, logic and checks (mission-areas.js,
// mission-triggers.js, mission-checks.js). The duel fixture is the Sinai
// Prop Duel Bo3's triggers, variables and areas before the WTApi author's
// fix of its round transition.
const duel = readFileSync(new URL('./fixtures/mission-duel-rounds.blk', import.meta.url), 'utf8');
const joust = readFileSync(new URL('./fixtures/mission-joust.blk', import.meta.url), 'utf8');

/** The lines that differ between two texts: [[old, new]]. */
function changedLines(a, b) {
  const [x, y] = [a.split('\n'), b.split('\n')];
  let i = 0;
  while (i < x.length && x[i] === y[i]) i += 1;
  let j = 0;
  while (j < x.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j += 1;
  return [x.slice(i, x.length - j), y.slice(i, y.length - j)];
}

test('quoted block names are read ("unit respawn"{ ... })', () => {
  const { blocks } = scanBlocks(duel);
  assert.ok(blocks.some((b) => b.name === 'unit respawn'));
  assert.ok(flatTriggers(missionLogic(duel)).some((t) => t.name === 'unit respawn'));
});

test('areas: roles from the triggers that use them, teams, sizes and headings', () => {
  const m = missionAreas(duel);
  assert.equal(m.level, 'levels/avg_egypt_sinai.bin');
  const by = Object.fromEntries(m.areas.map((a) => [a.name, a]));
  assert.equal(by.t1_air_spawn_01.role, 'spawn');
  assert.equal(by.t1_air_spawn_01.team, 1);
  assert.equal(by.t2_air_spawn_02.team, 2);
  assert.equal(by.t1_air_spawn_01.group, 't1_air_spawn');
  // Team A faces north, team B south (the spawn sphere's own x axis).
  assert.equal(by.t1_air_spawn_01.heading, 0);
  assert.equal(by.t2_air_spawn_01.heading, 180);
  assert.equal(by.t1_air_spawn_01.rx, 30);
  assert.equal(by.battle_area_01.role, 'battle');
  assert.deepEqual(by.battle_area_01.roles, ['battle', 'capture']);
  assert.equal(by.battle_area_01.rx, 6500);
  assert.equal(by.battle_area_01.ry, 15000);
  assert.equal(by.battle_area_destr_01.role, 'border');
  assert.equal(by.area_04.role, 'other');
});

test('placing an object changes only its tm line; numbers that stay keep their text', () => {
  const out = placeObjects(duel, [{ kind: 'area', name: 't1_air_spawn_01', x: -19900, y: 2000 }]);
  const [before, after] = changedLines(duel, out);
  assert.deepEqual(before, ['    tm:m=[[2.38339e-07, 0, 30] [0, 30, 0] [-30, 0, 2.38339e-07] [-19970.0, 1500, 7250]]']);
  assert.deepEqual(after, ['    tm:m=[[2.38339e-07, 0, 30] [0, 30, 0] [-30, 0, 2.38339e-07] [-19900, 2000, 7250]]']);
});

test('turning and resizing keep the shape', () => {
  let out = placeObjects(duel, [{ kind: 'area', name: 't1_air_spawn_01', heading: 90 }]);
  let a = missionAreas(out).areas.find((x) => x.name === 't1_air_spawn_01');
  assert.equal(a.heading, 90);
  assert.equal(Math.round(a.rx), 30);
  assert.equal(Math.round(a.rz), 30);
  out = placeObjects(duel, [{ kind: 'area', name: 'battle_area_01', rx: 5000, rz: 5000 }]);
  a = missionAreas(out).areas.find((x) => x.name === 'battle_area_01');
  assert.equal(a.rx, 5000);
  assert.equal(a.rz, 5000);
  assert.equal(a.ry, 15000);
  assert.throws(() => placeObjects(duel, [{ kind: 'area', name: 'nope', x: 1 }]), /找不到/);
  assert.throws(() => placeObjects(duel, [{ kind: 'area', name: 'battle_area_01', rx: 0 }]), /大于 0/);
});

test('logic: categories, triggers, items with their settings, and variables', () => {
  const logic = missionLogic(duel);
  assert.equal(logic.triggers[0].kind, 'category');
  const all = flatTriggers(logic);
  assert.equal(all.length, 23);
  const respawn = all.find((t) => t.name === 'unit respawn');
  assert.deepEqual(respawn.path, ['gladiators_air_2x2_template', 'round_01']);
  assert.equal(respawn.enabled, false);
  assert.equal(respawn.events[0].type, 'periodicEvent');
  assert.equal(respawn.events[0].params[0].value, 0.01);
  assert.deepEqual(respawn.actions.map((a) => a.type).slice(0, 3), ['missionMarkAsRespawnPoint', 'missionMarkAsRespawnPoint', 'triggerDisable']);
  assert.ok(logic.variables.some((v) => v.name === 'timer'));
});

test('logic edits: values, on / off, props, waits, order, targets', () => {
  const find = (text, name) => flatTriggers(missionLogic(text)).find((t) => t.name === name);
  const end = find(duel, 'round_01_end');
  // A wait's seconds.
  const wait = end.actions.find((a) => a.type === 'wait');
  let out = setParam(duel, wait.params[0].at, 2.5);
  assert.equal(find(out, 'round_01_end').actions.find((a) => a.type === 'wait').params[0].value, 2.5);
  assert.equal(changedLines(duel, out)[1].length, 1);
  // On / off and props.
  out = setEnabled(duel, end.at, true);
  assert.equal(find(out, 'round_01_end').enabled, true);
  out = setTriggerProp(duel, end.at, 'enableAfterComplete', true);
  assert.equal(find(out, 'round_01_end').enableAfterComplete, true);
  // A wait before the force to the respawn screen.
  out = addWaitBefore(duel, end.actions[0].at, 3);
  assert.deepEqual(find(out, 'round_01_end').actions.slice(0, 2).map((a) => a.type), ['wait', 'playerForceMoveToRespawnScreen']);
  assert.deepEqual(missionProblems(out), []);
  // Order and removal.
  out = moveItem(duel, end.actions[0].at, 1);
  assert.deepEqual(find(out, 'round_01_end').actions.slice(0, 2).map((a) => a.type), ['triggerDisable', 'playerForceMoveToRespawnScreen']);
  assert.equal(moveItem(out, find(out, 'round_01_end').actions[1].at, -1), duel);
  out = removeItem(duel, end.actions[0].at);
  assert.equal(find(out, 'round_01_end').actions.length, end.actions.length - 1);
  assert.deepEqual(missionProblems(out), []);
  // One more target, then without it again.
  const disable = end.actions.find((a) => a.type === 'triggerDisable');
  out = addParamValue(duel, disable.at, 'target', 't', 'round_01_end');
  const targets = find(out, 'round_01_end').actions.find((a) => a.type === 'triggerDisable').params.filter((p) => p.key === 'target');
  assert.equal(targets[targets.length - 1].value, 'round_01_end');
  assert.equal(removeParam(out, targets[targets.length - 1].at), duel);
});

test('checks find the duel maps\' respawn problems, and the fixes match the hand-fixed file', () => {
  const codes = missionChecks(duel).map((c) => `${c.code}:${c.trigger}`);
  assert.deepEqual(codes, [
    'respawn-poll:unit respawn',
    'noop-var-modify:unit respawn',
    'respawn-screen-wait:round_01_end',
    'next-round-wait:round_01_end',
  ]);
  const fixed = fixAllChecks(duel);
  assert.deepEqual(missionChecks(fixed), []);
  // What the WTApi author changed by hand: 1 s checks, the no-op counter goes, 3 s before the respawn screen, 1 s
  // before the next round.
  const [before, after] = changedLines(duel, fixed);
  assert.ok(before.some((l) => l.includes('operator:t="mul"')));
  assert.ok(!after.some((l) => l.includes('num_of_round')));
  assert.ok(!after.some((l) => l.includes('target:t="unit respawn"')));
  const t = flatTriggers(missionLogic(fixed));
  assert.equal(t.find((x) => x.name === 'unit respawn').events[0].params[0].value, 1);
  const end = t.find((x) => x.name === 'round_01_end').actions;
  assert.deepEqual(end.slice(0, 2).map((a) => [a.type, a.params[0]?.value]), [['wait', 3], ['playerForceMoveToRespawnScreen', 'all_player_squad']]);
  const lastWait = end.filter((a) => a.type === 'wait').pop();
  assert.equal(lastWait.params[0].value, 1);
  // One fix at a time works too, and fixing twice changes nothing more.
  const one = fixCheck(duel, missionChecks(duel)[0].id);
  assert.equal(missionChecks(one).length, 3);
  assert.equal(fixAllChecks(fixed), fixed);
});

test('a trigger that turns itself off before its last action is flagged, and the fix takes it out again', () => {
  // Our first Sinai fix added "unit respawn" to its own triggerDisable, in
  // the middle of its actions: the game stops the trigger there, so round 1
  // never began (time stayed slowed, no countdown).
  const fixed = fixAllChecks(duel);
  const bad = fixed.replace(/(target:t="disqualification_t2_check"\r?\n)/, '$1            target:t="unit respawn"\n');
  assert.notEqual(bad, fixed);
  const checks = missionChecks(bad);
  assert.deepEqual(checks.map((c) => `${c.code}:${c.trigger}`), ['self-disable-midway:unit respawn']);
  assert.equal(fixCheck(bad, checks[0].id), fixed);
  // Turning itself off as the very last action is fine.
  const last = fixed.replace(/(missionSetTimeSpeed\{\s*speed:r=1\s*realtimeTriggers:b=no\s*\})/, '$1\n\n          triggerDisable{\n            target:t="unit respawn"\n          }');
  assert.notEqual(last, fixed);
  assert.deepEqual(missionChecks(last), []);
});

test('checks with Windows line ends keep them', () => {
  const crlf = duel.replace(/\n/g, '\r\n');
  const fixed = fixAllChecks(crlf);
  assert.deepEqual(missionChecks(fixed), []);
  assert.ok(!/[^\r]\n/.test(fixed));
});

test('names that point nowhere are found; a file without such logic has no checks', () => {
  assert.deepEqual(missionChecks(joust), []);
  const broken = duel.replace('target:t="round_01_init"', 'target:t="round_01_inti"').replace('area:t="battle_area_01"', 'area:t="battle_area_99"');
  const codes = missionChecks(broken).map((c) => `${c.code}:${c.name ?? ''}`);
  assert.ok(codes.includes('missing-trigger:round_01_inti'));
  assert.ok(codes.includes('missing-area:battle_area_99'));
  const undeclared = duel.replace(/^\s*timer:i=\d+\r?\n/m, '');
  assert.ok(missionChecks(undeclared).some((c) => c.code === 'undeclared-variable' && c.name === 'timer'));
});
