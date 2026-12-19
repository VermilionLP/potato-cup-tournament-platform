// A mission file (.blk text) as a tree of blocks with their entries, for the
// mission editor's map and logic views (mission-areas.js,
// mission-triggers.js, mission-checks.js). Every block and entry keeps its
// offsets in the text, so an edit replaces only the characters it changes
// and the rest of the file stays byte for byte (like mission-blk.js).

import { decode, encode, entriesOf, missionProblems, num, replaceRanges, scanBlocks } from './mission-blk.js';

/**
 * The file's blocks as a tree: { name, start, open, close, depth, parent,
 * children: [node], entries: [{ key, type, raw, value, at, valueStart,
 * valueEnd }] }. The root is a node named '' that holds the top blocks.
 * Null when the file can't be read.
 */
export function blkTree(text) {
  if (missionProblems(text).length) return null;
  const { blocks } = scanBlocks(text);
  const nodes = blocks.map((b) => ({ name: b.name, start: b.start, open: b.open, close: b.close, depth: b.depth, parent: null, children: [], entries: [] }));
  const root = { name: '', start: 0, open: -1, close: text.length, depth: -1, parent: null, children: [], entries: [] };
  blocks.forEach((b, i) => {
    const parent = b.parent === null ? root : nodes[b.parent];
    nodes[i].parent = parent;
    parent.children.push(nodes[i]);
    nodes[i].entries = entriesOf(text, blocks, b).map((e) => ({ ...e, value: decode(e.type, e.raw) }));
  });
  return root;
}

/** The child block called `name` (the first), or null. */
export const child = (node, name) => node?.children.find((c) => c.name === name) || null;
/** The node at a path of names from `node`, or null. */
export const at = (node, path) => path.reduce((n, name) => child(n, name), node);
/** The first entry `key`'s value, or `fallback`. */
export const valueOf = (node, key, fallback = null) => {
  const e = node?.entries.find((x) => x.key === key);
  return e ? e.value : fallback;
};
/** Every value of entry `key` (target:t="a" target:t="b" → ['a', 'b']). */
export const valuesOf = (node, key) => (node?.entries || []).filter((x) => x.key === key).map((x) => x.value);

const newline = (text) => (text.includes('\r\n') ? '\r\n' : '\n');
const indentOf = (text, offset) => {
  const from = text.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*/.exec(text.slice(from))[0];
};

/** The whole lines a block takes: from its line's start to after its "}" line. */
function coreLines(text, node) {
  const from = text.lastIndexOf('\n', node.start - 1) + 1;
  const to = text.indexOf('\n', node.close);
  return [from, to < 0 ? text.length : to + 1];
}

/** A block's lines with one blank line next to it (after it, else before it), to remove it cleanly. */
export function blockLines(text, node) {
  let [from, to] = coreLines(text, node);
  const after = /^[ \t]*\r?\n/.exec(text.slice(to));
  if (after) return [from, to + after[0].length];
  const before = /\r?\n[ \t]*\r?\n$/.exec(text.slice(0, from));
  if (before) from -= before[0].length - (before[0].startsWith('\r') ? 2 : 1);
  return [from, to];
}

