#!/usr/bin/env node
// Builds apps/web/static/wt-maps/<level>.json: a light copy of each War
// Thunder map's terrain for the replay view (contour lines, water, runways),
// from the dataset of github.com/ShioUmiusi/WT-MAP-ANALYZE (MIT; terrain
// derived from the game's level files, which are Gaijin Entertainment's).
// Its coordinates are the replay's own world metres: x east, its y is the
// replay's z (north). Run after the dataset changes:
//   node tools/wt-maps/build-maps.mjs path/to/WT-MAP-ANALYZE/dataset
//
// Per map: { map, b: [minX, minY, maxX, maxY] (the whole level), wl: water
// level (m) or null, c: [[elev, line, ...], ...] (contours, at most about
// MAX_LEVELS heights), w: [line, ...] (water outlines), r: [[x0, y0, x1, y1,
// width, altitude]] (runways), h: ground heights or absent: { n: [columns,
// rows] (cells over b, row 0 at minY), lo, hi: metres, d: base64 bytes, one
// per cell, row by row, height = lo + byte / 255 × (hi − lo) } }; a line is
// whole metres [x0, y0, dx1, dy1, dx2, ...]: the first point, then each step
// from the one before.
//
// The dataset has contour lines, not the height grid they were drawn from, so
// heights are rebuilt from them (`heights`): a cell takes the height of the
// nearest contour, moved toward the nearest neighbouring level by how far it
// is between the two. Good to about a contour interval.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node tools/wt-maps/build-maps.mjs path/to/WT-MAP-ANALYZE/dataset');
  process.exit(1);
}
const MAX_LEVELS = 8; // contour heights kept per map
const MAX_POINTS = 6000; // points per map, about (the tolerance grows until it fits)

/** Douglas–Peucker on a flat [x0, y0, x1, y1, ...] list; returns a flat list. */
function simplify(flat, tol) {
  const n = flat.length / 2;
  if (n <= 2) return flat;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay, bx, by] = [flat[2 * a], flat[2 * a + 1], flat[2 * b], flat[2 * b + 1]];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1;
    let far = 0;
    for (let i = a + 1; i < b; i++) {
      const px = flat[2 * i] - ax;
      const py = flat[2 * i + 1] - ay;
      let d2;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        const cr = px * dy - py * dx;
        d2 = (cr * cr) / len2;
      }
      if (d2 > far) (far = d2), (best = i);
    }
    if (best >= 0 && far > t2) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(Math.round(flat[2 * i]), Math.round(flat[2 * i + 1]));
  return out;
}

const GRID = 160; // height cells along the longer side, at most
const MIN_CELL = 32; // metres

