// Duel and energy analysis of two aircraft's flight paths
// (ReplayDuel.svelte, ReplayEnergy.svelte).

import { trackAt } from "#lib/replay/tracks.js";

// Duel geometry: how two aircraft stood against each other over time.

/** A track's points split into pieces (runs without a break). */
export function piecesOf(points = []) {
  const out = [];
  let cur = [];
  for (const p of points) {
    if (p) cur.push(p);
    else if (cur.length) (out.push(cur), (cur = []));
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Where a track (its pieces) is at `t`, as `trackAt`, or null. */
export function pieceAt(pieces, t, grace = 0) {
  for (const piece of pieces) {
    const p = trackAt(piece, t, grace);
    if (p) return p;
  }
  return null;
}

const DEG = 180 / Math.PI;
/** The angle (degrees, 0–180) between two vectors, or null if either is ~0. */
function angleBetween(a, b) {
  const la = Math.hypot(...a);
  const lb = Math.hypot(...b);
  if (!(la > 1e-6 && lb > 1e-6)) return null;
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
}

/**
 * Who is on whose tail: A is offensive when its flight path points within
 * `OFFENSIVE.nose` degrees of B (`ata`) and it is behind B, within
 * `OFFENSIVE.tail` degrees of B's tail (`aot`); B the other way round;
 * else neutral.
 */
export const OFFENSIVE = { nose: 60, tail: 90 };

/**
 * Pursuit: how a chasing aircraft points at the one it chases. Lead: its
 * flight path points ahead of the target (where the target is going);
 * pure: at the target, within `PURSUIT.pure` degrees; lag: behind it. An
 * aircraft is chasing when the other is in front of it (within
 * `PURSUIT.nose` degrees), it is not ahead of the other's wings line
 * (within `PURSUIT.tail` degrees of the other's tail) and within
 * `PURSUIT.range` metres.
 */
export const PURSUIT = { pure: 5, nose: 90, tail: 120, range: 3000 };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/**
 * The pursuit angle of an aircraft flying `v` towards a target along
 * `los` (from it to the target) and flying `vt`: degrees off the line of
 * sight, positive ahead of the target (lead) and negative behind (lag),
 * measured in the plane of the line of sight and the target's motion
 * across it; null when it is not chasing.
 */
export function pursuitAngle(v, los, vt, ata, aot, range) {
  if (ata == null || aot == null || ata >= PURSUIT.nose || aot >= PURSUIT.tail || !(range <= PURSUIT.range) || range < 1) return null;
  const l = los.map((c) => c / range);
  const across = vt.map((c, i) => c - dot(vt, l) * l[i]); // the target's motion across the line of sight
  const n = Math.hypot(...across);
  const along = dot(v, l);
  // the target flying straight along the line of sight: no ahead or behind
  if (n < 0.1 * Math.hypot(...vt)) return Math.abs(ata) <= PURSUIT.pure ? 0 : null;
  const side = dot(v, across) / n;
  return (Math.atan2(side, along) * 180) / Math.PI;
}
/** "lead", "pure" or "lag" for a pursuit angle (null when not chasing). */
export const pursuitKind = (p) => (p == null ? null : p > PURSUIT.pure ? "lead" : p < -PURSUIT.pure ? "lag" : "pure");

/**
 * Two aircraft against each other, every `step` seconds while both fly:
 * [{ t, range (m), closure (km/h, + closing), alt (m, A's height over B),
 *  a: { ata, aot }, b: { ata, aot }, side (1: A on B's tail, -1: B on A's,
 *  0: neutral) }]. `ata` is how far (degrees) the aircraft's flight path
 * points off the line to the other (0: straight at it); `aot` is how far
 * it is off the other's tail (0: right behind it, 180: head on). Both from
 * the paths' velocities, which is where the aircraft is going (its nose
 * differs by the angle of attack). Also `cross` (degrees between the two
 * flight paths) and `ha` / `hb` (each one's compass heading, radians).
 */
export function duelSeries(trackA, trackB, step = 0.5) {
  const pa = piecesOf(trackA?.points);
  const pb = piecesOf(trackB?.points);
  if (!pa.length || !pb.length) return [];
  const from = Math.max(pa[0][0][0], pb[0][0][0]);
  const lastOf = (ps) => ps[ps.length - 1][ps[ps.length - 1].length - 1][0];
  const to = Math.min(lastOf(pa), lastOf(pb));
  const out = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
    const a = pieceAt(pa, t);
    const b = pieceAt(pb, t);
    if (!a || !b) continue;
    const los = [b.x - a.x, b.alt - a.alt, b.z - a.z]; // A → B
    const range = Math.hypot(...los);
    const va = [a.vx, a.valt, a.vz];
    const vb = [b.vx, b.valt, b.vz];
    const rel = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
    const closure = range > 1 ? (-(rel[0] * los[0] + rel[1] * los[1] + rel[2] * los[2]) / range) * 3.6 : 0;
    const back = los.map((c) => -c);
    const ata = (v, l) => angleBetween(v, l);
    // off the other's tail: the other's velocity against the line to it
    const aA = { ata: ata(va, los), aot: angleBetween(vb, los) };
    const aB = { ata: ata(vb, back), aot: angleBetween(va, back) };
    aA.lead = pursuitAngle(va, los, vb, aA.ata, aA.aot, range);
    aB.lead = pursuitAngle(vb, back, va, aB.ata, aB.aot, range);
    const on = (s) => s.ata != null && s.aot != null && s.ata < OFFENSIVE.nose && s.aot < OFFENSIVE.tail;
    const side = on(aA) ? 1 : on(aB) ? -1 : 0;
    const cross = angleBetween(va, vb);
    const ha = Math.atan2(a.vx, a.vz);
    const hb = Math.atan2(b.vx, b.vz);
    out.push({ t: Math.round(t * 100) / 100, range, closure, alt: a.alt - b.alt, a: aA, b: aB, side, cross, ha, hb });
  }
  return out;
}

/**
 * Totals over a duel series: seconds each side was offensive and neutral,
 * the closest range and when.
 */
export function duelTotals(series, step = 0.5) {
  const out = { a: 0, b: 0, neutral: 0, minRange: null, minAt: null };
  for (const s of series) {
    if (s.side === 1) out.a += step;
    else if (s.side === -1) out.b += step;
    else out.neutral += step;
    if (out.minRange == null || s.range < out.minRange) (out.minRange = s.range), (out.minAt = s.t);
  }
  return out;
}

/**
 * One side's pursuit over a duel series (`who` "a" or "b"): seconds
 * chasing in each kind, the mean closing speed (km/h) in each, and the
 * overshoots: times it sat on the other's tail (OFFENSIVE) within 1 km
 * and within 3 s flew past the other's wing line (the other's tail more
 * than 90° off), the two flying the same way (not a head-on pass).
 */
export function pursuitTotals(series, who, step = 0.5) {
  const out = { time: 0, lead: 0, pure: 0, lag: 0, closure: { lead: null, pure: null, lag: null }, overshoots: [] };
  const sum = { lead: 0, pure: 0, lag: 0 };
  const mine = who === "a" ? 1 : -1;
  let chasing = null; // when it last sat on the other's tail close in
  for (const s of series) {
    const me = s[who];
    const kind = pursuitKind(me.lead);
    if (kind) {
      out.time += step;
      out[kind] += step;
      sum[kind] += s.closure;
    }
    if (s.side === mine && s.range < 1000) chasing = s.t;
    if (chasing != null && s.t - chasing > 3) chasing = null;
    if (chasing != null && me.aot != null && me.aot > 90 && s.cross < 90 && s.range < 1000) {
      const last = out.overshoots[out.overshoots.length - 1];
      if (last == null || s.t - last > 5) out.overshoots.push(s.t);
      chasing = null;
    }
  }
  for (const k of ["lead", "pure", "lag"]) out.closure[k] = out[k] ? sum[k] / (out[k] / step) : null;
  return out;
}

/**
 * The pair a duel view starts with: the first two tracks with paths on
 * different teams (else the first two), as indexes, or null.
 */
export function duelPair(tracks = []) {
  const flying = tracks.map((t, i) => ((t.points || []).some(Boolean) ? i : -1)).filter((i) => i >= 0);
  if (flying.length < 2) return null;
  for (const i of flying) for (const j of flying) if (j > i && tracks[i].team && tracks[j].team && tracks[i].team !== tracks[j].team) return [i, j];
  return [flying[0], flying[1]];
}

// Energy: what each aircraft did with its speed and height.

const G0 = 9.81;
/**
 * An aircraft's energy and manoeuvring every `step` seconds while it flies:
 * [{ t, speed (km/h), alt (m), es (specific energy, m: height + v²/2g),
 * ps (specific excess power, m/s: how fast es changes), turn (°/s, how
 * fast the flight path turns), g (load factor) }]. Place and velocity
 * come from a straight-line fit through the raw samples within ±`w` s
 * (the samples' times jitter: two a fifth of a second apart can be a few
 * metres apart, which a curve through them turns into spikes), and
 * accelerations from the velocities ±`span` s apart.
 */
export function energySeries(track, step = 0.5, span = 1, w = 1) {
  const pieces = piecesOf(track?.points);
  const out = [];
  for (const piece of pieces) {
    const from = piece[0][0] + span;
    const to = piece[piece.length - 1][0] - span;
    if (to <= from) continue;
    const firstAt = (t) => {
      let lo = 0;
      let hi = piece.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (piece[mid][0] < t) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    // [place [x, alt, z], velocity] at t from the samples around it, or null
    const fit = (t, ww = w) => {
      const i0 = firstAt(t - ww);
      let n = 0;
      let st = 0;
      let stt = 0;
      const sp = [0, 0, 0];
      const stp = [0, 0, 0];
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = i0; i < piece.length && piece[i][0] <= t + ww; i++) {
        const p = piece[i];
        const dt = p[0] - t;
        const c = [p[1], p[3], p[2]];
        n++;
        lo = Math.min(lo, dt);
        hi = Math.max(hi, dt);
        st += dt;
        stt += dt * dt;
        for (let k = 0; k < 3; k++) (sp[k] += c[k]), (stp[k] += dt * c[k]);
      }
      const den = n * stt - st * st;
      // sparse samples (straight flight): two far enough apart will do, else look wider
      if (n < 2 || hi - lo < 0.8 || !(den > 1e-6)) return ww < 2 * w ? fit(t, 2 * w) : null;
      const v = sp.map((_, k) => (n * stp[k] - st * sp[k]) / den);
      const p = sp.map((_, k) => (sp[k] - v[k] * st) / n);
      return [p, v];
    };
    const es = ([p, v]) => p[1] + (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) / (2 * G0);
    for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
      const a = fit(t - span);
      const m = fit(t);
      const b = fit(t + span);
      if (!a || !m || !b) continue;
      const v = Math.hypot(...m[1]);
      const acc = [0, 1, 2].map((i) => (b[1][i] - a[1][i]) / (2 * span));
      const turn = v > 20 ? (angleBetween(a[1], b[1]) ?? 0) / (2 * span) : 0;
      const g = Math.hypot(acc[0], acc[1] + G0, acc[2]) / G0;
      const ps = (es(b) - es(a)) / (2 * span);
      if (g > 15 || Math.abs(ps) > 300) continue; // a jump in the path, not flying
      out.push({ t: Math.round(t * 100) / 100, speed: v * 3.6, alt: m[0][1], es: es(m), ps, turn, g });
    }
  }
  return out;
}

