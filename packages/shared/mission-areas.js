// Where things are in a mission, for the mission editor's map: the areas
// (spawn points, battle areas, capture zones ...) and the units, with what
// each area is used for (found from the triggers that use it), and moving,
// turning and resizing them. An edit changes only the object's tm:m line.
//
// A tm:m is four rows: the object's own x, y and z axes (their lengths are
// an area's half sizes: a Sphere's or Cylinder's radius, a Box's half width)
// and its position [x, altitude, z]. World x is east, z north.

import { matrixText, num, replaceRanges } from './mission-blk.js';
import { at, blkTree, valueOf, valuesOf } from './mission-tree.js';

const MATRIX = /\[([^\[\]]*)\]/g;

/** tm:m entry → { rows, tokens, entry }, or null. */
function matrixOfEntry(e) {
  if (!e || e.type !== 'm') return null;
  const tokens = [...e.raw.matchAll(MATRIX)].map((m) => m[1].split(',').map((x) => x.trim()));
  const rows = tokens.map((r) => r.map(Number));
  if (rows.length !== 4 || rows.some((r) => r.length !== 3 || r.some((n) => !Number.isFinite(n)))) return null;
  return { rows, tokens, entry: { valueStart: e.valueStart, valueEnd: e.valueEnd } };
}

const len = (r) => Math.hypot(r[0], r[1], r[2]);
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
/** Compass heading (0 = north, 90 = east) of a row's horizontal direction. */
const heading = (r) => ((Math.atan2(r[0], r[2]) * 180) / Math.PI + 360) % 360;

// What an area is for: the trigger actions that use it ([action, key, role]).
const USES = [
  ['missionMarkAsRespawnPoint', 'target', 'spawn'],
  ['missionMarkAsCaptureZone', 'target', 'capture'],
  ['missionBattleArea', 'area', 'battle'],
  ['missionMarkAsRearmZone', 'target', 'rearm'],
  ['missionMarkAsLandingZone', 'target', 'rearm'],
];
// Otherwise by the name the mission maker gave it.
/** @type {[RegExp, string][]} */
const NAMED = [
  [/spawn/i, 'spawn'],
  [/destr|kill|border/i, 'border'],
  [/battle_?area/i, 'battle'],
  [/capture|zone/i, 'capture'],
  [/rearm|repair/i, 'rearm'],
];

/** Each area name → { roles: Set, team } from the triggers' actions. */
function areaUses(tree) {
  const out = {};
  const walk = (n) => {
    for (const c of n.children) {
      const use = USES.find(([action]) => action === c.name);
      if (use) {
        const [, key, role] = use;
        const team = valueOf(c, 'team');
        for (const name of valuesOf(c, key)) {
          out[name] ??= { roles: new Set(), team: null };
          // missionBattleArea with killArea: the out-of-bounds border.
          out[name].roles.add(role === 'battle' && valueOf(c, 'killArea') === true ? 'border' : role);
          if (team === 'A' || team === 'B') out[name].team = team === 'A' ? 1 : 2;
        }
      }
      walk(c);
    }
  };
  const triggers = at(tree, ['triggers']);
  if (triggers) walk(triggers);
  return out;
}

// The role an area is drawn as when it has several.
const ROLE_ORDER = ['spawn', 'border', 'battle', 'capture', 'rearm'];

const teamOfName = (name) => {
  const m = /(?:^|[_\W])t([12])(?:[_\W]|$)|team_?([ab12])/i.exec(name);
  if (!m) return null;
  const t = (m[1] || m[2]).toLowerCase();
  return t === '1' || t === 'a' ? 1 : 2;
};

/** A spawn/capture/... group: the name without its number ("t1_air_spawn_02" → "t1_air_spawn"). */
export const groupOf = (name) => String(name).replace(/[_\s-]*\d+$/, '');

/** One object's place from its matrix. */
function placeOf(m) {
  const [ax, ay, az, p] = m.rows;
  return {
    x: p[0],
    y: p[1],
    z: p[2],
    // Axes in the horizontal plane, for drawing: [east, north] per metre of the object's own x / z.
    ax: [ax[0], ax[2]],
    az: [az[0], az[2]],
    rx: len(ax),
    ry: len(ay),
    rz: len(az),
    heading: round(heading(ax)),
  };
}

