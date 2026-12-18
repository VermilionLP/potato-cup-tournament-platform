<script>
  // Flight paths of a replay (summary.tracks, from the aircraft's flight
  // state packets: @potato-cup/shared/wrpl.js) in a 3D scene: drag to turn
  // the camera, wheel / pinch buttons to zoom, presets for an angled, side
  // and top view, and the height optionally stretched so climbs and dives
  // stand out. A time slider (with play) shows each aircraft's path so far,
  // where it is then (a line down to the ground marks its height, with
  // height and speed listed) and the kills up to then (✕ where the victim
  // was). `at` (seconds) is bindable so the kill timeline can move it.
  // Drawn as SVG with an orthographic camera; no map picture under it (the
  // game's map images and their bounds are not on this site), only a grid
  // at ground level. Battles played as several rounds (custom duels: all
  // aircraft back at their spawns together, `trackRounds`) can show every
  // round, the round at the slider's time, or picked rounds; the camera can
  // follow one aircraft (and turn with its heading), or ride behind it as
  // in the game (a perspective camera: drag to look around it, wheel for
  // distance). Paths and moving aircraft follow curves between samples
  // (`trackAt`, `smoothPiece`).
  import { onDestroy, onMount, untrack } from "svelte";
  import { loadFlightTable } from "#lib/vehicles/wt-units.js";
  import { airData, flapsLimit, attitude, attitudeAt, cameraAt, clockLabel, weaponLabel, controlsAt, controlsLabel, modelFor, planeModel, smoothPiece, trackAt, trackRounds } from "#lib/replay/replays.js";
  import PlayIcon from "@lucide/svelte/icons/play";
  import PauseIcon from "@lucide/svelte/icons/pause";
  import ZoomInIcon from "@lucide/svelte/icons/zoom-in";
  import ZoomOutIcon from "@lucide/svelte/icons/zoom-out";

  let { tracks = [], kills = [], weapons = [], players = [], vehicleName = (unit) => unit, duration = null, at = $bindable(0), highlight = {}, level = "", autoplay = false } = $props();

  const TEAM_STROKE = { 1: "stroke-sky-500", 2: "stroke-rose-500" };
  const TEAM_FILL = { 1: "fill-sky-500", 2: "fill-rose-500" };
  const TEAM_BORDER = { 1: "border-sky-500", 2: "border-rose-500" };
  const TEAM_TEXT = { 1: "text-sky-600 dark:text-sky-400", 2: "text-rose-600 dark:text-rose-400" };
  const nameOf = (t) => (t.name ? (highlight[t.id] && highlight[t.id] !== t.name ? `${t.name}（${highlight[t.id]}）` : t.name) : `#${t.slot}`);

  // Pieces: runs of points [t, x, z, altitude] without a break (null).
  const pieces = $derived(
    tracks.map((t) => {
      const out = [];
      let cur = [];
      for (const p of t.points) {
        if (p) cur.push(p);
        else if (cur.length) (out.push(cur), (cur = []));
      }
      if (cur.length) out.push(cur);
      return out;
    }),
  );
  const all = $derived(pieces.flat(2));
  const end = $derived(Math.max(Number(duration) || 0, ...all.map((p) => p[0])) || 1);

  // Rounds: which part of the battle is drawn.
  const rounds = $derived(trackRounds(tracks, duration));
  let roundMode = $state("all"); // "all" | "current" | "pick"
  let picked = $state(/** @type {number[]} */ ([]));
  const roundAt = (t) => {
    let hit = rounds[0];
    for (const r of rounds) if (t >= r.start - 1) hit = r;
    return hit;
  };
  // the current round's number (a number, so what depends on it is not redone every frame)
  const currentRound = $derived(roundMode === "current" ? (roundAt(at)?.n ?? null) : null);
  const windows = $derived.by(() => {
    if (rounds.length < 2 || roundMode === "all") return null;
    if (roundMode === "current") return rounds.filter((r) => r.n === currentRound);
    const list = rounds.filter((r) => picked.includes(r.n));
    return list.length ? list : null;
  });
  const shown = (t) => !windows || windows.some((r) => t >= r.start - 1 && t < r.end);
  // The pieces with points added along their curves, worked out once when the replay is read.
  const smooth = $derived(pieces.map((list) => list.map((piece) => smoothPiece(piece))));
  // The pieces drawn: split where they leave the shown rounds.
  const drawn = $derived(
    smooth.map((list) => {
      if (!windows) return list;
      const out = [];
      for (const piece of list) {
        let cur = [];
        for (const p of piece) {
          if (shown(p[0])) cur.push(p);
          else if (cur.length) (out.push(cur), (cur = []));
        }
        if (cur.length) out.push(cur);
      }
      return out;
    }),
  );
  /** The points of `list` (in time order) from `from` to `to` seconds, found by halving (it runs every frame). */
  function timeSlice(list, from, to) {
    if (!list.length || list[0][0] > to || list[list.length - 1][0] < from) return [];
    const first = (t) => {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid][0] < t) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    let end = first(to);
    while (end < list.length && list[end][0] <= to) end++;
    return list.slice(first(from), end);
  }
  const dense = $derived(drawn);
  // Where each aircraft is at the slider's time.
  const now = $derived(tracks.map((t, i) => where(pieces[i], at)));
  function pickRound(n) {
    if (roundMode !== "pick") picked = [];
    roundMode = "pick";
    picked = picked.includes(n) ? picked.filter((x) => x !== n) : [...picked, n].sort((a, b) => a - b);
    if (!picked.length) roundMode = "all";
    else if (picked.length === 1) {
      const r = rounds.find((x) => x.n === n);
      if (r && !shown(at)) at = r.start + 1;
    }
  }
  const roundKills = (r) => kills.filter((k) => k.time >= r.start - 1 && k.time < r.end).length;

  // The scene: centred on the paths, the ground at sea level (or lower).
  const scene = $derived.by(() => {
    if (!all.length) return { cx: 0, cz: 0, half: 1000, ground: 0, top: 1000 };
    const xs = all.map((p) => p[1]);
    const zs = all.map((p) => p[2]);
    const alts = all.map((p) => p[3]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    return {
      cx: (x0 + x1) / 2,
      cz: (z0 + z1) / 2,
      half: Math.max(x1 - x0, z1 - z0, 2000) / 2,
      ground: Math.min(0, ...alts),
      top: Math.max(...alts),
    };
  });

  // Camera: yaw around the vertical, pitch from level (0) to straight down (90°).
  const VIEWS = { angled: [-0.6, 0.5], side: [0, 0], top: [0, Math.PI / 2] };
  let yaw = $state(VIEWS.angled[0]);
  let pitch = $state(VIEWS.angled[1]);
  let zoom = $state(1);
  let stretch = $state(1); // height ×
  let width = $state(500); // drawn width in px (for strokes and text)

  // Following an aircraft: the frame's middle on it; with `heading`, the
  // camera also turns to look along its flight.
  let follow = $state(""); // a track's key, or ""
  let heading = $state(false);
  const keyOf = (t) => t.id ?? `s${t.slot}`;

  // Riding behind the followed aircraft: a perspective camera `chaseDist`
  // metres behind it, looking along its flight, turned by `chaseYaw` /
  // raised by `chasePitch` (radians) when dragged.
  let chase = $state(false);
  let chaseDist = $state(45);
  let chaseYaw = $state(0);
  let chasePitch = $state(0.15);
  const FOCAL = 1 / Math.tan((60 * Math.PI) / 360); // 60° across
  const NEAR = 1; // metres in front of the camera that are still drawn
  const followed = $derived(follow ? tracks.findIndex((t) => keyOf(t) === follow) : -1);
  const riding = $derived(chase && followed >= 0 && !!now[followed]);
  // The recording player's own camera (a track's `camera`), when riding
  // behind their aircraft: looking where they looked, turned further by dragging.
  let playerView = $state(true);
  const hasView = $derived(followed >= 0 && !!tracks[followed].camera?.length);
  const looked = $derived(riding && playerView && hasView ? cameraAt(tracks[followed].camera, at) : null);
  let lastAim = [0, 0, 1];
  const camera = $derived.by(() => {
    if (!riding) return null;
    const me = now[followed];
    if (looked) {
      const turn = (v, axis, a) => {
        // v turned by a about the unit axis
        const c = Math.cos(a);
        const s = Math.sin(a);
        const d = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
        const x = [axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]];
        return v.map((k, i) => k * c + x[i] * s + axis[i] * d * (1 - c));
      };
      let { f, u, r } = looked;
      [f, r] = [turn(f, u, chaseYaw), turn(r, u, chaseYaw)];
      [f, u] = [turn(f, r, chasePitch - 0.15), turn(u, r, chasePitch - 0.15)];
      // as in the game: behind the aircraft along the look and a little above, so it sits below the middle
      const pos = [0, 1, 2].map((k) => [me.x, me.alt, me.z][k] - f[k] * chaseDist + u[k] * chaseDist * 0.24);
      return { pos, f, r, u };
    }
    const v = Math.hypot(me.vx, me.valt, me.vz);
    const aim = v > 5 ? [me.vx / v, me.valt / v, me.vz / v] : untrack(() => lastAim);
    lastAim = aim;
    const yawC = Math.atan2(aim[0], aim[2]) + chaseYaw;
    const pitchC = Math.max(-1.4, Math.min(1.4, Math.asin(Math.max(-1, Math.min(1, aim[1]))) - chasePitch));
    const f = [Math.sin(yawC) * Math.cos(pitchC), Math.sin(pitchC), Math.cos(yawC) * Math.cos(pitchC)];
    const r = [Math.cos(yawC), 0, -Math.sin(yawC)];
    let u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    if (u[1] < 0) u = u.map((c) => -c);
    // aim a little ahead of the aircraft, so it sits below the middle
    const look = [me.x + aim[0] * chaseDist * 0.3, me.alt + aim[1] * chaseDist * 0.3, me.z + aim[2] * chaseDist * 0.3];
    return { pos: [look[0] - f[0] * chaseDist * 1.3, look[1] - f[1] * chaseDist * 1.3, look[2] - f[2] * chaseDist * 1.3], f, r, u };
  });

  /** World [x, altitude, z] → screen [sx, sy (down), depth (≥ NEAR when in sight)]. */
  const project = $derived.by(() => {
    if (camera) {
      const { pos, f, r, u } = camera;
      return (x, alt, z) => {
        const d = [x - pos[0], alt - pos[1], z - pos[2]];
        const depth = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
        const k = FOCAL / Math.max(depth, 1e-3);
        return [(d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) * k, -(d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) * k, depth];
      };
    }
    const { cx, cz, ground } = scene;
    const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    const k = stretch;
    return (x, alt, z) => {
      const X = x - cx;
      const Y = (alt - ground) * k;
      const Z = z - cz;
      const x1 = X * cy - Z * sy;
      const z1 = X * sy + Z * cy;
      return [x1, -(Y * cp + z1 * sp), NEAR];
    };
  });
  // A fixed frame (the scene's bounding sphere, top to bottom; 16:9, so wider), so turning does not jump.
  const ASPECT = 16 / 9;
  const view = $derived.by(() => {
    if (camera) return { x: -ASPECT, y: -1, w: 2 * ASPECT, size: 2 };
    const r = Math.hypot(scene.half * Math.SQRT2, ((scene.top - scene.ground) * stretch) / 2) * 1.08;
    const size = (2 * r) / zoom;
    const i = follow ? tracks.findIndex((t) => keyOf(t) === follow) : -1;
    const me = i >= 0 ? now[i] : null;
    // the followed aircraft, or the scene's middle height, in the middle of the frame
    const [mx, my] = me ? project(me.x, me.alt, me.z) : [0, project(scene.cx, scene.ground + (scene.top - scene.ground) / 2, scene.cz)[1]];
    return { x: mx - (size * ASPECT) / 2, y: my - size / 2, w: size * ASPECT, size };
  });
  const px = $derived(view.w / Math.max(200, width)); // one screen pixel in scene units

  /**
   * Points [t, x, z, altitude] as SVG polyline strings: one, or several
   * where the line passes behind the riding camera (cut where it does).
   */
  function strips(pts) {
    const out = [];
    let cur = [];
    let prev = null;
    const at = (p) => project(p[1], p[3], p[2]);
    const cut = (a, qa, b, qb) => {
      const f = (qa[2] - NEAR) / (qa[2] - qb[2]);
      return project(a[1] + (b[1] - a[1]) * f, a[3] + (b[3] - a[3]) * f, a[2] + (b[2] - a[2]) * f);
    };
    for (const p of pts) {
      const q = at(p);
      const inSight = q[2] >= NEAR;
      if (prev) {
        const wasIn = prev.q[2] >= NEAR;
        if (wasIn && !inSight) {
          cur.push(cut(prev.p, prev.q, p, q));
          if (cur.length > 1) out.push(cur);
          cur = [];
        } else if (!wasIn && inSight) cur = [cut(p, q, prev.p, prev.q)];
      }
      if (inSight) cur.push(q);
      prev = { p, q };
    }
    if (cur.length > 1) out.push(cur);
    return out.map((list) => list.map((q) => `${q[0].toFixed(4)},${q[1].toFixed(4)}`).join(" "));
  }
  /** A point on screen, or null when it is behind the riding camera. */
  function spot(x, alt, z) {
    const q = project(x, alt, z);
    return q[2] >= NEAR ? q : null;
  }

  // Ground grid: lines every 1 / 2 / 5 / 10 km, about 8 across (riding:
  // around the aircraft, finer when low), and riding, the horizon.
  const grid = $derived.by(() => {
    const { ground } = scene;
    const me = camera ? now[followed] : null;
    const half = me ? Math.max(4000, (me.alt - ground) * 6) : scene.half;
    const [cx, cz] = me ? [me.x, me.z] : [scene.cx, scene.cz];
    const steps = me ? [500, 1000, 2000, 5000] : [1000, 2000, 5000, 10000, 20000];
    const step = steps.find((s) => (2 * half) / s <= (me ? 24 : 10)) || 50000;
    const lo = (c) => Math.floor((c - half) / step) * step;
    const hi = (c) => Math.ceil((c + half) / step) * step;
    const lines = [];
    const seg = (x0, z0, x1, z1) => lines.push(...strips([[0, x0, z0, ground], [0, x1, z1, ground]]));
    for (let x = lo(cx); x <= hi(cx); x += step) seg(x, lo(cz), x, hi(cz));
    for (let z = lo(cz); z <= hi(cz); z += step) seg(lo(cx), z, hi(cx), z);
    let horizon = [];
    if (me) {
      const R = 200000;
      const ring = Array.from({ length: 73 }, (_, i) => [0, cx + R * Math.sin((i * Math.PI) / 36), cz + R * Math.cos((i * Math.PI) / 36), ground]);
      horizon = strips(ring);
    }
    return { lines, step, horizon };
  });

  /** Where a track is at `t`: { x, z, alt, vx, vz, valt, speed (km/h) } or null (not flying then). */
  function where(trackPieces, t) {
    for (const piece of trackPieces) {
      const p = trackAt(piece, t);
      if (p) return p;
    }
    return null;
  }
  // Aircraft drawn as a small model pointing as it did (`attitudes`): about 26 px across, or its real size riding when that is bigger.
  const SPAN = 11.2;
  // Which way each aircraft points: the replay's own (`t.attitude`), or
  // else from its path (along the flight, banked into turns).
  // `noses`: only the replay's own (what the nose really did, for the nose line).
  const noses = $derived(tracks.map((t, i) => (now[i] ? attitudeAt(t.attitude, at) : null)));
  const attitudes = $derived(tracks.map((t, i) => (now[i] ? noses[i] || attitude(now[i], where(pieces[i], at + 0.25), 0.25) : null)));

  // Optional extras (`show`): lines from the recent path down to the
  // ground with its shadow there, and each aircraft's velocity (an arrow,
  // longer the faster) with where its nose points (a dashed line as long).
  let show = $state({ drops: false, vectors: false, path: true, terrain: true, contours: false });

  // The map's terrain (/wt-maps/<level>.json, tools/wt-maps/build-maps.mjs
  // from WT-MAP-ANALYZE): contour lines at their heights, water outlines at
  // the water level, runways; in the replay's world metres (their y is z).
  let mapData = $state(/** @type {any} */ (null));
  $effect(() => {
    const name = String(level || "");
    mapData = null;
    if (!/^[\w-]+$/.test(name) || typeof fetch === "undefined") return;
    let gone = false;
    fetch(`/wt-maps/${name}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (gone || d?.map !== name) return;
        // ground heights: bytes, one per cell (see build-maps.mjs), smoothed a little (3 × 3 average)
        if (d.h?.d && typeof atob === "function") {
          const raw = Uint8Array.from(atob(d.h.d), (ch) => ch.charCodeAt(0));
          const [w, n] = d.h.n;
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
              g[j * w + i] = d.h.lo + (sum / k / 255) * (d.h.hi - d.h.lo);
            }
          d.h.grid = g;
        }
        mapData = d;
      })
      .catch(() => {});
    return () => (gone = true);
  });
  /** The ground's height (m) at x, z, from the map's height grid (bilinear), or null. */
  function groundAt(x, z) {
    const h = mapData?.h;
    if (!h?.grid) return null;
    const [w, n] = h.n;
    const [x0, z0, x1, z1] = mapData.b;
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
  const terrain = $derived.by(() => {
    if (!mapData) return null;
    const lo = mapData.c.length ? mapData.c[0][0] : 0;
    const hi = mapData.c.length ? mapData.c[mapData.c.length - 1][0] : 1;
    return {
      contours: mapData.c.map(([elev, ...lines]) => ({ k: hi > lo ? (elev - lo) / (hi - lo) : 0, lines: lines.map((l) => mapLine(l, elev)) })),
      water: (mapData.w || []).map((l) => mapLine(l, mapData.wl ?? 0)),
      runways: (mapData.r || []).map(([x0, z0, x1, z1, w, alt]) => ({ pts: [[0, x0, z0, alt], [0, x1, z1, alt]], w })),
    };
  });
  // drawn: polyline strings, redone only when the camera changes
  const terrainDrawn = $derived.by(() => {
    if (!terrain || !show.terrain) return null;
    return {
      contours: show.contours ? terrain.contours.map((c) => ({ k: c.k, lines: c.lines.flatMap((l) => strips(l)) })) : [],
      water: terrain.water.flatMap((l) => strips(l)),
      // closed outlines filled (overview only: a riding camera cuts them)
      waterFill: camera ? [] : terrain.water.map((l) => strips(l)[0]).filter(Boolean),
      runways: terrain.runways.map((r) => ({ lines: strips(r.pts), w: r.w })),
    };
  });
  // The ground's relief: a mesh over the scene (and some way round it) at
  // the heights of the map's grid, each cell shaded by its slope to a light
  // from the north-west, drawn far to near so hills hide what is behind them.
  const MESH = 56; // cells across (riding: fewer, it is redrawn every frame)
  const SHADES = 12; // shades of the ground (classes tb0–tb11 below)
  const LIGHT = (() => {
    const l = [-0.5, 0.75, 0.45];
    const n = Math.hypot(...l);
    return l.map((c) => c / n);
  })();
  const meshWorld = $derived.by(() => {
    if (!mapData?.h?.grid || !show.terrain) return null;
    const [bx0, bz0, bx1, bz1] = mapData.b;
    // riding: around the aircraft, out to well past where it is looking (snapped to cells, so it does not swim)
    const me = riding ? now[followed] : null;
    const n = me ? 40 : MESH;
    const half = me ? Math.max(15000, (me.alt - scene.ground) * 8) : scene.half * 2.2;
    const cell = (2 * half) / n;
    const [cx, cz] = me ? [Math.round(me.x / cell) * cell, Math.round(me.z / cell) * cell] : [scene.cx, scene.cz];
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
        pts.push([0, x, z, groundAt(x, z) ?? scene.ground]);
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
  });
  // depth of a world point from the viewer (bigger: farther), for drawing far to near
  const depthOf = $derived.by(() => {
    if (camera) return (x, alt, z) => project(x, alt, z)[2];
    const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    return (x, alt, z) => ((x - scene.cx) * sy + (z - scene.cz) * cy) * cp - (alt - scene.ground) * stretch * sp;
  });
  const meshDrawn = $derived.by(() => {
    if (!meshWorld) return [];
    const q = meshWorld.pts.map((p) => project(p[1], p[3], p[2]));
    const dep = meshWorld.pts.map((p) => depthOf(p[1], p[3], p[2]));
    const out = [];
    const xy = (p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
    for (const cell of meshWorld.cells) {
      let pts;
      if (cell.c.every((k) => q[k][2] >= NEAR)) pts = cell.c.map((k) => xy(q[k]));
      else {
        // partly behind the riding camera: cut at the near plane
        const out2 = [];
        for (let m = 0; m < 4; m++) {
          const [ka, kb] = [cell.c[m], cell.c[(m + 1) % 4]];
          const [ina, inb] = [q[ka][2] >= NEAR, q[kb][2] >= NEAR];
          if (ina) out2.push(q[ka]);
          if (ina !== inb) {
            const [a, b] = [meshWorld.pts[ka], meshWorld.pts[kb]];
            const f = (q[ka][2] - NEAR) / (q[ka][2] - q[kb][2]);
            out2.push(project(a[1] + (b[1] - a[1]) * f, a[3] + (b[3] - a[3]) * f, a[2] + (b[2] - a[2]) * f));
          }
        }
        if (out2.length < 3) continue;
        pts = out2.map(xy);
      }
      out.push({ d: cell.c.reduce((s, k) => s + dep[k], 0), o: cell.o, pts: pts.join(" ") });
    }
    return out.sort((a, b) => b.d - a.d);
  });
  // The bright trail behind each aircraft: seconds, 0 = by the view (2 minutes, riding 30 s), −1 = none.
  const TRAILS = [
    [0, "自动"],
    [-1, "不显示"],
    [10, "10 秒"],
    [30, "30 秒"],
    [60, "1 分钟"],
    [120, "2 分钟"],
    [300, "5 分钟"],
    [Infinity, "全程"],
  ];
  let trail = $state(0);
  const trailFor = $derived(trail === 0 ? (riding ? 30 : 120) : trail);
  let planeScale = $state(1); // aircraft models' size ×
  const DROP_EVERY = 2; // seconds between lines down
  /** The SVG path of lines down to the ground from points along `pts` (and the shadow under them). */
  function curtain(pts) {
    if (pts.length < 2) return { drops: "", shadow: [] };
    const g = scene.ground;
    let d = "";
    let next = -Infinity;
    for (const p of pts) {
      if (p[0] < next) continue;
      next = Math.floor(p[0] / DROP_EVERY) * DROP_EVERY + DROP_EVERY;
      const a = spot(p[1], p[3], p[2]);
      const b = spot(p[1], groundAt(p[1], p[2]) ?? g, p[2]);
      if (a && b) d += `M${a[0].toFixed(4)},${a[1].toFixed(4)}L${b[0].toFixed(4)},${b[1].toFixed(4)}`;
    }
    return { drops: d, shadow: strips(pts.map((p) => [p[0], p[1], p[2], groundAt(p[1], p[2]) ?? g])) };
  }
  // Tacview-style labels: a box on a short leader line by each aircraft,
  // holding the fields picked (remembered in this browser).
  // In Tacview's groups, order and names (what the replay has: no call
  // sign, ATC or fuel; AGL only on maps with terrain data, about a contour
  // interval good), then this page's own.
  const FIELD_GROUPS = [
    [
      ["vehicle", "物体名称"],
      ["name", "飞行员名称"],
    ],
    [
      ["speed", "真空速 (TAS)"],
      ["ias", "指示空速 (IAS)"],
      ["mach", "马赫数 (Mach)"],
      ["alt", "海拔高度 (ASL)"],
      ["agl", "离地高度 (AGL)"],
    ],
    [
      ["aoa", "迎角 (AOA)"],
      ["roll", "滚转率 (RRT)"],
      ["turn", "转弯率 (TRT)"],
      ["radius", "转弯半径 (TRD)"],
    ],
    [
      ["g", "过载 (G)"],
      ["latg", "横向过载 (LatG)"],
      ["long", "纵向加速度 (LonG)"],
    ],
    [
      ["ek", "动能 (Ek)"],
      ["ep", "势能 (Ep)"],
      ["em", "机械能 (Em=Ek+Ep)"],
    ],
    [
      ["gs", "地速 (GS)"],
      ["climb", "垂直速度 (VS)"],
      ["hdg", "航向 (HDG)"],
      ["trk", "航迹 (TRK)"],
      ["fpa", "飞行路径角"],
    ],
    [
      ["slip", "侧滑角"],
      ["stall", "失速余量"],
      ["cl", "升力系数"],
      ["energy", "能量高度"],
      ["dist", "离敌机距离"],
      ["stores", "导弹和挂载"],
      ["rounds", "机炮弹药"],
      ["decoys", "诱饵弹"],
      ["controls", "襟翼和减速板"],
      ["limits", "超速提醒"],
    ],
  ];
  const FIELDS = FIELD_GROUPS.flat();
  // Settings panes beside the picture.
  const PANES = [
    ["camera", "镜头"],
    ["show", "显示"],
    ["labels", "标签"],
  ];
  let pane = $state("camera");
  const FIELDS_KEY = "replay-label-fields";
  const DEFAULT_FIELDS = ["name", "vehicle", "alt", "speed", "dist", "stores", "decoys", "limits"];
  const FIELD_PRESETS = [
    ["short", "简洁", ["name", "vehicle"]],
    ["default", "标准", DEFAULT_FIELDS],
    ["fight", "空战", ["name", "vehicle", "alt", "agl", "ias", "mach", "aoa", "g", "em", "stall", "dist", "stores", "rounds", "decoys", "limits"]],
    ["all", "全部", FIELDS.map((f) => f[0])],
    ["none", "不显示", []],
  ];
  let fields = $state(readFields());
  function readFields() {
    try {
      const list = JSON.parse(localStorage.getItem(FIELDS_KEY) || "null");
      if (Array.isArray(list)) return list.filter((k) => FIELDS.some((f) => f[0] === k));
    } catch {
      // no storage here: the defaults
    }
    return DEFAULT_FIELDS;
  }
  function toggleField(key) {
    setFields(fields.includes(key) ? fields.filter((k) => k !== key) : [...fields, key]);
  }
  function setFields(list) {
    fields = FIELDS.map((f) => f[0]).filter((k) => list.includes(k));
    try {
      localStorage.setItem(FIELDS_KEY, JSON.stringify(fields));
    } catch {
      // not remembered
    }
  }
  // Each track's kills (time, unit) in time order, for which aircraft it flew then.
  const killsBy = $derived(tracks.map((t) => (t.id ? kills.filter((k) => k.killer?.id === t.id && k.vehicle).sort((a, b) => a.time - b.time) : [])));
  /** The aircraft track i flew at the slider's time: its last kill's (or first, before any), else the player's first vehicle. */
  function unitOf(i) {
    const list = killsBy[i];
    let unit = list.length ? list[0].vehicle : null;
    for (const k of list) if (k.time <= at + 1) unit = k.vehicle;
    return unit || players.find((p) => p.id === tracks[i].id)?.vehicles?.[0]?.unit || null;
  }
  function vehicleOf(i) {
    const unit = unitOf(i);
    return unit ? vehicleName(unit) : "";
  }
  // Flight-model numbers per aircraft (wt-flight.json): mass, wing area, critical angle of attack, limits.
  let flightTable = $state(/** @type {Record<string, any>} */ ({}));
  $effect(() => {
    loadFlightTable().then((t) => (flightTable = t.units || {}));
  });
  // Mass when not known: empty with half the fuel (the fuel taken is not in the replay).
  const massOf = (fm) => fm.m + fm.f / 2;
  const G = 9.81;
  const deg = (rad) => (rad * 180) / Math.PI;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  /** Compass-style angle 0–359 of a direction, as the replay's own headings count (0 along +x, turning towards −z). */
  // compass bearing: the replay's z is north and x east (as the map data, WT-MAP-ANALYZE, has them)
  const bearing = (x, z) => (Math.round(deg(Math.atan2(x, z))) + 360) % 360;
  const three = (n) => String(n).padStart(3, "0");
  const DT = 0.25; // seconds either side, for rates
  /** How track i moves at the slider's time: velocity, acceleration, and with the replay's attitude, the body axes and their turn. */
  function motionOf(i) {
    const me = now[i];
    const a = where(pieces[i], at - DT);
    const b = where(pieces[i], at + DT);
    const v = [me.vx, me.valt, me.vz];
    const speed = Math.hypot(...v);
    const acc = a && b ? [(b.vx - a.vx) / (2 * DT), (b.valt - a.valt) / (2 * DT), (b.vz - a.vz) / (2 * DT)] : null;
    const att = noses[i];
    const t = tracks[i];
    const [att0, att1] = att ? [attitudeAt(t.attitude, at - DT), attitudeAt(t.attitude, at + DT)] : [null, null];
    return { me, a, b, v, speed, acc, att, att0, att1 };
  }
  const kmLabel = (d) => (d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`);
  /** Label i: { x, y (per cent of the frame), team, rows: [[text]] } or null. */
  function labelOf(i, own = false) {
    const me = now[i];
    // riding: not the aircraft ridden (`own`: its box, for the corner, wherever it is)
    if (!me || !fields.length || (riding && i === followed && !own)) return null;
    const q = own ? null : spot(me.x, me.alt, me.z);
    if (!q && !own) return null;
    const x = q ? ((q[0] - view.x) / view.w) * 100 : 0;
    const y = q ? ((q[1] - view.y) / view.size) * 100 : 0;
    if (x < -5 || x > 105 || y < -5 || y > 105) return null;
    const on = (k) => fields.includes(k);
    const m = motionOf(i);
    const { v, speed, acc, att } = m;
    const rows = [];
    const row = (list) => {
      const cells = list.filter(Boolean);
      if (cells.length) rows.push(cells);
    };
    row([on("name") && nameOf(tracks[i])]);
    row([on("vehicle") && vehicleOf(i)]);
    const air = speed > 1 ? airData(me.alt, speed) : null;
    const ground = on("agl") ? groundAt(me.x, me.z) : null;
    row([
      on("alt") && `${Math.round(me.alt)} 米`,
      on("agl") && ground != null && `AGL ${Math.round(me.alt - ground)} 米`,
      on("speed") && me.speed != null && `${Math.round(me.speed)} km/h`,
      on("gs") && `GS ${Math.round(Math.hypot(me.vx, me.vz) * 3.6)}`,
      on("ias") && air && `IAS ${Math.round(air.ias)}`,
      on("mach") && air && `M ${air.mach.toFixed(2)}`,
    ]);
    const level = Math.hypot(me.vx, me.vz);
    row([
      on("hdg") && att && `HDG ${three(bearing(att.f[0], att.f[2]))}°`,
      on("trk") && level > 1 && `TRK ${three(bearing(me.vx, me.vz))}°`,
      on("climb") && `${me.valt >= 0 ? "↑" : "↓"} ${Math.abs(Math.round(me.valt))} m/s`,
      on("fpa") && speed > 5 && `FPA ${Math.round(deg(Math.asin(Math.max(-1, Math.min(1, me.valt / speed)))))}°`,
    ]);
    // in body axes: x forward (nose), y up, z right
    const body = att && speed > 5 ? [dot(v, att.f), dot(v, att.u), dot(v, att.r)] : null;
    row([on("aoa") && body && `AOA ${Math.round(deg(Math.atan2(-body[1], body[0])))}°`, on("slip") && body && `β ${Math.round(deg(Math.asin(Math.max(-1, Math.min(1, body[2] / speed)))))}°`]);
    // what the pilot feels: acceleration less gravity
    const felt = acc ? [acc[0], acc[1] + G, acc[2]] : null;
    row([
      on("g") && felt && `${(att ? dot(felt, att.u) / G : Math.hypot(...felt) / G).toFixed(1)} G`,
      on("latg") && felt && att && `Lat ${(dot(felt, att.r) / G).toFixed(1)} G`,
      on("long") && felt && att && `Lon ${(dot(felt, att.f) / G).toFixed(1)} G`,
    ]);
    let turn = null;
    if (m.a && m.b && Math.hypot(m.a.vx, m.a.vz) > 1 && Math.hypot(m.b.vx, m.b.vz) > 1) {
      const d = Math.atan2(-m.b.vz, m.b.vx) - Math.atan2(-m.a.vz, m.a.vx);
      turn = Math.abs(deg(Math.atan2(Math.sin(d), Math.cos(d)))) / (2 * DT);
    }
    let radius = null;
    if (acc && speed > 5) {
      const along = dot(acc, v) / speed;
      const side = Math.hypot(acc[0] - (along * v[0]) / speed, acc[1] - (along * v[1]) / speed, acc[2] - (along * v[2]) / speed);
      if (side > 0.5) radius = (speed * speed) / side;
    }
    let roll = null;
    if (m.att0 && m.att1) {
      // the up axis turned about the nose
      const d = Math.atan2(dot(m.att0.u, m.att1.r), dot(m.att0.u, m.att1.u));
      roll = Math.abs(deg(d)) / (2 * DT);
    }
    row([
      on("turn") && turn != null && `${turn.toFixed(1)}°/s`,
      on("radius") && radius != null && radius < 50000 && `R ${kmLabel(radius)}`,
      on("roll") && roll != null && `滚转 ${Math.round(roll)}°/s`,
    ]);
    let near = null;
    if (on("dist")) {
      let best = Infinity;
      for (let j = 0; j < tracks.length; j++) {
        const o = now[j];
        if (j === i || !o || (tracks[i].team != null && tracks[j].team === tracks[i].team)) continue;
        best = Math.min(best, Math.hypot(o.x - me.x, o.z - me.z, o.alt - me.alt));
      }
      if (best < Infinity) near = best;
    }
    row([on("energy") && `能量高度 ${Math.round(me.alt + (speed * speed) / (2 * G))} 米`, near != null && `距敌 ${kmLabel(near)}`]);
    const unit = unitOf(i);
    const fm = unit ? flightTable[unit] : null;
    const flaps = (controlsAt(tracks[i].controls, at)?.flaps || 0) / 100;
    if (fm) {
      const aoa = body ? deg(Math.atan2(-body[1], body[0])) : null;
      const crit = fm.a ? fm.a[0] + ((fm.a[1] ?? fm.a[0]) - fm.a[0]) * flaps : null;
      const mass = massOf(fm);
      let cl = null;
      if (felt && air && speed > 30 && fm.s) {
        const lift = att ? dot(felt, att.u) : Math.hypot(...felt);
        cl = (mass * lift) / (0.5 * air.rho * speed * speed * fm.s);
      }
      row([on("stall") && aoa != null && crit != null && `失速余量 ${Math.round(crit - aoa)}°`, on("cl") && cl != null && `Cl ${cl.toFixed(2)}`]);
      const ek = (0.5 * mass * speed * speed) / 1e6;
      const ep = (mass * G * me.alt) / 1e6;
      row([on("ek") && `Ek ${ek.toFixed(0)} MJ`, on("ep") && `Ep ${ep.toFixed(0)} MJ`, on("em") && `Em ${(ek + ep).toFixed(0)} MJ`]);
    }
    // missiles / bombs / rockets and gun rounds left (the replay's own count;
    // the recording player's own never goes down in it), with the names of
    // the missiles this player was seen to launch (named from the kills)
    const leftAt = (l) => {
      let n = null;
      for (const [t, k] of l.left) {
        if (t > at) break;
        n = k;
      }
      return n;
    };
    const stores = tracks[i].stores;
    if (on("stores") && stores) {
      const n = leftAt(stores);
      const names = launchedBy[i];
      row([n != null && `挂载 ${n}/${stores.load}`, names.length > 0 && names.join(" ")]);
    }
    const rounds = tracks[i].rounds;
    if (on("rounds") && rounds) {
      const n = leftAt(rounds);
      row([n != null && `机炮 ${n}/${rounds.load}`]);
    }
    const decoys = tracks[i].decoys;
    // the launchers the replay shows are the aircraft's own (when the flight model lists them)
    const isDecoys = decoys && (!fm?.cm || [...fm.cm].sort().join() === [...decoys.load].sort().join());
    if (on("decoys") && isDecoys) {
      let used = 0;
      let life = 0;
      // count from the last time the launchers were full (a respawn)
      const start = pieces[i].find((pc) => pc[0][0] <= at && pc[pc.length - 1][0] >= at - 1)?.[0]?.[0] ?? -Infinity;
      for (const [t, n] of decoys.drops) if (t <= at && t >= start - 1) used += n;
      life = decoys.load.reduce((a, b) => a + b, 0);
      row([`诱饵弹 ${Math.max(0, life - used)}/${life}`]);
    }
    let over = "";
    if (on("limits") && fm && air) {
      const flapsMax = flapsLimit(fm.fl, flaps);
      if (fm.v && air.ias > fm.v) over = `超速 IAS ${Math.round(air.ias)} > ${fm.v}`;
      else if (fm.mn && air.mach > fm.mn) over = `超速 M ${air.mach.toFixed(2)} > ${fm.mn}`;
      else if (flapsMax && air.ias > flapsMax) over = `襟翼超速 ${Math.round(air.ias)} > ${Math.round(flapsMax)}`;
      row([over]);
    }
    row([on("controls") && controlsLabel(controlsAt(tracks[i].controls, at))]);
    return rows.length ? { x, y, q, team: tracks[i].team, rows, over: !!over } : null;
  }
  // Labels near each other go to other corners (up right, up left, down right, down left), by a rough size of each box.
  /** @type {[number, number][]} */
  const CORNERS = [
    [1, -1],
    [-1, -1],
    [1, 1],
    [-1, 1],
  ];
  const labels = $derived.by(() => {
    const list = tracks.map((_, i) => labelOf(i));
    const placed = [];
    const height = (width * 9) / 16;
    for (const l of list) {
      if (!l) continue;
      const w = 12 + Math.max(...l.rows.map((r) => [...r.join("  ")].reduce((n, c) => n + (c > "\u2e7f" ? 11 : 6.5), 0)));
      const h = 4 + 14 * l.rows.length;
      const ax = (l.x / 100) * width;
      const ay = (l.y / 100) * height;
      const box = (/** @type {[number, number]} */ [sx, sy]) => {
        const x0 = sx > 0 ? ax + LEAD : ax - LEAD - w;
        const y0 = sy < 0 ? ay - LEAD - h : ay + LEAD;
        return [x0, y0, x0 + w, y0 + h];
      };
      const clear = (b) => placed.every((o) => b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]);
      const corner = CORNERS.find((c) => clear(box(c))) || CORNERS[0];
      placed.push(box(corner));
      l.sx = corner[0];
      l.sy = corner[1];
    }
    return list;
  });
  const LEAD = 16; // leader line, px right and up

  /** Velocity arrow and nose line of aircraft i: { vel, head, nose, angle (degrees) } or null. */
  function vectors(i) {
    const me = now[i];
    const v = me ? Math.hypot(me.vx, me.valt, me.vz) : 0;
    if (!me || v < 5) return null;
    const flat = camera ? 1 : 1 / stretch; // true angles on screen, as for the model
    // length: overview, in screen pixels (80 px at 800 km/h); riding, metres (1.2 s of flight)
    const len = camera ? Math.max(30, v * 1.2) : px * Math.min(150, Math.max(30, (v * 3.6) / 10));
    const dir = [me.vx / v, me.valt / v, me.vz / v];
    const at3 = (u, k) => spot(me.x + u[0] * len * k, me.alt + u[1] * len * k * flat, me.z + u[2] * len * k);
    const from = spot(me.x, me.alt, me.z);
    const tip = at3(dir, 1);
    const back = at3(dir, 0.8);
    if (!from || !tip) return null;
    const line = (a, b) => `M${a[0].toFixed(4)},${a[1].toFixed(4)}L${b[0].toFixed(4)},${b[1].toFixed(4)}`;
    let head = "";
    if (back) {
      const dx = tip[0] - back[0];
      const dy = tip[1] - back[1];
      const n = Math.hypot(dx, dy);
      if (n > 1e-9) {
        const [ux, uy] = [dx / n, dy / n];
        const s = camera ? Math.min(n, px * 7) : px * 7;
        const pt = (k, w) => `${(tip[0] - ux * s * k - uy * s * w).toFixed(4)},${(tip[1] - uy * s * k + ux * s * w).toFixed(4)}`;
        head = `M${tip[0].toFixed(4)},${tip[1].toFixed(4)}L${pt(1, 0.5)}L${pt(1, -0.5)}Z`;
      }
    }
    const att = noses[i];
    const noseTip = att ? at3(att.f, 1) : null;
    const angle = att ? Math.round((Math.acos(Math.max(-1, Math.min(1, att.f[0] * dir[0] + att.f[1] * dir[1] + att.f[2] * dir[2]))) * 180) / Math.PI) : null;
    return { vel: line(from, tip), head, nose: noseTip ? line(from, noseTip) : "", angle };
  }

  // Guns firing: tracers from the nose along the flight while the
  // ammunition went down (`t.firing`, [[from, to]]).
  const TRACER = 800; // metres drawn ahead
  function tracer(i) {
    const t = tracks[i];
    const me = now[i];
    const att = attitudes[i];
    if (!me || !att || !t.firing?.some(([a, b]) => at >= a - 0.1 && at <= b + 0.1)) return [];
    const p = (d) => [0, me.x + att.f[0] * d, me.z + att.f[2] * d, me.alt + att.f[1] * d];
    return strips([p(12), p(TRACER * 0.5), p(TRACER)]);
  }

  // Per track, the names of the weapons it launched in the whole replay (those known), most used first
  const launchedBy = $derived(
    tracks.map((t) => {
      const count = new Map();
      for (const w of weapons) {
        if (!w.name || !w.by || (w.by.id ?? `s${w.by.slot}`) !== keyOf(t)) continue;
        const name = weaponLabel(w.name);
        count.set(name, (count.get(name) || 0) + 1);
      }
      return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    }),
  );
  // Missiles (rockets, bombs) in flight now: the way they came, the last
  // seconds brighter, and where they are.
  const flying = $derived(
    weapons
      .map((w) => {
        const pts = w.points;
        if (!pts?.length || at < pts[0][0] || at > pts[pts.length - 1][0] + 0.3 || !shown(at)) return null;
        const head = trackAt(pts, at, 0.3);
        if (!head) return null;
        const past = timeSlice(pts, -Infinity, at);
        const tip = [at, head.x, head.z, head.alt];
        // how far the nearest aircraft of another team (its target, most likely) is
        let near = null;
        let best = Infinity;
        for (let i = 0; i < tracks.length; i++) {
          const a = now[i];
          if (!a || (w.by && tracks[i].team === w.by.team && tracks[i].team != null)) continue;
          const d = Math.hypot(a.x - head.x, a.z - head.z, a.alt - head.alt);
          if (d > 30 && d < best) [best, near] = [d, a];
        }
        const label = (weaponLabel(w.name) || "导弹") + (near ? distanceLabel(head, near) : "");
        return { w, all: [...past, tip], recent: [...past.filter((q) => q[0] >= at - 3), tip], head, label };
      })
      .filter(Boolean),
  );

  function planeShape(i) {
    const me = now[i];
    const att = attitudes[i];
    if (!att) return null;
    const q = project(me.x, me.alt, me.z);
    if (q[2] < NEAR) return null;
    // its own outline (F-15, Rafale, MiG-15 / 17, Yak-3, Bf 109) or a generic fighter, about as wide on screen
    const model = modelFor(unitOf(i));
    const across = px * 26 * planeScale * (model.span / SPAN);
    const size = camera ? Math.max(planeScale, (across * q[2]) / (FOCAL * model.span)) : across / model.span;
    const m = planeModel(att, size, model);
    const flat = camera ? 1 : 1 / stretch; // not stretched up with the heights
    const points = (list) => {
      const out = [];
      for (const o of list) {
        const p = project(me.x + o[0], me.alt + o[1] * flat, me.z + o[2]);
        if (p[2] < NEAR) return null;
        out.push(`${p[0].toFixed(4)},${p[1].toFixed(4)}`);
      }
      return out.join(" ");
    };
    const parts = { section: points(m.section), side: points(m.side), body: points(m.body), fins: m.fins.map(points) };
    return parts.section && parts.side && parts.body && parts.fins.every(Boolean) ? parts : null;
  }
  const pastKills = $derived(
    kills
      .filter((k) => k.time <= at && k.victim && shown(k.time))
      .map((k) => {
        const i = tracks.findIndex((t) => (k.victim.id ? t.id === k.victim.id : t.slot === k.victim.slot));
        return i >= 0 ? where(pieces[i], k.time - 0.1) : null;
      })
      .filter(Boolean),
  );

  // Heading follow: turn the camera (smoothly) so the aircraft flies into the screen.
  $effect(() => {
    if (!follow || !heading) return;
    const i = tracks.findIndex((t) => keyOf(t) === follow);
    const me = i >= 0 ? now[i] : null;
    if (!me || Math.hypot(me.vx, me.vz) < 1) return;
    const target = Math.atan2(me.vx, me.vz);
    const cur = untrack(() => yaw);
    const diff = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
    yaw = Math.abs(diff) > 2 || !playing ? target : cur + diff * 0.15;
  });
  function followTrack(key) {
    follow = key;
    if (key && zoom < 2.5) zoom = 2.5;
    if (!key) heading = chase = false;
  }
  function backToTail() {
    chaseYaw = 0;
    chasePitch = 0.15;
    chaseDist = 45;
  }

  // Turning the camera by dragging (mouse or one finger).
  let drag = null;
  function down(e) {
    drag = { x: e.clientX, y: e.clientY, yaw, pitch, chaseYaw, chasePitch };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e) {
    if (!drag) return;
    if (riding) {
      chaseYaw = drag.chaseYaw - (e.clientX - drag.x) * 0.01;
      chasePitch = Math.min(1.4, Math.max(-1.2, drag.chasePitch + (e.clientY - drag.y) * 0.01));
      return;
    }
    if (heading && Math.abs(e.clientX - drag.x) > 4) heading = false;
    yaw = drag.yaw + (e.clientX - drag.x) * 0.01;
    pitch = Math.min(Math.PI / 2, Math.max(0, drag.pitch + (e.clientY - drag.y) * 0.01));
  }
  const up = () => (drag = null);
  function zoomBy(f) {
    if (riding) chaseDist = Math.min(3000, Math.max(20, chaseDist / f));
    else zoom = Math.min(8, Math.max(0.5, zoom * f));
  }
  function wheel(node) {
    const on = (e) => {
      e.preventDefault();
      zoomBy(Math.pow(1.1, -e.deltaY / 100));
    };
    node.addEventListener("wheel", on, { passive: false });
    return { destroy: () => node.removeEventListener("wheel", on) };
  }
  function preset(name) {
    chase = false;
    [yaw, pitch] = VIEWS[name];
    zoom = 1;
  }

  // Playing: `rate` battle seconds a second (1× is real time).
  const RATES = [0.25, 0.5, 1, 2, 5, 10];
  // Segmented buttons (one choice of a few).
  const GROUP = "inline-flex w-fit overflow-hidden rounded-md border border-border";
  const SEG = "cursor-pointer border-l border-border px-2 py-0.5 first:border-l-0";
  const SEG_ON = "bg-primary text-primary-foreground";
  const SEG_OFF = "text-muted-foreground hover:bg-muted hover:text-foreground";
  let rate = $state(1);
  let playing = $state(false);
  let frame = 0;
  let last = 0;
  function step(ts) {
    if (!playing) return;
    if (last) at = Math.min(end, at + ((ts - last) / 1000) * rate);
    last = ts;
    if (at >= end) playing = false;
    else frame = requestAnimationFrame(step);
  }
  function toggle() {
    playing = !playing;
    if (playing) {
      if (at >= end) at = 0;
      last = 0;
      frame = requestAnimationFrame(step);
    } else cancelAnimationFrame(frame);
  }
  onDestroy(() => cancelAnimationFrame(frame));
  // `autoplay` (the replay page opened from a match's 「回放」): bring the
  // picture into view and start playing.
  let box = $state(/** @type {HTMLElement | undefined} */ (undefined));
  onMount(() => {
    if (!autoplay) return;
    box?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (!playing) toggle();
  });

  const gridKm = $derived(grid.step / 1000);
  /** Riding: where to point at an aircraft that is out of the frame, or null when it is in it. */
  function edgeArrow(p) {
    const q = project(p.x, p.alt, p.z);
    // behind the camera: towards the side it is on (q keeps its sides there)
    const [sx, sy] = q[2] < NEAR && !q[0] && !q[1] ? [0, 1] : q;
    if (q[2] >= NEAR && Math.abs(sx) < ASPECT - 0.03 && Math.abs(sy) < 0.97) return null;
    const k = 0.92 / Math.max(Math.abs(sx) / ASPECT, Math.abs(sy), 1e-6);
    return { x: sx * k, y: sy * k, deg: (Math.atan2(sy, sx) * 180) / Math.PI };
  }
  function distanceLabel(a, b) {
    const d = Math.hypot(a.x - b.x, a.z - b.z, a.alt - b.alt);
    return d >= 1000 ? ` · ${(d / 1000).toFixed(1)} km` : ` · ${Math.round(d)} m`;
  }
</script>

<section bind:this={box} class="scroll-mt-16 rounded-xl border border-border bg-card/40">
  <header class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 px-3 py-2">
    <span class="text-sm font-bold text-foreground">航迹</span>
    <span class="text-small text-muted-foreground">{mapData ? "拖动转视角，滚轮缩放；地形来自 WT-MAP-ANALYZE" : "拖动转视角，滚轮缩放；没有这张地图的地形数据"}</span>
  </header>
  <div class="grid items-start gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_17rem]">
    <div class="mx-auto w-full max-w-[64rem] space-y-2">
    <div class="relative w-full overflow-hidden rounded-lg" bind:clientWidth={width}>
      <svg
        viewBox="{view.x} {view.y} {view.w} {view.size}"
        class="aspect-video w-full cursor-grab touch-none select-none rounded-lg border border-border/60 bg-muted/30 active:cursor-grabbing"
        role="img"
        aria-label="航迹立体图"
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        use:wheel
      >
        {#each grid.horizon as pts, i (i)}
          <polyline points={pts} fill="none" class="stroke-muted-foreground/60" stroke-width={px * 1.5} />
        {/each}
        {#each grid.lines as pts, i (i)}
          <polyline points={pts} fill="none" class="stroke-border" stroke-width={px} />
        {/each}
        {#each meshDrawn as m, i (i)}
          <polygon points={m.pts} class="tb{m.o}" stroke-width={px * 0.6} stroke-linejoin="round" />
        {/each}
        {#if terrainDrawn}
          {#each terrainDrawn.waterFill as pts, i (i)}
            <polygon points={pts} class="fill-sky-500/10" />
          {/each}
          {#each terrainDrawn.water as pts, i (i)}
            <polyline points={pts} fill="none" class="stroke-sky-500/50" stroke-width={px * 1.2} />
          {/each}
          {#each terrainDrawn.contours as c, i (i)}
            {#each c.lines as pts, j (j)}
              <polyline points={pts} fill="none" class="stroke-amber-700 dark:stroke-amber-300" stroke-opacity={0.15 + c.k * 0.35} stroke-width={px} stroke-linejoin="round" />
            {/each}
          {/each}
          {#each terrainDrawn.runways as r, i (i)}
            {#each r.lines as pts, j (j)}
              <polyline points={pts} fill="none" class="stroke-foreground/60" stroke-width={camera ? px * 4 : Math.max(px * 3, r.w)} stroke-linecap="butt" />
            {/each}
          {/each}
        {/if}
        {#each tracks as t, i (t.id ?? `s${t.slot}`)}
          {#each dense[i] as piece, j (j)}
            {#if !riding && show.path}
              {#each strips(piece) as pts, m (m)}
                <polyline points={pts} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-25" stroke-width={px * 1.2} stroke-linejoin="round" />
              {/each}
            {/if}
            {@const recent = trailFor < 0 ? [] : timeSlice(piece, at - trailFor, at)}
            {@const tip = now[i] && recent.length && at - recent[recent.length - 1][0] < 1 ? [[at, now[i].x, now[i].z, now[i].alt]] : []}
            {#if show.drops && recent.length + tip.length > 1}
              {@const c = curtain([...recent, ...tip])}
              {#each c.shadow as pts, m (m)}
                <polyline points={pts} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-40" stroke-width={px * 1.2} stroke-linejoin="round" />
              {/each}
              {#if c.drops}<path d={c.drops} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-30" stroke-width={px} />{/if}
            {/if}
            {#if recent.length + tip.length > 1}
              {#each strips([...recent, ...tip]) as pts, m (m)}
                <polyline points={pts} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-90" stroke-width={px * 2} stroke-linejoin="round" />
              {/each}
            {/if}
          {/each}
        {/each}
        {#each pastKills as k, i (i)}
          {@const q = spot(k.x, k.alt, k.z)}
          {#if q}
            <g transform="translate({q[0]} {q[1]})" class="stroke-foreground/70" stroke-width={px * 1.5}>
              <line x1={-px * 5} y1={-px * 5} x2={px * 5} y2={px * 5} /><line x1={-px * 5} y1={px * 5} x2={px * 5} y2={-px * 5} />
            </g>
          {/if}
        {/each}
        {#each flying as m, k (k)}
          {@const cls = TEAM_STROKE[m.w.by?.team] || "stroke-muted-foreground"}
          {#each strips(m.all) as pts, j (j)}
            <polyline points={pts} fill="none" class="{cls} opacity-40" stroke-width={px} stroke-dasharray="{px * 3} {px * 3}" />
          {/each}
          {#each strips(m.recent) as pts, j (j)}
            <polyline points={pts} fill="none" class="{cls} opacity-90" stroke-width={px * 1.8} stroke-linecap="round" />
          {/each}
          {@const h = spot(m.head.x, m.head.alt, m.head.z)}
          {#if h}
            <circle cx={h[0]} cy={h[1]} r={px * 3} class="fill-foreground stroke-background" stroke-width={px} />
            <text x={h[0] + px * 7} y={h[1] - px * 6} font-size={px * 11} class="fill-foreground stroke-background" stroke-width={px * 3} paint-order="stroke">{m.label}</text>
          {/if}
        {/each}
        {#each tracks as t, i (t.id ?? `s${t.slot}`)}
          {#each tracer(i) as pts, j (j)}
            <polyline points={pts} fill="none" class="stroke-amber-500" stroke-width={px * 2} stroke-dasharray="{px * 6} {px * 10}" stroke-dashoffset={-((at * 4) % 1) * px * 16} stroke-linecap="round" />
          {/each}
        {/each}
        {#each tracks as t, i (t.id ?? `s${t.slot}`)}
          {@const q = now[i] ? spot(now[i].x, now[i].alt, now[i].z) : null}
          {#if q}
            {#each strips([[0, now[i].x, now[i].z, now[i].alt], [0, now[i].x, now[i].z, scene.ground]]) as pts, m (m)}
              <polyline points={pts} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-60" stroke-width={px} stroke-dasharray="{px * 4} {px * 3}" />
            {/each}
            {@const g = spot(now[i].x, scene.ground, now[i].z)}
            {#if g}<circle cx={g[0]} cy={g[1]} r={px * 2} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} opacity-60" />{/if}
            {@const vec = show.vectors ? vectors(i) : null}
            {#if vec}
              {#if vec.nose}<path d={vec.nose} fill="none" class="stroke-foreground/80" stroke-width={px * 1.5} stroke-dasharray="{px * 4} {px * 3}" stroke-linecap="round" />{/if}
              <path d={vec.vel} fill="none" class={TEAM_STROKE[t.team] || "stroke-muted-foreground"} stroke-width={px * 2} stroke-linecap="round" />
              {#if vec.head}<path d={vec.head} class={TEAM_FILL[t.team] || "fill-muted-foreground"} />{/if}
            {/if}
            {@const shape = planeShape(i)}
            {#if shape}
              {#each [shape.section, shape.side] as pts, m (m)}
                <polygon points={pts} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} stroke-background" stroke-width={px} stroke-linejoin="round" />
              {/each}
              <polygon points={shape.body} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} stroke-background" stroke-width={px * 1.2} stroke-linejoin="round" />
              {#each shape.fins as pts, m (m)}
                <polygon points={pts} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} stroke-background" stroke-width={px} stroke-linejoin="round" />
              {/each}
            {:else}
              <circle cx={q[0]} cy={q[1]} r={px * 5 * planeScale} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} stroke-background" stroke-width={px * 1.5} />
            {/if}
            {#if labels[i]}
              {@const l = labels[i]}
              <line x1={q[0] + px * 4 * planeScale * l.sx} y1={q[1] + px * 4 * planeScale * l.sy} x2={q[0] + px * LEAD * l.sx} y2={q[1] + px * LEAD * l.sy} class={TEAM_STROKE[t.team] || "stroke-muted-foreground"} stroke-width={px} />
            {/if}
          {/if}
        {/each}
        {#if riding}
          <!-- aircraft out of the frame (or behind): an arrow at the edge towards them -->
          {#each tracks as t, i (t.id ?? `s${t.slot}`)}
            {@const edge = i !== followed && now[i] ? edgeArrow(now[i]) : null}
            {#if edge}
              <g transform="translate({edge.x} {edge.y}) rotate({edge.deg})" class={TEAM_FILL[t.team] || "fill-muted-foreground"}>
                <path d="M {px * 9} 0 L {-px * 5} {-px * 6} L {-px * 5} {px * 6} Z" />
              </g>
              <text
                x={edge.x - Math.sign(edge.x) * px * 12}
                y={edge.y + (edge.y > 0.8 ? -px * 10 : px * 16)}
                font-size={px * 12}
                text-anchor={edge.x > 0.3 ? "end" : edge.x < -0.3 ? "start" : "middle"}
                class="fill-foreground font-semibold">{nameOf(t)}{distanceLabel(now[i], now[followed])}</text
              >
            {/if}
          {/each}
        {/if}
      </svg>
      <!-- labels (HTML, so they size to their text) -->
      {#each tracks as t, i (keyOf(t))}
        {@const l = labels[i]}
        {#if l}
          <div
            class="pointer-events-none absolute whitespace-nowrap rounded-sm border bg-card/90 px-1 py-px text-[11px] leading-tight {l.over ? 'border-destructive ring-1 ring-destructive' : TEAM_BORDER[l.team] || 'border-muted-foreground'} {TEAM_TEXT[l.team] || 'text-foreground'}"
            style="left: {l.x}%; top: {l.y}%; transform: translate({l.sx > 0 ? `${LEAD}px` : `calc(-100% - ${LEAD}px)`}, {l.sy < 0 ? `calc(-100% - ${LEAD}px)` : `${LEAD}px`});"
          >
            {#each l.rows as row, r (r)}
              <div class="num flex gap-1.5 {r === 0 && fields.includes('name') ? 'font-semibold' : ''}">
                {#each row as cell, c (c)}<span>{cell}</span>{/each}
              </div>
            {/each}
          </div>
        {/if}
      {/each}
      <div class="absolute right-2 top-2 flex gap-1">
        <button type="button" class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-border bg-card/80 hover:bg-muted" onclick={() => zoomBy(1.25)} aria-label="放大"><ZoomInIcon class="h-3.5 w-3.5" /></button>
        <button type="button" class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-border bg-card/80 hover:bg-muted" onclick={() => zoomBy(0.8)} aria-label="缩小"><ZoomOutIcon class="h-3.5 w-3.5" /></button>
      </div>
      {#if riding}
        {@const me = now[followed]}
        {@const ctl = controlsLabel(controlsAt(tracks[followed].controls, at))}
        {@const own = labelOf(followed, true)}
        <!-- the ridden aircraft's numbers: its label's fields, or else speed and height -->
        {#if own}
          <div class="pointer-events-none absolute bottom-2 right-2 whitespace-nowrap rounded-md border bg-card/90 px-2 py-1 text-[12px] leading-tight {own.over ? 'border-destructive ring-1 ring-destructive' : TEAM_BORDER[own.team] || 'border-muted-foreground'} {TEAM_TEXT[own.team] || 'text-foreground'}">
            {#each own.rows as row, r (r)}
              <div class="num flex justify-end gap-1.5 {r === 0 && fields.includes('name') ? 'font-semibold' : ''}">
                {#each row as cell, c (c)}<span>{cell}</span>{/each}
              </div>
            {/each}
          </div>
        {:else}
          <div class="num pointer-events-none absolute bottom-2 right-2 rounded-md bg-card/80 px-2 py-1 text-right text-small text-foreground">
            <div>{`${Math.round(me.speed ?? 0)} km/h · ${Math.round(me.alt)} 米`}</div>
            {#if ctl}<div class="text-muted-foreground">{ctl}</div>{/if}
          </div>
        {/if}
      {/if}
      <span class="pointer-events-none absolute bottom-2 left-2 text-label text-muted-foreground">{`网格 ${gridKm} km`}</span>
    </div>
    <!-- playing and rounds: under the picture, as wide as it -->
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div class="flex min-w-[14rem] flex-1 items-center gap-2">
        <button type="button" class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border hover:bg-muted" onclick={toggle} aria-label={playing ? "暂停" : "播放"}>
          {#if playing}<PauseIcon class="h-4 w-4" />{:else}<PlayIcon class="h-4 w-4" />{/if}
        </button>
        <input type="range" min="0" max={end} step="0.25" bind:value={at} class="min-w-0 flex-1 accent-primary" aria-label="时间" />
        <span class="num shrink-0 text-right text-small text-muted-foreground">{`${clockLabel(at)} / ${clockLabel(end)}`}</span>
      </div>
      <div class="flex items-center gap-2 text-small" role="group" aria-label="播放速度">
        <span class="text-muted-foreground">倍速</span>
        <div class={GROUP}>
          {#each RATES as k (k)}
            <button type="button" class="{SEG} {rate === k ? SEG_ON : SEG_OFF}" aria-pressed={rate === k} onclick={() => (rate = k)}>{`${k}×`}</button>
          {/each}
        </div>
      </div>
    </div>
    {#if rounds.length > 1}
      <div class="flex flex-wrap items-center gap-2 text-small" role="group" aria-label="回合">
        <span class="text-muted-foreground" title="点编号只看这几个回合（可多选），再点一次取消。">{`回合（${rounds.length}）`}</span>
        <div class={GROUP}>
          {#each [["all", "全部"], ["current", "当前回合"]] as [key, label] (key)}
            <button
              type="button"
              class="{SEG} {roundMode === key ? SEG_ON : SEG_OFF}"
              aria-pressed={roundMode === key}
              onclick={() => {
                roundMode = key;
                picked = [];
              }}>{label}</button
            >
          {/each}
        </div>
        <div class="flex flex-wrap gap-1">
          {#each rounds as r (r.n)}
            {@const on = roundMode === "pick" && picked.includes(r.n)}
            <button
              type="button"
              class="num min-w-7 cursor-pointer rounded-md border px-1.5 py-0.5 {on ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-muted'}"
              aria-pressed={on}
              title={`${clockLabel(r.start)}–${clockLabel(r.end)} · 击杀 ${roundKills(r)}`}
              onclick={() => pickRound(r.n)}>{r.n}</button
            >
          {/each}
        </div>
      </div>
    {/if}
    </div>
    <aside class="space-y-3 text-small">
      <div class="flex w-full overflow-hidden rounded-md border border-border" role="tablist" aria-label="设置">
        {#each PANES as [key, label] (key)}
          <button type="button" role="tab" aria-selected={pane === key} class="flex-1 {SEG} {pane === key ? SEG_ON : SEG_OFF}" onclick={() => (pane = key)}>{label}</button>
        {/each}
      </div>
      {#if pane === "camera"}
        <section class="space-y-2" role="tabpanel">
          <div class="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
            <span class="text-muted-foreground">视角</span>
            <div class={GROUP}>
              {#each [["angled", "斜视"], ["side", "侧视"], ["top", "俯视"]] as [key, label] (key)}
                <button type="button" class="{SEG} {SEG_OFF}" onclick={() => preset(key)}>{label}</button>
              {/each}
            </div>
            <span class="text-muted-foreground">高度放大</span>
            <div class={GROUP}>
              {#each [1, 2, 4] as k (k)}
                <button type="button" class="{SEG} {stretch === k ? SEG_ON : SEG_OFF}" aria-pressed={stretch === k} onclick={() => (stretch = k)}>{`×${k}`}</button>
              {/each}
            </div>
            <span class="text-muted-foreground">跟随</span>
            <select class="field-compact w-full" value={follow} onchange={(e) => followTrack(e.currentTarget.value)} aria-label="视角跟随">
              <option value="">不跟随</option>
              {#each tracks as t (keyOf(t))}<option value={keyOf(t)}>{nameOf(t)}</option>{/each}
            </select>
          </div>
          {#if follow}
            <div class="space-y-1.5 rounded-md border border-border/60 p-2">
              <label class="flex cursor-pointer items-center gap-1.5"><input type="checkbox" bind:checked={chase} class="accent-primary" />第一人称视角</label>
              {#if chase}
                {#if hasView}
                  <label class="flex cursor-pointer items-center gap-1.5" title="玩家在游戏里的镜头朝向：录制者本人的，观战录像里每位选手的"><input type="checkbox" bind:checked={playerView} class="accent-primary" />跟随玩家镜头</label>
                {/if}
                <button type="button" class="cursor-pointer rounded-md border border-border px-2 py-0.5 hover:bg-muted" onclick={backToTail}>回到第一人称视角</button>
              {:else}
                <label class="flex cursor-pointer items-center gap-1.5"><input type="checkbox" bind:checked={heading} class="accent-primary" />跟随机头方向</label>
              {/if}
            </div>
          {/if}
        </section>
      {:else if pane === "show"}
        <section class="space-y-2" role="tabpanel">
          <div class="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
            <span class="text-muted-foreground">尾迹长度</span>
            <select class="field-compact w-full" bind:value={trail} aria-label="尾迹长度">
              {#each TRAILS as [k, label] (k)}<option value={k}>{label}</option>{/each}
            </select>
            <span class="text-muted-foreground">模型大小</span>
            <span class="flex items-center gap-2">
              <input type="range" min="0.5" max="4" step="0.25" bind:value={planeScale} class="min-w-0 flex-1 accent-primary" aria-label="模型大小" />
              <span class="num w-9 shrink-0 text-right text-muted-foreground">{`×${planeScale}`}</span>
            </span>
          </div>
          <label class="flex cursor-pointer items-center gap-1.5" title="整场的航迹用淡色画出（第一人称视角下不画）"><input type="checkbox" bind:checked={show.path} class="accent-primary" />完整航迹（淡色）</label>
          <label class="flex cursor-pointer items-center gap-1.5" title="最近一段航迹每 2 秒一条竖线落到地面，地面上画出航迹的投影"><input type="checkbox" bind:checked={show.drops} class="accent-primary" />航迹到地面的连线</label>
          <label class="flex cursor-pointer items-center gap-1.5" title="实线箭头是速度方向（越快越长），虚线是机头指向"><input type="checkbox" bind:checked={show.vectors} class="accent-primary" />速度矢量和机头指向</label>
          {#if mapData}
            <label class="flex cursor-pointer items-center gap-1.5" title="航迹一带的地面起伏画成网格，坡面按光照深浅；蓝色是水面，灰色粗线是跑道；数据来自 github.com/ShioUmiusi/WT-MAP-ANALYZE（MIT）"><input type="checkbox" bind:checked={show.terrain} class="accent-primary" />地形（起伏、水面、跑道）</label>
            <label class="flex cursor-pointer items-center gap-1.5" title="整张地图的等高线，画在各自的高度上"><input type="checkbox" bind:checked={show.contours} disabled={!show.terrain} class="accent-primary" />等高线</label>
          {/if}
        </section>
      {:else}
        <section class="space-y-2" role="tabpanel">
          <div class="flex flex-wrap items-center gap-1">
            <span class="mr-1 text-muted-foreground">预设</span>
            {#each FIELD_PRESETS as [key, label, list] (key)}
              <button type="button" class="cursor-pointer rounded-md border border-border px-1.5 py-0.5 text-label text-muted-foreground hover:bg-muted hover:text-foreground" onclick={() => setFields(list)}>{label}</button>
            {/each}
          </div>
          <div class="rounded-md border border-border/60 py-1">
            {#each FIELD_GROUPS as group, g (g)}
              {#if g}<div class="my-1 border-t border-border/60"></div>{/if}
              {#each group as [key, label] (key)}
                <label class="flex cursor-pointer items-center gap-2 px-2 py-0.5 hover:bg-muted">
                  <input type="checkbox" class="accent-primary" checked={fields.includes(key)} onchange={() => toggleField(key)} />
                  <span>{label}</span>
                </label>
              {/each}
            {/each}
          </div>
          <p class="text-label text-muted-foreground">IAS、马赫按标准大气换算；质量按空重加半油估算，升力系数和能量是近似值。</p>
        </section>
      {/if}
      <section class="space-y-1.5 border-t border-border/60 pt-3">
        <ul class="space-y-1">
          {#each tracks as t, i (t.id ?? `s${t.slot}`)}
            {@const ctl = now[i] ? controlsLabel(controlsAt(t.controls, at)) : ""}
            {@const vec = show.vectors && now[i] ? vectors(i) : null}
            <li class="rounded-md border border-border/60 px-2 py-1">
              <div class="flex items-baseline justify-between gap-2">
                <span class="truncate font-semibold {TEAM_TEXT[t.team] || 'text-foreground'}">{nameOf(t)}</span>
                {#if now[i]}
                  {@const kmh = now[i].speed != null ? Math.round(now[i].speed) : null}
                  <span class="num shrink-0 text-muted-foreground">{`${Math.round(now[i].alt)} 米`}{kmh != null ? ` · ${kmh} km/h` : ""}</span>
                {:else}
                  <span class="shrink-0 text-muted-foreground">不在空中</span>
                {/if}
              </div>
              {#if ctl || vec?.angle != null}
                <div class="flex justify-between gap-2 text-label text-muted-foreground">
                  <span class="num">{vec?.angle != null ? `机头与速度夹角 ${vec.angle}°` : ""}</span>
                  <span>{ctl}</span>
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
      <details class="text-label text-muted-foreground">
        <summary class="cursor-pointer select-none">图例</summary>
        <p class="mt-1">虚线是飞机到地面的高度线，✕ 是击杀时被击毁一方的位置，机头前的黄色短线是机炮在开火，细虚线和白点是飞行中的导弹（旁边是型号和离最近敌机的距离，型号从击杀记录认出，认不出就写「导弹」）。打开「速度矢量和机头指向」后，实线箭头是速度方向，虚线是机头指向。点击下面时间线里的一条击杀可以跳到那一刻。</p>
      </details>
    </aside>
  </div>
</section>

<style>
  /* ground relief (meshDrawn): the page's background with amber-800 (dark: amber-200) over it, 6–70 %; lines a little stronger */
  .tb0 { fill: #f1ece7; stroke: #e7dad0; }
  .tb1 { fill: #ebe1da; stroke: #e1cfc3; }
  .tb2 { fill: #e5d7cc; stroke: #dbc4b5; }
  .tb3 { fill: #dfccbf; stroke: #d5baa8; }
  .tb4 { fill: #d9c1b1; stroke: #cfaf9a; }
  .tb5 { fill: #d4b7a4; stroke: #c9a48d; }
  .tb6 { fill: #ceac96; stroke: #c49a7f; }
  .tb7 { fill: #c8a189; stroke: #be8f72; }
  .tb8 { fill: #c2977c; stroke: #b88565; }
  .tb9 { fill: #bc8c6e; stroke: #b27a57; }
  .tb10 { fill: #b68261; stroke: #ac6f4a; }
  .tb11 { fill: #b07753; stroke: #a6653c; }
  :global(.dark) .tb0 { fill: #1a1a19; stroke: #323025; }
  :global(.dark) .tb1 { fill: #282720; stroke: #403c2c; }
  :global(.dark) .tb2 { fill: #363327; stroke: #4e4933; }
  :global(.dark) .tb3 { fill: #44402e; stroke: #5c563a; }
  :global(.dark) .tb4 { fill: #524d35; stroke: #6a6241; }
  :global(.dark) .tb5 { fill: #60593c; stroke: #786f48; }
  :global(.dark) .tb6 { fill: #6e6643; stroke: #867b4f; }
  :global(.dark) .tb7 { fill: #7c724a; stroke: #948856; }
  :global(.dark) .tb8 { fill: #8a7f51; stroke: #a2955d; }
  :global(.dark) .tb9 { fill: #988c58; stroke: #b0a164; }
  :global(.dark) .tb10 { fill: #a6985f; stroke: #bfae6b; }
  :global(.dark) .tb11 { fill: #b4a566; stroke: #cdbb72; }
</style>