/** Turning faster than this (°/s) counts as turning in `energyTotals`. */
export const TURNING = 6;

/**
 * Totals over an energy series: { time, gained, lost (m of specific energy),
 * turned (degrees while turning), turnLost (energy lost while turning),
 * efficiency (degrees turned per 100 m lost while turning, null if none
 * lost), sustained (share of turning time with ps ≥ −10 m/s: turning
 * without bleeding energy), turnTime, maxG, avgSpeed, avgAlt }.
 */
export function energyTotals(series, step = 0.5) {
  const out = { time: 0, gained: 0, lost: 0, turned: 0, turnLost: 0, turnTime: 0, sustainedTime: 0, maxG: 0, avgSpeed: 0, avgAlt: 0 };
  for (const s of series) {
    out.time += step;
    const d = s.ps * step;
    if (d > 0) out.gained += d;
    else out.lost -= d;
    if (s.turn >= TURNING) {
      out.turnTime += step;
      out.turned += s.turn * step;
      if (d < 0) out.turnLost -= d;
      if (s.ps >= -10) out.sustainedTime += step;
    }
    out.maxG = Math.max(out.maxG, s.g);
    out.avgSpeed += s.speed;
    out.avgAlt += s.alt;
  }
  const n = series.length || 1;
  out.avgSpeed /= n;
  out.avgAlt /= n;
  return {
    ...out,
    efficiency: out.turnLost > 1 ? (out.turned / out.turnLost) * 100 : null,
    sustained: out.turnTime ? out.sustainedTime / out.turnTime : null,
  };
}