/**
 * The mission's areas and units: { level, areas: [{ name, type, role, team,
 * roles, group, x, y, z, ax, az, rx, ry, rz, heading }], units: [{ name, kind,
 * unitClass, army, ...place }] }, or null when the file can't be read.
 * role (what it's drawn as; roles: every use found in the triggers): spawn,
 * battle, border, capture, rearm or other.
 */
export function missionAreas(text) {
  const tree = blkTree(text);
  if (!tree) return null;
  const uses = areaUses(tree);
  const areas = [];
  for (const a of at(tree, ['areas'])?.children || []) {
    const m = matrixOfEntry(a.entries.find((e) => e.key === 'tm'));
    if (!m) continue;
    const use = uses[a.name];
    const roles = use ? ROLE_ORDER.filter((r) => use.roles.has(r)) : [];
    const role = roles[0] || NAMED.find(([re]) => re.test(a.name))?.[1] || 'other';
    areas.push({ name: a.name, type: valueOf(a, 'type', 'Sphere'), role, roles, team: use?.team ?? teamOfName(a.name), group: groupOf(a.name), ...placeOf(m) });
  }
  const units = [];
  for (const u of at(tree, ['units'])?.children || []) {
    const m = matrixOfEntry(u.entries.find((e) => e.key === 'tm'));
    const name = valueOf(u, 'name');
    // A squad is a list of units, not a thing on the map.
    if (!m || !name || u.name === 'squad') continue;
    const props = u.children.find((c) => c.name === 'props');
    units.push({ name, kind: u.name, unitClass: valueOf(u, 'unit_class'), army: valueOf(props, 'army'), group: groupOf(name), ...placeOf(m) });
  }
  return { level: valueOf(at(tree, ['mission_settings', 'mission']), 'level'), areas, units };
}

/** The tm:m of area `name` (kind 'area') or unit `name` (kind 'unit'), or null. */
function matrixOf(text, kind, name) {
  const tree = blkTree(text);
  if (!tree) return null;
  if (kind === 'area') {
    const a = at(tree, ['areas', name]);
    return a ? matrixOfEntry(a.entries.find((e) => e.key === 'tm')) : null;
  }
  const u = (at(tree, ['units'])?.children || []).find((c) => valueOf(c, 'name') === name);
  return u ? matrixOfEntry(u.entries.find((e) => e.key === 'tm')) : null;
}

const rotateY = (r, deg) => {
  // Turning clockwise seen from above (compass heading grows): east → south.
  const t = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  return [r[0] * c + r[2] * s, r[1], -r[0] * s + r[2] * c];
};
const scaleTo = (r, length) => {
  const l = len(r);
  return l > 0 ? r.map((v) => (v * length) / l) : r;
};

/**
 * The text with objects changed. changes: [{ kind: 'area' | 'unit', name,
 * x, y, z (position), heading (compass degrees), rx, ry, rz (half sizes;
 * areas only) }], each value optional. Numbers that don't change keep their
 * text. Throws a message for people.
 */
export function placeObjects(text, changes) {
  let out = text;
  for (const c of changes) {
    const m = matrixOf(out, c.kind, c.name);
    if (!m) throw new Error(`找不到「${c.name}」`);
    const rows = m.rows.map((r) => [...r]);
    for (const [k, i] of [['x', 0], ['y', 1], ['z', 2]]) {
      if (c[k] === undefined) continue;
      if (!Number.isFinite(Number(c[k]))) throw new Error('位置必须是数字');
      rows[3][i] = Number(c[k]);
    }
    if (c.heading !== undefined) {
      if (!Number.isFinite(Number(c.heading))) throw new Error('朝向必须是数字');
      const delta = Number(c.heading) - heading(rows[0]);
      if (Math.abs(delta) > 1e-6) for (const i of [0, 1, 2]) rows[i] = rotateY(rows[i], delta);
    }
    if (c.kind === 'area') {
      for (const [k, i] of [['rx', 0], ['ry', 1], ['rz', 2]]) {
        if (c[k] === undefined) continue;
        const v = Number(c[k]);
        if (!Number.isFinite(v) || v <= 0) throw new Error('大小必须大于 0');
        rows[i] = scaleTo(rows[i], v);
      }
    }
    // Round what changed to millimetres; numbers that are the same keep their text.
    const fixed = rows.map((r, i) => r.map((v, j) => (v === m.rows[i][j] ? v : Number(num(v)))));
    out = replaceRanges(out, [[m.entry.valueStart, m.entry.valueEnd, matrixText(m, fixed)]]);
  }
  return out;
}
