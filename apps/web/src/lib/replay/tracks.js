// Flight paths of a replay (summary.tracks): rounds, smooth positions
// between samples, flaps and air brakes, which way an aircraft points
// (from its path, or the replay's own attitude and camera).


/**
 * The rounds of a battle played as several rounds in one game (custom
 * battles: every aircraft is put back at its spawn together when a round
 * ends), found from the flight paths (summary.tracks): a round starts when
 * most aircraft start a new piece of path within a few seconds of each
 * other. [{ n, start, end }] in seconds (`end` of the last: `duration`);
 * one round for an ordinary battle, none without paths.
 */
export function trackRounds(tracks = [], duration = null) {
  const starts = [];
  let flying = 0;
  tracks.forEach((t, i) => {
    let prev = null;
    let any = false;
    for (const p of t.points || []) {
      if (p && !prev) starts.push({ time: p[0], track: i });
      if (p) any = true;
      prev = p;
    }
    if (any) flying++;
  });
  if (!starts.length) return [];
  starts.sort((a, b) => a.time - b.time);
  const need = Math.max(2, Math.ceil(flying * 0.6));
  const begins = [];
  for (let i = 0; i < starts.length; ) {
    let j = i;
    while (j + 1 < starts.length && starts[j + 1].time - starts[i].time <= 3) j++;
    const group = starts.slice(i, j + 1);
    if (!begins.length || new Set(group.map((s) => s.track)).size >= need) begins.push(group[0].time);
    i = j + 1;
  }
  const last = Math.max(Number(duration) || 0, ...tracks.flatMap((t) => (t.points || []).filter(Boolean).map((p) => p[0])));
  return begins.map((start, i) => ({ n: i + 1, start, end: begins[i + 1] ?? last }));
}

// Flight paths between their samples (about two a second per aircraft,
// fewer where it flew straight): a cubic curve through each pair of
// samples whose slopes come from the neighbours (Catmull-Rom in time), so
// paths and moving aircraft turn smoothly instead of in corners.

/** The slope (units per second) of a piece's value `k` at sample `i`. */
function slope(piece, i, k) {
  const a = piece[Math.max(0, i - 1)];
  const b = piece[Math.min(piece.length - 1, i + 1)];
  return b[0] > a[0] ? (b[k] - a[k]) / (b[0] - a[0]) : 0;
}

/** Value `k` and its rate between samples i and i + 1 at fraction f. */
function curve(piece, i, k, f) {
  const a = piece[i];
  const b = piece[i + 1];
  const dt = b[0] - a[0];
  const [m0, m1] = [slope(piece, i, k) * dt, slope(piece, i + 1, k) * dt];
  const [f2, f3] = [f * f, f * f * f];
  const value = (2 * f3 - 3 * f2 + 1) * a[k] + (f3 - 2 * f2 + f) * m0 + (-2 * f3 + 3 * f2) * b[k] + (f3 - f2) * m1;
  const rate = dt > 0 ? ((6 * f2 - 6 * f) * a[k] + (3 * f2 - 4 * f + 1) * m0 + (-6 * f2 + 6 * f) * b[k] + (3 * f2 - 2 * f) * m1) / dt : 0;
  return [value, rate];
}

/**
 * Where a piece of a path ([[t, x, z, altitude]]) is at `t`: { x, z, alt,
 * vx, vz, valt (m/s), speed (km/h) }, or null outside it (up to `grace`
 * seconds after its last sample counts as its last place).
 */