// Merges: where two aircraft pass each other, and what came of it.

/** Closer than this (m), flying more than 90° apart, at the closest point: a merge. */
export const MERGE_RANGE = 1000;

/** The sample of an energy series nearest `t` (within a second), or null. */
export function energyAt(series, t) {
  let lo = 0;
  let hi = series.length - 1;
  if (hi < 0) return null;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (series[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const s = Math.abs(series[hi].t - t) < Math.abs(series[lo].t - t) ? series[hi] : series[lo];
  return Math.abs(s.t - t) <= 1 ? s : null;
}

/** How far a heading turned (radians, + clockwise seen from above) from sample i to j of a duel series. */
function headingTurn(series, i, j, key) {
  let sum = 0;
  for (let k = i + 1; k <= j; k++) {
    let d = series[k][key] - series[k - 1][key];
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    sum += d;
  }
  return sum;
}

/**
 * The merges in a duel series (`duelSeries`), with the two aircraft's
 * energy series (`energySeries`, optional): [{ t, range (m), cross (°),
 * alt (m, A over B), speed: { a, b } (km/h), es: { a, b } (m, energy height
 * at the merge), kind ("one": they turned opposite ways, nose to nose;
 * "two": the same way, nose to tail; null: one of them hardly turned),
 * turn: { a, b } (° turned in the 8 s after, + right), first ("a" / "b":
 * who got on the other's tail first before the next merge, within
 * `window` s; null: nobody), after (s from the merge to that), spent:
 * { a, b } (energy height lost from the merge to then, m; + spent) }].
 */
export function duelMerges(series, energyA = [], energyB = [], window = 30) {
  const found = [];
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    if (!(s.range < MERGE_RANGE) || !(s.cross > 90)) continue;
    let min = true;
    for (let k = Math.max(0, i - 4); k <= Math.min(series.length - 1, i + 4); k++) {
      if (k !== i && Math.abs(series[k].t - s.t) <= 2.5 && series[k].range < s.range) min = false;
    }
    if (!min) continue;
    const last = found[found.length - 1];
    if (last && s.t - series[last].t < 5) {
      if (s.range < series[last].range) found[found.length - 1] = i;
      continue;
    }
    found.push(i);
  }
  return found.map((i, n) => {
    const s = series[i];
    const next = n + 1 < found.length ? series[found[n + 1]].t : Infinity;
    const end = Math.min(next, s.t + window);
    // samples after the merge, while the series runs on without a gap
    let j = i;
    while (j + 1 < series.length && series[j + 1].t <= end && series[j + 1].t - series[j].t <= 1.5) j++;
    let k8 = i;
    while (k8 < j && series[k8 + 1].t <= s.t + 8) k8++;
    const ta = (headingTurn(series, i, k8, "ha") * 180) / Math.PI;
    const tb = (headingTurn(series, i, k8, "hb") * 180) / Math.PI;
    const kind = Math.abs(ta) < 20 || Math.abs(tb) < 20 ? null : Math.sign(ta) === Math.sign(tb) ? "two" : "one";
    let first = null;
    let at = null;
    for (let k = i + 1; k <= j; k++) {
      if (series[k].side) {
        first = series[k].side === 1 ? "a" : "b";
        at = series[k].t;
        break;
      }
    }
    const upto = at ?? series[j].t;
    const ea = energyAt(energyA, s.t);
    const eb = energyAt(energyB, s.t);
    const ea2 = energyAt(energyA, upto);
    const eb2 = energyAt(energyB, upto);
    return {
      t: s.t,
      range: s.range,
      cross: s.cross,
      alt: s.alt,
      speed: { a: ea?.speed ?? null, b: eb?.speed ?? null },
      es: { a: ea?.es ?? null, b: eb?.es ?? null },
      kind,
      turn: { a: ta, b: tb },
      first,
      after: at != null ? at - s.t : null,
      spent: { a: ea && ea2 ? ea.es - ea2.es : null, b: eb && eb2 ? eb.es - eb2.es : null },
    };
  });
}

/**
 * A's angular advantage over B at a duel sample (degrees, −180 to 180):
 * + when A points at B and sits behind it, − the other way round, 0 when
 * they are even (head on, or side by side).
 */
export const angleAdvantage = (s) =>
  s.a.ata == null || s.b.ata == null || s.a.aot == null || s.b.aot == null ? null : (s.b.ata - s.a.ata + (s.b.aot - s.a.aot)) / 2;

/**
 * Energy against angles over a duel series: [{ t, de (m: A's energy height
 * minus B's), da (°, `angleAdvantage`) }] where both are known, and the
 * seconds in each quadrant: { both (A ahead on both), energy (A on energy,
 * B on angles), angles (A on angles, B on energy), none (B ahead on both),
 * even (within `evenE` m and `evenA`°) }.
 */
export function energyAngles(series, energyA = [], energyB = [], step = 0.5, evenE = 100, evenA = 15) {
  const points = [];
  const time = { both: 0, energy: 0, angles: 0, none: 0, even: 0 };
  for (const s of series) {
    const ea = energyAt(energyA, s.t);
    const eb = energyAt(energyB, s.t);
    const da = angleAdvantage(s);
    if (!ea || !eb || da == null) continue;
    const de = ea.es - eb.es;
    points.push({ t: s.t, de, da });
    if (Math.abs(de) < evenE && Math.abs(da) < evenA) time.even += step;
    else if (de >= 0) time[da >= 0 ? "both" : "energy"] += step;
    else time[da >= 0 ? "angles" : "none"] += step;
  }
  return { points, time };
}