/** A value written the way the file writes its type. */
export function encodeValue(type, value) {
  if (type === 'r') {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('必须是数字');
    return num(n);
  }
  if (type === 'i') {
    const n = Number(value);
    if (!Number.isInteger(n)) throw new Error('必须是整数');
    return String(n);
  }
  if (type === 't') {
    const s = String(value ?? '');
    if (/["\n\r]/.test(s)) throw new Error('文字里不能有引号或换行');
    return encode('t', s);
  }
  if (type === 'b') return encode('b', Boolean(value));
  throw new Error(`不能修改 ${type} 类型的值`);
}

/** The text with one entry's value replaced (`entry` from blkTree). */
export function setEntry(text, entry, value) {
  return replaceRanges(text, [[entry.valueStart, entry.valueEnd, encodeValue(entry.type, value)]]);
}

/**
 * The text with a `key:type=value` line added to a block: after its last
 * entry with the same key, else as its first line.
 */
export function addEntry(text, node, key, type, value) {
  const nl = newline(text);
  const same = node.entries.filter((e) => e.key === key);
  const line = (indent) => `${indent}${key}:${type}=${encodeValue(type, value)}`;
  if (same.length) {
    const last = same[same.length - 1];
    const eol = text.indexOf('\n', last.at);
    const pos = eol < 0 ? text.length : eol + 1;
    return replaceRanges(text, [[pos, pos, `${line(last.indent)}${nl}`]]);
  }
  const indent = node.entries[0]?.indent ?? `${indentOf(text, node.start)}  `;
  const eol = text.indexOf('\n', node.open);
  if (eol < 0 || eol > node.close) {
    // name{} on one line: open it up.
    const closeIndent = indentOf(text, node.start);
    return replaceRanges(text, [[node.open + 1, node.close, `${nl}${line(indent)}${nl}${closeIndent}`]]);
  }
  return replaceRanges(text, [[eol + 1, eol + 1, `${line(indent)}${nl}`]]);
}

/** The text without a block (its whole lines). */
export function removeBlock(text, node) {
  const [from, to] = blockLines(text, node);
  return text.slice(0, from) + text.slice(to);
}

/**
 * A new block for `parent` written as text: `name{ entries }`, indented one
 * step in from `parent`, with the file's line ends and a blank line after.
 * entries: [[key, type, value]].
 */
function blockText(text, parent, name, entries, indent) {
  const nl = newline(text);
  if (!entries.length) return `${indent}${name}{}${nl}${nl}`;
  return [`${indent}${name}{`, ...entries.map(([k, t, v]) => `${indent}  ${k}:${t}=${encodeValue(t, v)}`), `${indent}}`, '', ''].join(nl);
}

/**
 * The text with a new block in `parent`: before the child `before` (a
 * node), or as its last child. entries: [[key, type, value]].
 */
export function insertBlock(text, parent, name, entries, before = null) {
  const nl = newline(text);
  if (before) {
    const from = text.lastIndexOf('\n', before.start - 1) + 1;
    return replaceRanges(text, [[from, from, blockText(text, parent, name, entries, indentOf(text, before.start))]]);
  }
  const last = parent.children[parent.children.length - 1];
  const indent = last ? indentOf(text, last.start) : `${indentOf(text, parent.start)}  `;
  const closeLine = text.lastIndexOf('\n', parent.close - 1) + 1;
  if (closeLine <= parent.open) {
    // parent{} on one line: open it up.
    const body = blockText(text, parent, name, entries, indent).replace(new RegExp(`${nl}${nl}$`), nl);
    return replaceRanges(text, [[parent.open + 1, parent.close, `${nl}${body}${indentOf(text, parent.start)}`]]);
  }
  // After the last child: keep the blank line between blocks.
  const sep = last && !/\n[ \t]*\r?\n[ \t]*$/.test(text.slice(0, closeLine)) ? nl : '';
  return replaceRanges(text, [[closeLine, closeLine, sep + blockText(text, parent, name, entries, indent).replace(new RegExp(`${nl}$`), '')]]);
}

/** The text with a block moved one place up (-1) or down (+1) among its siblings. */
export function moveBlock(text, node, step) {
  const siblings = node.parent.children;
  const i = siblings.indexOf(node);
  const j = i + step;
  if (j < 0 || j >= siblings.length) return text;
  const [a, b] = step < 0 ? [siblings[j], node] : [node, siblings[j]];
  const [aFrom, aTo] = coreLines(text, a);
  const [bFrom, bTo] = coreLines(text, b);
  // Swap the two blocks' lines (with what lies between them kept in place).
  const aText = text.slice(aFrom, aTo);
  const bText = text.slice(bFrom, bTo);
  return text.slice(0, aFrom) + bText + text.slice(aTo, bFrom) + aText + text.slice(bTo);
}