export function trackAt(piece, t, grace = 2) {
  if (!piece.length || t < piece[0][0] || t > piece[piece.length - 1][0] + grace) return null;
  if (piece.length === 1 || t >= piece[piece.length - 1][0]) {
    const p = piece[piece.length - 1];
    const n = piece.length - 1;
    const v = piece.length > 1 ? [slope(piece, n, 1), slope(piece, n, 2), slope(piece, n, 3)] : [0, 0, 0];
    return { x: p[1], z: p[2], alt: p[3], vx: v[0], vz: v[1], valt: v[2], speed: piece.length > 1 ? Math.hypot(...v) * 3.6 : null };
  }
  let lo = 0;
  let hi = piece.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (piece[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const dt = piece[hi][0] - piece[lo][0];
  const f = dt > 0 ? (t - piece[lo][0]) / dt : 0;
  const [x, vx] = curve(piece, lo, 1, f);
  const [z, vz] = curve(piece, lo, 2, f);
  const [alt, valt] = curve(piece, lo, 3, f);
  return { x, z, alt, vx, vz, valt, speed: Math.hypot(vx, vz, valt) * 3.6 };
}

/** A piece with points added along the curve, at most every `step` seconds. */
export function smoothPiece(piece, step = 0.25) {
  if (piece.length < 3) return piece;
  const out = [piece[0]];
  for (let i = 0; i + 1 < piece.length; i++) {
    const dt = piece[i + 1][0] - piece[i][0];
    const n = Math.min(16, Math.ceil(dt / step));
    for (let j = 1; j < n; j++) {
      const f = j / n;
      out.push([piece[i][0] + dt * f, curve(piece, i, 1, f)[0], curve(piece, i, 2, f)[0], curve(piece, i, 3, f)[0]]);
    }
    out.push(piece[i + 1]);
  }
  return out;
}

/**
 * An aircraft's flaps and airbrake at `t` from a track's `controls`
 * ([[t, flaps, airbrake]] where they change, 0–15): { flaps, airbrake } in
 * per cent, or null without data.
 */
export function controlsAt(controls, t) {
  if (!controls?.length) return null;
  let hit = null;
  let lo = 0;
  let hi = controls.length - 1;
  if (t < controls[0][0]) return { flaps: 0, airbrake: 0 };
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (controls[mid][0] <= t) (hit = controls[mid]), (lo = mid + 1);
    else hi = mid - 1;
  }
  return { flaps: stepPercent(hit[1]), airbrake: stepPercent(hit[2]) };
}
// The game stores these as 16 steps, rounded down: 20 % is step 3, but the
// 33 % take-off flaps (1/3) come out as step 4, so step 4 reads 33 %, not 27 %
// (checked with a Bf 109 F-4 replay: combat 20 % = 3, take-off 33 % = 4,
// landing 100 % = 15).
const stepPercent = (n) => (n === 4 ? 33 : Math.round((n / 15) * 100));

/** "襟翼 20% · 减速板 100%" (the parts that are out), or "". */
export function controlsLabel(c) {
  if (!c) return "";
  return [c.flaps ? `襟翼 ${c.flaps}%` : "", c.airbrake ? `减速板 ${c.airbrake}%` : ""].filter(Boolean).join(" · ");
}

/**
 * Which way an aircraft points, from where it is at `t` (`a`) and `dt`
 * seconds later (`b`), both from `trackAt`: unit vectors { f (forward),
 * r (right wing), u (up) } in world [x, altitude, z], banked into turns as
 * in a coordinated turn; null when it hardly moves.
 */
export function attitude(a, b, dt) {
  const v = Math.hypot(a.vx, a.valt, a.vz);
  if (!(v > 5)) return null;
  const f = [a.vx / v, a.valt / v, a.vz / v];
  const h = Math.atan2(a.vx, a.vz);
  const vh = Math.hypot(a.vx, a.vz);
  let bank = 0;
  if (b && dt > 0 && vh > 5 && Math.hypot(b.vx, b.vz) > 5) {
    const turn = Math.atan2(Math.sin(Math.atan2(b.vx, b.vz) - h), Math.cos(Math.atan2(b.vx, b.vz) - h)) / dt;
    bank = Math.max(-1.4, Math.min(1.4, Math.atan((vh * turn) / 9.81)));
  }
  // level: right is horizontal, up is square to forward
  const r0 = [Math.cos(h), 0, -Math.sin(h)];
  let u0 = [-f[1] * f[0], 1 - f[1] * f[1], -f[1] * f[2]];
  const n = Math.hypot(...u0);
  u0 = n > 1e-6 ? u0.map((c) => c / n) : [-Math.sin(h), 0, -Math.cos(h)];
  const [c, s] = [Math.cos(bank), Math.sin(bank)];
  return { f, r: r0.map((x, i) => x * c - u0[i] * s), u: u0.map((x, i) => x * c + r0[i] * s) };
}


/** [heading, pitch, bank] in degrees (the replay's own, see unpackEuler) → { f, r, u } as `attitude` gives. */
export function eulerAxes([heading, pitch, bank]) {
  const [h, p, b] = [heading, pitch, bank].map((d) => (d * Math.PI) / 180);
  // the nose is +x: turned by the bank about x, the pitch about z, the heading about y
  const turn = (v) => {
    let [x, y, z] = v;
    [y, z] = [y * Math.cos(b) - z * Math.sin(b), y * Math.sin(b) + z * Math.cos(b)];
    [x, y] = [x * Math.cos(p) - y * Math.sin(p), x * Math.sin(p) + y * Math.cos(p)];
    [x, z] = [x * Math.cos(h) + z * Math.sin(h), -x * Math.sin(h) + z * Math.cos(h)];
    return [x, y, z];
  };
  const f = turn([1, 0, 0]);
  const u = turn([0, 1, 0]);
  return { f, u, r: [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]] };
}

/**
 * Which way an aircraft pointed at `t` from a track's `attitude` ([[t,
 * heading, pitch, bank]]): { f, r, u } as `attitude` gives, between two
 * samples turned part of the way; null outside them (or more than 3 s
 * between them).
 */
export function attitudeAt(list, t) {
  if (!list?.length || t < list[0][0] || t > list[list.length - 1][0] + 0.5) return null;
  let lo = 0;
  let hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const a = eulerAxes(list[lo].slice(1));
  if (t >= list[hi][0] || hi === lo) return t >= list[hi][0] ? eulerAxes(list[hi].slice(1)) : a;
  if (list[hi][0] - list[lo][0] > 3) return a;
  const b = eulerAxes(list[hi].slice(1));
  const k = (t - list[lo][0]) / (list[hi][0] - list[lo][0]);
  const mix = (p, q) => {
    const v = p.map((x, i) => x + (q[i] - x) * k);
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  };
  const f = mix(a.f, b.f);
  let u = mix(a.u, b.u);
  // square to the nose again
  const d = f[0] * u[0] + f[1] * u[1] + f[2] * u[2];
  u = u.map((x, i) => x - d * f[i]);
  const n = Math.hypot(...u) || 1;
  u = u.map((x) => x / n);
  return { f, u, r: [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]] };
}

/**
 * Which way the recording player's camera looked at `t` from a track's
 * `camera` ([[t, heading, pitch, bank]], as `attitude`): { f, r, u } as
 * `attitudeAt` gives, or null where there is none (before, after, or more
 * than 1.5 s between two samples: the replay showed something else).
 */
export function cameraAt(list, t) {
  if (!list?.length || t < list[0][0] || t > list[list.length - 1][0] + 0.5) return null;
  let lo = 0;
  let hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  if (t < list[hi][0] && list[hi][0] - list[lo][0] > 1.5) return null;
  return attitudeAt(list, t);
}
