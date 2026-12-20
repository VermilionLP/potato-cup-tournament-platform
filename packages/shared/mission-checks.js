// Checks for mission logic that is known to go wrong, most from the
// round-based duel maps: there, players who were shot down couldn't
// respawn because the next round started before the game had moved
// everyone to the respawn screen (WTApi's author found it in the Sinai duel
// maps, December 2026). Each check finds the problem by what the triggers
// do, not by their names, and most can be fixed in one click (`fixCheck`),
// changing only the lines involved. The page words each check by its code.
//
//   respawn-screen-wait   playerForceMoveToRespawnScreen with less than
//                         3 s of wait before it in its trigger
//   next-round-wait       after that, the next round's trigger is started
//                         (triggerActivate / triggerEnable) with less than
//                         1 s of wait between
//   respawn-poll          a periodic trigger that marks respawn points is
//                         checked more often than once a second
//   self-disable-midway   a trigger turns itself off (triggerDisable naming
//                         itself) before its last action: the game stops the
//                         running trigger there, so the actions after it never
//                         run (WTApi's author, December 2026: our Sinai fix
//                         did this and round 1 never began). A trigger that
//                         should run once uses enableAfterComplete:b=no.
//   noop-var-modify       varModify that changes nothing (× 1, + 0)
//   missing-trigger       triggerEnable / Disable / Activate names a trigger
//                         the file doesn't have
//   missing-area          an action or condition names an area the file
//                         doesn't have
//   undeclared-variable   a variable that isn't in variables{}

import { replaceRanges } from './mission-blk.js';
import { at, blkTree, child, setEntry, valueOf, valuesOf, addEntry, insertBlock, removeBlock } from './mission-tree.js';

export const RESPAWN_SCREEN_WAIT = 3;
export const NEXT_ROUND_WAIT = 1;
export const RESPAWN_POLL = 1;

const TRIGGER_ACTIONS = ['triggerEnable', 'triggerDisable', 'triggerActivate'];
// Items whose key names an area: [type, key].
const AREA_KEYS = [
  ['missionMarkAsRespawnPoint', 'target'],
  ['missionMarkAsCaptureZone', 'target'],
  ['missionBattleArea', 'area'],
  ['missionIsZoneCaptured', 'target'],
  ['unitWhenInArea', 'target'],
];
// Items whose keys name a variable.
const VAR_KEYS = {
  varSetInt: ['var'],
  varSetReal: ['var'],
  varSetString: ['var'],
  varSetBool: ['var'],
  varModify: ['var'],
  varCompareInt: ['var_value', 'var_value_other'],
  varCompareReal: ['var_value', 'var_value_other'],
  varCompareString: ['var_value', 'var_value_other'],
  varCompareBool: ['var_value', 'var_value_other'],
  missionSetTimeIndicator: ['var'],
};

const SECTIONS = ['events', 'conditions', 'actions', 'else_actions'];
const isTrigger = (n) => SECTIONS.some((s) => child(n, s)) || child(n, 'props');

/** Every trigger block, with its path of category names. */
function triggerNodes(tree) {
  const out = [];
  const walk = (node, path) => {
    for (const c of node.children) {
      if (valueOf(c, 'isCategory') === true || (!isTrigger(c) && c.children.length)) walk(c, [...path, c.name]);
      else out.push({ node: c, path });
    }
  };
  const triggers = at(tree, ['triggers']);
  if (triggers) walk(triggers, []);
  return out;
}

const waitOf = (n) => (n.name === 'wait' ? Number(valueOf(n, 'time', 0)) || 0 : 0);
const oneByOne = (t) => valueOf(child(t, 'props'), 'actionsType', 'PERFORM_ONE_BY_ONE') === 'PERFORM_ONE_BY_ONE';

/**
 * The problems in a mission: [{ id, code, level ('warn' | 'info'),
 * trigger, path, fix (true when fixCheck can fix it), ...details }].
 * [] when the file can't be read (missionProblems says why).
 */
