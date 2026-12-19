// A mission's logic for the mission editor: its triggers (each one an
// event that decides when it is checked, conditions, and actions run in
// order or all at once, else-actions when the conditions fail), grouped in
// categories, and its variables; and small edits to them that change only
// the lines involved. Each block is named by its offset in the text (`at`),
// which the page passes back for an edit; every edit returns new text, and
// the page reads the triggers again from it.

import { replaceRanges } from './mission-blk.js';
import { addEntry, at, blkTree, child, insertBlock, moveBlock, removeBlock, setEntry, valueOf } from './mission-tree.js';

// What a trigger holds; anything else in it is a trigger meta key.
const SECTIONS = ['events', 'conditions', 'actions', 'else_actions'];
const META = new Set(['isCategory', 'is_enabled', 'comments']);

const paramsOf = (node) =>
  node.entries.map((e) => ({ key: e.key, type: e.type, value: e.value, raw: e.raw, at: e.at })).concat(
    // Blocks inside an item (tags{ tank:b=no }) as "tags.tank".
    node.children.flatMap((c) => c.entries.map((e) => ({ key: `${c.name}.${e.key}`, type: e.type, value: e.value, raw: e.raw, at: e.at }))),
  );

const itemOf = (node) => ({ type: node.name, at: node.start, params: paramsOf(node) });

function triggerOf(node, path) {
  const props = child(node, 'props');
  const sections = Object.fromEntries(SECTIONS.map((s) => [s, (child(node, s)?.children || []).map(itemOf)]));
  return {
    kind: 'trigger',
    name: node.name,
    at: node.start,
    path,
    enabled: valueOf(node, 'is_enabled', true),
    comments: valueOf(node, 'comments', ''),
    actionsType: valueOf(props, 'actionsType', 'PERFORM_ONE_BY_ONE'),
    conditionsType: valueOf(props, 'conditionsType', 'ALL'),
    enableAfterComplete: valueOf(props, 'enableAfterComplete', false),
    ...sections,
  };
}

const isTrigger = (node) => SECTIONS.some((s) => child(node, s)) || child(node, 'props');

/**
 * The mission's logic: { triggers: [category | trigger], variables: [{
 * name, type, value, at }] }. A category is { kind: 'category', name, at,
 * enabled, items: [...] }; a trigger is { kind: 'trigger', name, at, path
 * (its categories' names), enabled, comments, actionsType, conditionsType,
 * enableAfterComplete, events, conditions, actions, else_actions } with
 * items { type, at, params: [{ key, type, value, raw, at }] }. Null when the
 * file can't be read.
 */
export function missionLogic(text) {
  const tree = blkTree(text);
  if (!tree) return null;
  const walk = (node, path) =>
    node.children.map((c) => {
      if (valueOf(c, 'isCategory') === true || (!isTrigger(c) && c.children.length)) {
        return { kind: 'category', name: c.name, at: c.start, enabled: valueOf(c, 'is_enabled', true), items: walk(c, [...path, c.name]) };
      }
      return triggerOf(c, path);
    });
  const triggers = at(tree, ['triggers']);
  const vars = at(tree, ['variables']);
  return {
    triggers: triggers ? walk(triggers, []) : [],
    variables: (vars?.entries || []).map((e) => ({ name: e.key, type: e.type, value: e.value, at: e.at })),
  };
}

/** Every trigger (not categories), in file order, with `enabled` false when a category above it is off. */
export function flatTriggers(logic) {
  const out = [];
  const walk = (items, on) => {
    for (const t of items) {
      if (t.kind === 'category') walk(t.items, on && t.enabled);
      else out.push({ ...t, enabled: on && t.enabled, ownEnabled: t.enabled });
    }
  };
  walk(logic?.triggers || [], true);
  return out;
}

// ---- Edits. `at` is a block's or entry's offset from missionLogic. ----

function nodeAt(tree, offset) {
  const walk = (n) => {
    for (const c of n.children) {
      if (c.start === offset) return c;
      if (c.start < offset && offset < c.close) return walk(c);
    }
    return null;
  };
  return walk(tree);
}
function entryAt(tree, offset) {
  const walk = (n) => {
    const e = n.entries.find((x) => x.at === offset);
    if (e) return e;
    for (const c of n.children) if (c.open < offset && offset < c.close) return walk(c);
    return null;
  };
  return walk(tree);
}
const read = (text) => {
  const tree = blkTree(text);
  if (!tree) throw new Error('文件读不出来，请先在「原文」里改好');
  return tree;
};
const gone = () => new Error('文件已经变了，请刷新后再改');

/** The text with the entry at `offset` set to `value` (its own type). */
export function setParam(text, offset, value) {
  const e = entryAt(read(text), offset);
  if (!e) throw gone();
  return setEntry(text, e, value);
}

/** The text with a block's entry `key` set (added when the block has none). */
export function setBlockValue(text, offset, key, type, value) {
  const node = nodeAt(read(text), offset);
  if (!node) throw gone();
  const e = node.entries.find((x) => x.key === key);
  return e ? setEntry(text, e, value) : addEntry(text, node, key, type, value);
}

/** A trigger's or category's is_enabled. */
export const setEnabled = (text, offset, on) => setBlockValue(text, offset, 'is_enabled', 'b', Boolean(on));

/** A trigger's props{} entry (actionsType, conditionsType, enableAfterComplete). */
export function setTriggerProp(text, offset, key, value) {
  const node = nodeAt(read(text), offset);
  if (!node) throw gone();
  const props = child(node, 'props');
  const type = key === 'enableAfterComplete' ? 'b' : 't';
  if (!props) return insertBlock(text, node, 'props', [[key, type, value]], node.children[0] || null);
  const e = props.entries.find((x) => x.key === key);
  return e ? setEntry(text, e, value) : addEntry(text, props, key, type, value);
}

/** The text without the item (event, condition or action) at `offset`. */
export function removeItem(text, offset) {
  const node = nodeAt(read(text), offset);
  if (!node) throw gone();
  return removeBlock(text, node);
}

/** The text with the item at `offset` one place up (-1) or down (+1). */
export function moveItem(text, offset, step) {
  const node = nodeAt(read(text), offset);
  if (!node) throw gone();
  return moveBlock(text, node, step);
}

/** The text with a wait{ time } action before the item at `offset`. */
export function addWaitBefore(text, offset, seconds) {
  const node = nodeAt(read(text), offset);
  if (!node) throw gone();
  return insertBlock(text, node.parent, 'wait', [['time', 'r', seconds]], node);
}

/** The text with a wait{ time } action at the end of a trigger's actions (or else_actions). */
export function addWaitAtEnd(text, triggerAt, section = 'actions', seconds = 1) {
  const node = nodeAt(read(text), triggerAt);
  const list = node && child(node, section);
  if (!list) throw gone();
  return insertBlock(text, list, 'wait', [['time', 'r', seconds]]);
}

/** The text with another `key` value added to the item at `offset` (one more target:t="..."). */
export function addParamValue(text, offset, key, type, value) {
  const node = nodeAt(read(text), offset);
  if (!node) throw gone();
  return addEntry(text, node, key, type, value);
}

/** The text without the entry at `offset` (one of several target:t lines). */
export function removeParam(text, offset) {
  const e = entryAt(read(text), offset);
  if (!e) throw gone();
  const from = text.lastIndexOf('\n', e.at - 1) + 1;
  const eol = text.indexOf('\n', e.at);
  return replaceRanges(text, [[from, eol < 0 ? text.length : eol + 1, '']]);
}
