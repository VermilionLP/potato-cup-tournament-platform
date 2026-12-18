// A map's terrain for the flight path view (ReplayTracks.svelte):
// /wt-maps/<level>.json, made by tools/wt-maps/build-maps.mjs from
// WT-MAP-ANALYZE: contour lines at their heights, water outlines at the
// water level, runways, and a grid of ground heights; in the replay's world
// metres (their y is the replay's z).

/**
 * The map called `name` with its ground heights decoded (`h.grid`), or null
 * when there is none.
 * @param {string} name
 */
export async function loadMap(name) {
  if (!/^[\w-]+$/.test(name) || typeof fetch === "undefined") return null;
  const d = await fetch(`/wt-maps/${name}.json`).then((r) => (r.ok ? r.json() : null));
  if (d?.map !== name) return null;
  if (d.h?.d && typeof atob === "function") d.h.grid = decodeHeights(d.h);
  return d;
}

/** Ground heights: bytes, one per cell (see build-maps.mjs), smoothed a little (3 × 3 average). */
function decodeHeights(h) {
  const raw = Uint8Array.from(atob(h.d), (ch) => ch.charCodeAt(0));
  const [w, n] = h.n;
  const g = new Float32Array(w * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < w; i++) {
      let sum = 0;
      let k = 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const [a, b] = [i + di, j + dj];
          if (a >= 0 && b >= 0 && a < w && b < n) (sum += raw[b * w + a]), k++;
        }
      g[j * w + i] = h.lo + (sum / k / 255) * (h.hi - h.lo);
    }
  return g;
}

/** The ground's height (m) at x, z, from the map's height grid (bilinear), or null. */
export function groundAt(map, x, z) {
  const h = map?.h;
  if (!h?.grid) return null;
  const [w, n] = h.n;
  const [x0, z0, x1, z1] = map.b;
  const fx = Math.max(0, Math.min(w - 1, ((x - x0) / (x1 - x0)) * w - 0.5));
  const fz = Math.max(0, Math.min(n - 1, ((z - z0) / (z1 - z0)) * n - 0.5));
  const i = Math.min(w - 2, Math.floor(fx));
  const j = Math.min(n - 2, Math.floor(fz));
  const u = fx - i;
  const v = fz - j;
  const g = h.grid;
  return (g[j * w + i] * (1 - u) + g[j * w + i + 1] * u) * (1 - v) + (g[(j + 1) * w + i] * (1 - u) + g[(j + 1) * w + i + 1] * u) * v;
}

/** A stored line ([x0, y0, dx, dy, ...]) as points [t, x, z, altitude]. */
function mapLine(l, alt) {
  const out = [];
  let [x, y] = [0, 0];
  for (let i = 0; i + 1 < l.length; i += 2) {
    x = i ? x + l[i] : l[i];
    y = i ? y + l[i + 1] : l[i + 1];
    out.push([0, x, y, alt]);
  }
  return out;
}

/**
 * The map's lines as points [t, x, z, altitude]: contours (`k`: 0 lowest
 * to 1 highest), water outlines and runways ({ pts, w }).
 */
export function terrainLines(map) {
  const lo = map.c.length ? map.c[0][0] : 0;
  const hi = map.c.length ? map.c[map.c.length - 1][0] : 1;
  return {
    contours: map.c.map(([elev, ...lines]) => ({ k: hi > lo ? (elev - lo) / (hi - lo) : 0, lines: lines.map((l) => mapLine(l, elev)) })),
    water: (map.w || []).map((l) => mapLine(l, map.wl ?? 0)),
    runways: (map.r || []).map(([x0, z0, x1, z1, w, alt]) => ({ pts: [[0, x0, z0, alt], [0, x1, z1, alt]], w })),
  };
}

export const SHADES = 12; // shades of the ground (classes tb0–tb11 in ReplayTracks.svelte)
const LIGHT = (() => {
  const l = [-0.5, 0.75, 0.45];
  const n = Math.hypot(...l);
  return l.map((c) => c / n);
})();

/**
 * The ground's relief as a mesh of `n` × `n` cells over the square `half`
 * metres around (cx, cz) (cut to the map), at the heights of the map's
 * grid (`ground` where it has none): { pts: [[0, x, z, altitude]], cells:
 * [{ c: the corners' indexes in pts, o: shade 0 – SHADES-1 }] }, each cell
 * shaded by its slope to a light from the north-west; null outside the map.
 */
export function terrainMesh(map, { cx, cz, half, n, ground }) {
  const [bx0, bz0, bx1, bz1] = map.b;
  const x0 = Math.max(bx0, cx - half);
  const x1 = Math.min(bx1, cx + half);
  const z0 = Math.max(bz0, cz - half);
  const z1 = Math.min(bz1, cz + half);
  if (x1 <= x0 || z1 <= z0) return null;
  const pts = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const z = z0 + ((z1 - z0) * j) / n;
      pts.push([0, x, z, groundAt(map, x, z) ?? ground]);
    }
  const lo = Math.min(...pts.map((p) => p[3]));
  const hi = Math.max(...pts.map((p) => p[3]), lo + 1);
  const cells = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const c = [j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i];
      const [a, b, e, d] = c.map((k) => pts[k]);
      // slope: height change per metre along x and z, so the normal (−dx, 1, −dz)
      const dx = (b[3] + e[3] - a[3] - d[3]) / 2 / (b[1] - a[1]);
      const dz = (d[3] + e[3] - a[3] - b[3]) / 2 / (d[2] - a[2]);
      const len = Math.hypot(dx, 1, dz);
      const lit = (-dx * LIGHT[0] + LIGHT[1] - dz * LIGHT[2]) / len;
      const k = ((a[3] + b[3] + e[3] + d[3]) / 4 - lo) / (hi - lo);
      const o = Math.max(0.06, Math.min(0.7, 0.1 + 0.15 * k + 1.1 * (LIGHT[1] - lit)));
      cells.push({ c, o: Math.round(((o - 0.06) / 0.64) * (SHADES - 1)) });
    }
  return { pts, cells };
}
