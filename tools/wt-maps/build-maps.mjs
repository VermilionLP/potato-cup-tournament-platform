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
// width, altitude]] (runways) }; a line is whole metres [x0, y0, dx1, dy1, dx2, ...]:
// the first point, then each step from the one before.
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
  const text = JSON.stringify(out);
  writeFileSync(join(outDir, `${m[1]}.json`), text);
  total += text.length;
  list.push(m[1]);
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify({ source: 'github.com/ShioUmiusi/WT-MAP-ANALYZE (MIT)', maps: list }));
console.log(`${list.length} maps, ${(total / 1e6).toFixed(1)} MB -> ${outDir}`);