export function missionChecks(text) {
  const tree = blkTree(text);
  if (!tree) return [];
  const out = [];
  const add = (code, level, t, details = {}, fix = false) => {
    const id = `${code}:${t ? [...t.path, t.node.name].join('/') : ''}:${details.name ?? details.index ?? ''}`;
    if (!out.some((c) => c.id === id)) out.push({ id, code, level, trigger: t?.node.name ?? null, path: t?.path ?? [], fix, ...details });
  };
  const triggers = triggerNodes(tree);
  const triggerNames = new Set(triggers.map((t) => t.node.name));
  const areaNames = new Set((at(tree, ['areas'])?.children || []).map((a) => a.name));
  const varNames = new Set((at(tree, ['variables'])?.entries || []).map((e) => e.key));

  for (const t of triggers) {
    const actions = child(t.node, 'actions')?.children || [];
    if (oneByOne(t.node)) {
      // Wait before the force to the respawn screen, then before the next round.
      let waited = 0;
      let forcedAt = -1;
      let since = 0;
      actions.forEach((a, i) => {
        if (a.name === 'wait') {
          waited += waitOf(a);
          since += waitOf(a);
          return;
        }
        if (a.name === 'playerForceMoveToRespawnScreen') {
          if (waited < RESPAWN_SCREEN_WAIT) add('respawn-screen-wait', 'warn', t, { index: i, seconds: waited }, true);
          forcedAt = i;
          since = 0;
        } else if (forcedAt >= 0 && (a.name === 'triggerActivate' || a.name === 'triggerEnable')) {
          if (since < NEXT_ROUND_WAIT) add('next-round-wait', 'warn', t, { index: i, seconds: Math.round(since * 100) / 100, targets: valuesOf(a, 'target') }, true);
          forcedAt = -1; // only the first one after it
        }
      });
    }
    const marksSpawn = actions.some((a) => a.name === 'missionMarkAsRespawnPoint');
    const periodic = child(child(t.node, 'events'), 'periodicEvent');
    if (marksSpawn && periodic) {
      const every = Number(valueOf(periodic, 'time', 1));
      if (every < RESPAWN_POLL) add('respawn-poll', 'warn', t, { seconds: every }, true);
    }
    for (const section of ['actions', 'else_actions']) {
      const list = child(t.node, section)?.children || [];
      list.forEach((a, i) => {
        if (a.name === 'triggerDisable' && i < list.length - 1 && valuesOf(a, 'target').includes(t.node.name)) add('self-disable-midway', 'warn', t, { index: i, section }, true);
      });
    }
    for (const section of ['actions', 'else_actions']) {
      (child(t.node, section)?.children || []).forEach((a, i) => {
        if (a.name !== 'varModify' || valueOf(a, 'use_variable') === true) return;
        const op = valueOf(a, 'operator');
        const v = Number(valueOf(a, 'value'));
        if ((op === 'mul' && v === 1) || (op === 'add' && v === 0)) add('noop-var-modify', 'info', t, { index: i, section, name: `${section}${i}`, variable: valueOf(a, 'var') }, true);
      });
    }
    // Names that point nowhere.
    for (const section of SECTIONS) {
      for (const item of child(t.node, section)?.children || []) {
        if (TRIGGER_ACTIONS.includes(item.name)) {
          for (const name of valuesOf(item, 'target')) if (name && !name.startsWith('@') && !triggerNames.has(name)) add('missing-trigger', 'warn', t, { name });
        }
        for (const [type, key] of AREA_KEYS) {
          if (item.name !== type) continue;
          for (const name of valuesOf(item, key)) if (name && !name.startsWith('@') && !areaNames.has(name)) add('missing-area', 'warn', t, { name });
        }
        for (const key of VAR_KEYS[item.name] || []) {
          // varModify with use_variable reads var_value too.
          for (const name of valuesOf(item, key)) if (name && !name.startsWith('@') && !varNames.has(name)) add('undeclared-variable', 'warn', t, { name });
        }
        if (item.name === 'varModify' && valueOf(item, 'use_variable') === true) {
          const name = valueOf(item, 'var_value');
          if (name && !varNames.has(name)) add('undeclared-variable', 'warn', t, { name });
        }
      }
    }
  }
  return out;
}

/** An entry's whole line, to remove it: [from, to, '']. */
function entryLine(text, entry) {
  const from = text.lastIndexOf('\n', entry.at - 1) + 1;
  const eol = text.indexOf('\n', entry.at);
  return [from, eol < 0 ? text.length : eol + 1, ''];
}

/** The text with check `id` (from missionChecks) fixed; the text as it is when it can't be. */
export function fixCheck(text, id) {
  const check = missionChecks(text).find((c) => c.id === id);
  if (!check?.fix) return text;
  const tree = blkTree(text);
  const t = triggerNodes(tree).find((x) => x.node.name === check.trigger && x.path.join('/') === check.path.join('/'));
  if (!t) return text;
  const actions = child(t.node, 'actions');
  if (check.code === 'respawn-screen-wait' || check.code === 'next-round-wait') {
    const need = check.code === 'respawn-screen-wait' ? RESPAWN_SCREEN_WAIT : NEXT_ROUND_WAIT;
    const item = actions.children[check.index];
    const prev = actions.children[check.index - 1];
    // Lengthen the wait just before it, or put one there.
    if (prev?.name === 'wait') {
      const e = prev.entries.find((x) => x.key === 'time');
      const time = waitOf(prev) + (need - check.seconds);
      return e ? setEntry(text, e, Math.round(time * 1000) / 1000) : addEntry(text, prev, 'time', 'r', need);
    }
    return insertBlock(text, actions, 'wait', [['time', 'r', need - check.seconds]], item);
  }
  if (check.code === 'respawn-poll') {
    const periodic = child(child(t.node, 'events'), 'periodicEvent');
    const e = periodic.entries.find((x) => x.key === 'time');
    return e ? setEntry(text, e, RESPAWN_POLL) : addEntry(text, periodic, 'time', 'r', RESPAWN_POLL);
  }
  if (check.code === 'self-disable-midway') {
    // Take itself out of that triggerDisable (the whole block when it names only itself).
    const disable = child(t.node, check.section)?.children[check.index];
    if (!disable) return text;
    const own = disable.entries.filter((e) => e.key === 'target' && e.value === t.node.name);
    if (own.length === disable.entries.length) return removeBlock(text, disable);
    return replaceRanges(text, own.map((e) => entryLine(text, e)));
  }
  if (check.code === 'noop-var-modify') {
    const item = child(t.node, check.section)?.children[check.index];
    return item ? removeBlock(text, item) : text;
  }
  return text;
}

/** The text with every fixable check fixed (one at a time, as each fix moves the lines after it). */
export function fixAllChecks(text) {
  let out = text;
  for (let guard = 0; guard < 200; guard++) {
    const next = missionChecks(out).find((c) => c.fix);
    if (!next) return out;
    const fixed = fixCheck(out, next.id);
    if (fixed === out) return out;
    out = fixed;
  }
  return out;
}