/** Squared distance transform (Felzenszwalb) of a grid: 0 where `on`, else Infinity; in place, cells². */
function distance2(f, w, h) {
  const n = Math.max(w, h);
  const z = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const g = new Float64Array(n);
  const d = new Float64Array(n);
  const pass = (len, get, set) => {
    for (let q = 0; q < len; q++) g[q] = get(q);
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      if (g[q] === Infinity) continue;
      if (g[v[k]] === Infinity) {
        v[k] = q;
        continue;
      }
      let s;
      for (;;) {
        s = (g[q] + q * q - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        if (s <= z[k] && k > 0) k--;
        else break;
      }
      if (s <= z[k]) {
        v[k] = q;
        continue;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      d[q] = g[v[k]] === Infinity ? Infinity : (q - v[k]) * (q - v[k]) + g[v[k]];
    }
    for (let q = 0; q < len; q++) set(q, d[q]);
  };
  for (let x = 0; x < w; x++) pass(h, (y) => f[y * w + x], (y, val) => (f[y * w + x] = val));
  for (let y = 0; y < h; y++) pass(w, (x) => f[y * w + x], (x, val) => (f[y * w + x] = val));
  return f;
}

/** Ground heights from contour levels ([{ elev, lines }]) over bounds lb: { n, lo, hi, d } or null. */
function heights(levels, lb, floor) {
  const spanX = lb.maxX - lb.minX;
  const spanY = lb.maxY - lb.minY;
  const cell = Math.max(Math.max(spanX, spanY) / GRID, MIN_CELL);
  const w = Math.max(2, Math.round(spanX / cell));
  const h = Math.max(2, Math.round(spanY / cell));
  const sx = spanX / w;
  const sy = spanY / h;
  const lv = levels.map((l) => l.elev).sort((a, b) => a - b);
  if (!lv.length) return null;
  // per level, distance (cells) from each cell centre to its lines
  const dist = lv.map((elev) => {
    const f = new Float64Array(w * h).fill(Infinity);
    for (const lvl of levels) {
      if (lvl.elev !== elev) continue;
      for (const l of lvl.lines) {
        for (let i = 0; i + 3 < l.length; i += 2) {
          const ax = (l[i] - lb.minX) / sx - 0.5;
          const ay = (l[i + 1] - lb.minY) / sy - 0.5;
          const bx = (l[i + 2] - lb.minX) / sx - 0.5;
          const by = (l[i + 3] - lb.minY) / sy - 0.5;
          const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
          for (let s = 0; s <= steps; s++) {
            const cx = Math.round(ax + ((bx - ax) * s) / steps);
            const cy = Math.round(ay + ((by - ay) * s) / steps);
            if (cx >= 0 && cy >= 0 && cx < w && cy < h) f[cy * w + cx] = 0;
          }
        }
      }
    }
    return distance2(f, w, h);
  });
  const out = new Float64Array(w * h);
  const step = lv.length > 1 ? lv[1] - lv[0] : 10;
  for (let c = 0; c < w * h; c++) {
    let k = -1;
    for (let j = 0; j < lv.length; j++) if (dist[j][c] < Infinity && (k < 0 || dist[j][c] < dist[k][c])) k = j;
    if (k < 0) {
      out[c] = floor;
      continue;
    }
    const d1 = Math.sqrt(dist[k][c]);
    const up = k + 1 < lv.length ? Math.sqrt(dist[k + 1][c]) : Infinity;
    // below the lowest line: the low ground (water or the map's floor)
    const down = k > 0 ? Math.sqrt(dist[k - 1][c]) : Infinity;
    let toward;
    let dn;
    if (up <= down) (toward = k + 1 < lv.length ? lv[k + 1] : lv[k] + step / 2), (dn = up);
    else (toward = lv[k - 1]), (dn = down);
    if (k === 0 && down === Infinity && up === Infinity) (toward = Math.max(floor, lv[0] - step)), (dn = d1 + 4);
    out[c] = dn === Infinity || d1 === 0 ? lv[k] : lv[k] + ((toward - lv[k]) * d1) / (d1 + dn);
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of out) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  lo = Math.floor(lo);
  hi = Math.max(Math.ceil(hi), lo + 1);
  const bytes = Buffer.alloc(w * h);
  for (let c = 0; c < w * h; c++) bytes[c] = Math.round(((out[c] - lo) / (hi - lo)) * 255);
  return { n: [w, h], lo, hi, d: bytes.toString('base64') };
}

const lineLength = (flat) => {
  let s = 0;
  for (let i = 2; i < flat.length; i += 2) s += Math.hypot(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
  return s;
};

const outDir = join(dirname(fileURLToPath(import.meta.url)), '../../apps/web/static/wt-maps');
mkdirSync(outDir, { recursive: true });
const list = [];
let total = 0;
for (const file of readdirSync(join(dir, 'contours')).sort()) {
  const m = /^(.+)_contours\.json$/.exec(file);
  if (!m) continue;
  const doc = JSON.parse(readFileSync(join(dir, 'contours', file), 'utf8'));
  const meta = doc.meta || {};
  if (meta.crs !== 'replay-world-meters' || meta.map !== m[1]) continue;
  const lb = meta.levelBounds || meta.bounds;
  const span = Math.max(lb.maxX - lb.minX, lb.maxY - lb.minY);
  // heights: every k-th level so at most MAX_LEVELS stay
  const levels = (doc.contours || []).filter((c) => c.lines?.length);
  const step = Math.max(1, Math.ceil(levels.length / MAX_LEVELS));
  const kept = levels.filter((_, i) => (i + 1) % step === 0 || levels.length <= MAX_LEVELS);
  let tol = span / 4000;
  let c;
  let points;
  for (;;) {
    const minLen = tol * 8; // drop little rings and stubs
    c = kept
      .map((lvl) => [Math.round(lvl.elev), ...lvl.lines.filter((l) => lineLength(l) >= minLen).map((l) => simplify(l, tol)).filter((l) => l.length >= 4)])
      .filter((lvl) => lvl.length > 1);
    points = c.reduce((s, lvl) => s + lvl.slice(1).reduce((t, l) => t + l.length / 2, 0), 0);
    if (points <= MAX_POINTS) break;
    tol *= 1.4;
  }
  const w = (doc.water || []).filter((l) => lineLength(l) >= tol * 8).map((l) => simplify(l, tol)).filter((l) => l.length >= 6);
  const r = (doc.airfields || [])
    .filter((a) => a.kind === 'runway' && Array.isArray(a.ends) && a.ends.length === 2)
    .map((a) => [...a.ends[0].map(Math.round), ...a.ends[1].map(Math.round), Math.round(a.widthM || 60), Math.round(a.altM ?? 0)]);
  // lines stored as the first point, then steps from point to point (shorter numbers)
  const delta = (l) => l.map((v, i) => (i < 2 ? v : v - l[i - 2]));
  const out = {
    map: m[1],
    b: [lb.minX, lb.minY, lb.maxX, lb.maxY].map(Math.round),
    wl: meta.waterLevel ?? null,
    c: c.map(([elev, ...lines]) => [elev, ...lines.map(delta)]),
    w: w.map(delta),
    r,
  };
  const ground = heights(levels, lb, meta.waterLevel ?? meta.heightMin ?? 0);
  if (ground) out.h = ground;
  const text = JSON.stringify(out);
  writeFileSync(join(outDir, `${m[1]}.json`), text);
  total += text.length;
  list.push(m[1]);
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify({ source: 'github.com/ShioUmiusi/WT-MAP-ANALYZE (MIT)', maps: list }));
console.log(`${list.length} maps, ${(total / 1e6).toFixed(1)} MB -> ${outDir}`);
