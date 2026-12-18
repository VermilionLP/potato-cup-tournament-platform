// Aircraft shapes for the flight path view (ReplayTracks.svelte).


// Aircraft outlines, metres around the middle: `wing` the right half seen
// from above, [right, forward], nose to tail (the left half is mirrored),
// wings and tailplanes in one; `fins` [{ x: right, pts: [[up, forward], ...] }];
// `tail` a tailplane up on the fin, { up, pts } (as `wing`);
// `side` the fuselage from the side, [up, forward]; `section` its
// cross-section (what shows from behind): half width, half height, how far
// up its middle is; `span` (m). Simple shapes after the real ones (sizes
// from their published dimensions); `GENERIC` for any other aircraft.
const GENERIC = {
  span: 11.2,
  wing: [[0, 5.2], [0.7, 1.4], [5.6, -0.2], [5.6, -1.2], [0.7, -1.6], [0.45, -3.8], [2.2, -4.4], [2.2, -5], [0, -5]],
  fins: [{ x: 0, pts: [[0, -3], [2.1, -4.5], [2.1, -5.1], [0, -5]] }],
  side: [[0, 5.2], [0.55, 3], [0.95, 0.6], [0.6, -1.4], [0.25, -5], [-0.15, -5], [-0.65, -1.2], [-0.6, 2.5]],
  section: [0.7, 0.7, 0.15],
};
export const PLANE_MODELS = {
  generic: GENERIC,
  // F-15: 13.05 m span, 19.4 m long; big intakes, a 45° wing with a straight trailing edge and raked tips, twin fins
  f15: {
    span: 13.05,
    wing: [[0, 9.7], [0.25, 8.9], [0.45, 7.9], [0.6, 6.9], [0.72, 5.9], [0.8, 4.9], [0.9, 4.6], [1.65, 4.25], [1.75, 3.6], [1.95, 2.4], [2.05, 1.4], [6.3, -3.4], [6.52, -3.9], [6.52, -5.3], [2.1, -5.1], [2.0, -5.5], [2.1, -5.6], [3.5, -7.3], [3.6, -6.95], [4.3, -7.8], [4.3, -9.2], [2.1, -9.5], [1.9, -9.9], [1.5, -9.6], [0.6, -9.6], [0.35, -8.8], [0, -8.8]],
    fins: [{ x: -1.6, pts: [[0, -5.7], [3.0, -8.4], [3.0, -9.5], [0, -9.3]] }, { x: 1.6, pts: [[0, -5.7], [3.0, -8.4], [3.0, -9.5], [0, -9.3]] }],
    side: [[0, 9.7], [0.45, 7.6], [1.0, 5.6], [1.45, 4.3], [1.05, 2.4], [0.7, -9.4], [-0.3, -9.7], [-0.8, -6], [-1.0, 3], [-0.6, 6.5]],
    section: [1.9, 0.8, 0.1],
  },
  // Rafale: 10.9 m span, 15.3 m long; delta wing and canards, one fin
  rafale: {
    span: 10.9,
    wing: [[0, 7.6], [0.5, 5.5], [0.8, 3.4], [1.0, 2.9], [2.7, 1.7], [2.7, 1.2], [1.0, 1.4], [1.05, 0.7], [5.45, -4.5], [5.45, -5.3], [1.2, -5.5], [0.6, -7.6], [0, -7.6]],
    fins: [{ x: 0, pts: [[0, -2.4], [3.4, -6.3], [3.4, -7.2], [0, -7.4]] }],
    side: [[0, 7.6], [0.4, 5.5], [0.95, 4.3], [1.2, 3.0], [0.8, 0.9], [0.5, -7.4], [-0.4, -7.6], [-0.75, -3], [-0.8, 2], [-0.4, 5]],
    section: [1.1, 0.8, 0],
  },
  // MiG-15: 10.08 m span, 10.1 m long; 35° swept wing, high tailplane on a big swept fin
  mig15: {
    span: 10.08,
    wing: [[0, 4.8], [0.6, 4.3], [0.68, 0.9], [5.04, -2.2], [5.04, -3.3], [0.72, -1.6], [0.5, -4.0], [0.35, -5.3], [0, -5.3]],
    fins: [{ x: 0, pts: [[0, -2.6], [2.5, -5.0], [2.6, -5.9], [0.3, -5.4]] }],
    tail: { up: 2.0, pts: [[0, -4.6], [1.7, -5.2], [1.7, -5.7], [0, -5.6]] },
    side: [[0, 4.8], [0.6, 4.6], [0.7, 2.6], [1.15, 1.8], [0.75, -0.2], [0.4, -5.2], [-0.3, -5.3], [-0.7, -1], [-0.65, 3.5], [-0.5, 4.6]],
    section: [0.72, 0.75, 0],
  },
  // MiG-17: 9.63 m span, 11.26 m long; more sweep (45° inboard), longer
  mig17: {
    span: 9.63,
    wing: [[0, 5.4], [0.6, 4.9], [0.68, 1.6], [4.82, -2.6], [4.82, -3.6], [0.72, -1.3], [0.5, -4.6], [0.35, -5.9], [0, -5.9]],
    fins: [{ x: 0, pts: [[0, -3.0], [2.6, -5.7], [2.7, -6.5], [0.3, -6.0]] }],
    tail: { up: 2.1, pts: [[0, -5.2], [1.6, -5.9], [1.6, -6.3], [0, -6.2]] },
    side: [[0, 5.4], [0.6, 5.2], [0.7, 3.0], [1.15, 2.2], [0.75, 0.2], [0.4, -5.8], [-0.3, -5.9], [-0.7, -1], [-0.65, 3.9], [-0.5, 5.2]],
    section: [0.72, 0.75, 0],
  },
  // Yak-3: 9.2 m span, 8.5 m long; tapered wing with round tips
  yak3: {
    span: 9.2,
    wing: [[0, 3.0], [0.45, 2.6], [0.6, 1.8], [0.65, 1.0], [3.6, 0.6], [4.35, 0.25], [4.6, -0.2], [4.4, -0.6], [0.7, -1.0], [0.45, -3.8], [1.65, -4.5], [1.7, -5.0], [0.2, -5.3], [0, -5.5]],
    fins: [{ x: 0, pts: [[0, -3.9], [1.5, -4.8], [1.55, -5.3], [0, -5.5]] }],
    side: [[0, 3.0], [0.5, 2.7], [0.6, 0.2], [1.0, -0.3], [0.7, -1.8], [0.3, -5.4], [-0.2, -5.5], [-0.7, -0.5], [-0.6, 2.4]],
    section: [0.6, 0.65, 0.1],
  },
  // Bf 109: 9.92 m span, 9.0 m long; squarer tips, strut-braced tailplane high on the fin
  bf109: {
    span: 9.92,
    wing: [[0, 3.4], [0.5, 3.0], [0.6, 1.4], [4.6, 0.55], [4.96, 0.25], [4.96, -0.4], [4.7, -0.7], [0.65, -0.9], [0.4, -4.1], [1.6, -4.6], [1.6, -5.2], [0.2, -5.4], [0, -5.6]],
    fins: [{ x: 0, pts: [[0, -4.2], [1.7, -5.0], [1.75, -5.5], [0, -5.6]] }],
    side: [[0, 3.4], [0.5, 3.1], [0.6, 0.5], [0.95, 0.0], [0.65, -1.6], [0.3, -5.5], [-0.2, -5.6], [-0.75, -0.4], [-0.6, 2.6]],
    section: [0.6, 0.7, 0.05],
  },
};

// More jets, the same way.
Object.assign(PLANE_MODELS, {
  // F-16: 9.96 m span, 15.0 m long; cropped delta, one fin, the intake under it
  f16: {
    span: 9.96,
    wing: [[0, 7.5], [0.45, 5.8], [0.75, 3.5], [1.4, 0.6], [1.6, -0.3], [4.98, -3.0], [4.98, -3.9], [1.5, -3.6], [1.5, -4.4], [3.0, -6.0], [3.0, -6.9], [1.0, -6.6], [0.6, -7.5], [0, -7.5]],
    fins: [{ x: 0, pts: [[0, -3.6], [3.3, -6.4], [3.3, -7.2], [0, -7.4]] }],
    side: [[0, 7.5], [0.4, 5.8], [1.0, 4.3], [1.3, 3.0], [0.9, 1.0], [0.6, -7.3], [-0.3, -7.5], [-0.9, -3], [-1.1, 3.5], [-0.5, 5.5]],
    section: [0.8, 0.8, 0],
  },
  // MiG-29: 11.36 m span, 17.3 m long; wide body, twin fins
  mig29: {
    span: 11.36,
    wing: [[0, 8.6], [0.25, 7.6], [0.45, 6.6], [0.65, 5.4], [0.8, 4.4], [1.3, 2.6], [1.8, 0.9], [2.3, -0.6], [5.68, -4.2], [5.68, -5.8], [1.95, -5.1], [1.9, -5.8], [3.9, -8.2], [3.9, -9.1], [1.85, -7.85], [1.7, -7.85], [1.6, -8.0], [0.8, -8.0], [0.6, -7.2], [0, -7.2]],
    fins: [-1.55, 1.55].map((x) => ({ x, pts: [[0, -4.8], [2.6, -7.3], [2.6, -8.2], [0, -8.0]] })),
    side: [[0, 8.6], [0.4, 6.4], [1.0, 5.0], [1.35, 3.8], [0.9, 2.0], [0.6, -8.5], [-0.3, -8.7], [-0.9, -5], [-1.0, 1], [-0.6, 5]],
    section: [2.0, 0.7, 0],
  },
  // Su-27 (and Su-30 / 33 / 35, J-11): 14.7 m span, 21.9 m long; twin fins wide apart, the tail sting
  su27: {
    span: 14.7,
    wing: [[0, 11], [0.3, 10], [0.5, 8.7], [0.7, 6.4], [1.0, 4.1], [1.45, 1.8], [2.0, 0.5], [7.35, -4.1], [7.35, -6.3], [2.0, -4.8], [2.0, -5.4], [4.6, -8.85], [4.3, -9.6], [0.75, -9.6], [0.6, -9.2], [0.45, -10.2], [0.15, -10.9], [0, -11]],
    fins: [-2.15, 2.15].map((x) => ({ x, pts: [[0, -5.6], [3.4, -8.5], [3.4, -9.5], [0, -9.3]] })),
    side: [[0, 11], [0.5, 8.4], [1.2, 6.6], [1.6, 5.0], [1.1, 3.0], [0.6, -11.4], [-0.2, -11.6], [-1.0, -6], [-1.1, 2], [-0.6, 7]],
    section: [2.4, 0.8, 0],
  },
  // F-14: 19.1 m long, wings spread (19.5 m) from the glove's pivot, intakes and nacelles wide apart, big tailplanes
  f14: {
    span: 19.5,
    wing: [[0, 9.5], [0.45, 7.6], [0.75, 5.6], [0.9, 4.0], [2.1, 3.6], [3.4, -0.5], [9.75, -2.6], [9.75, -4.1], [3.6, -4.4], [2.6, -5.0], [2.6, -5.4], [5.2, -8.4], [5.2, -9.1], [2.4, -8.8], [2.3, -9.6], [1.2, -9.6], [0.4, -9.3], [0, -9.6]],
    fins: [-1.6, 1.6].map((x) => ({ x, pts: [[0, -5.4], [3.0, -8.2], [3.0, -9.1], [0, -9.0]] })),
    side: [[0, 9.5], [0.45, 7.6], [1.0, 5.6], [1.45, 4.3], [1.05, 2.4], [0.7, -9.3], [-0.3, -9.6], [-0.8, -6], [-1.0, 3], [-0.6, 6.5]],
    section: [2.4, 0.7, 0],
  },
  // F-4: 11.7 m span, 19.2 m long; the wing's outer panels, one fin
  f4: {
    span: 11.7,
    wing: [[0, 9.6], [0.5, 7.0], [0.85, 3.8], [1.6, 2.6], [1.7, 1.6], [4.6, -1.6], [5.85, -2.0], [5.85, -2.9], [1.7, -2.8], [0.9, -6.4], [3.2, -8.4], [3.2, -9.2], [0.6, -9.0], [0.4, -9.6], [0, -9.6]],
    fins: [{ x: 0, pts: [[0, -5.0], [3.4, -8.0], [3.4, -9.0], [0.2, -9.2]] }],
    side: [[0, 9.6], [0.4, 7.4], [1.0, 5.4], [1.4, 3.8], [1.1, 1.5], [0.6, -9.2], [0, -9.6], [-0.9, -4], [-0.9, 4], [-0.5, 7]],
    section: [1.6, 0.8, 0],
  },
  // Mirage 2000: 9.13 m span, 14.4 m long; a delta, no tailplane
  mirage2000: {
    span: 9.13,
    wing: [[0, 7.2], [0.45, 5.0], [0.8, 2.8], [1.0, 1.6], [4.57, -4.4], [4.57, -5.0], [1.0, -5.2], [0.6, -7.2], [0, -7.2]],
    fins: [{ x: 0, pts: [[0, -1.8], [3.2, -5.6], [3.2, -6.6], [0, -6.9]] }],
    side: [[0, 7.2], [0.35, 5.4], [0.9, 4.0], [1.15, 2.8], [0.8, 1.0], [0.5, -7.0], [-0.3, -7.2], [-0.7, -3], [-0.7, 2], [-0.4, 5]],
    section: [1.0, 0.8, 0],
  },
  // Gripen: 8.4 m span, 14.1 m long; delta and canards
  gripen: {
    span: 8.4,
    wing: [[0, 7.0], [0.45, 5.0], [0.75, 2.8], [0.9, 2.2], [2.2, 0.9], [2.2, 0.4], [0.9, 0.6], [1.0, 0.0], [4.2, -4.6], [4.2, -5.2], [1.0, -5.4], [0.5, -7.1], [0, -7.1]],
    fins: [{ x: 0, pts: [[0, -2.2], [2.8, -5.8], [2.8, -6.6], [0, -6.8]] }],
    side: [[0, 7.0], [0.35, 5.2], [0.85, 3.8], [1.1, 2.7], [0.75, 0.8], [0.5, -6.9], [-0.3, -7.1], [-0.7, -3], [-0.7, 2], [-0.4, 5]],
    section: [0.95, 0.8, 0],
  },
  // Eurofighter Typhoon (also drawn for the J-10): 10.95 m span, 16 m long; canards by the cockpit
  typhoon: {
    span: 10.95,
    wing: [[0, 8.0], [0.45, 6.2], [0.75, 4.4], [0.8, 4.0], [2.4, 3.0], [2.4, 2.6], [0.85, 2.7], [1.2, 0.8], [5.47, -5.0], [5.47, -5.7], [1.2, -6.0], [0.8, -8.0], [0, -8.0]],
    fins: [{ x: 0, pts: [[0, -3.2], [3.3, -6.6], [3.3, -7.5], [0, -7.7]] }],
    side: [[0, 8.0], [0.35, 6.4], [0.9, 5.2], [1.2, 4.0], [0.8, 2.0], [0.5, -7.8], [-0.3, -8.0], [-1.0, -3], [-1.0, 3], [-0.5, 5.5]],
    section: [1.3, 0.8, 0],
  },
  // F/A-18: 12.3 m span, 17.1 m long; straight tapered wing, long thin LEX, twin fins ahead of the tailplanes
  f18: {
    span: 12.3,
    wing: [[0, 8.5], [0.45, 6.6], [0.75, 4.6], [1.15, 2.2], [1.6, 0.4], [1.8, -0.4], [6.15, -2.0], [6.15, -3.4], [1.9, -4.6], [1.6, -5.4], [3.3, -7.2], [3.3, -8.1], [1.2, -8.2], [0.8, -8.6], [0, -8.6]],
    fins: [-1.3, 1.3].map((x) => ({ x, pts: [[0, -3.6], [3.0, -5.8], [3.0, -6.8], [0, -6.6]] })),
    side: [[0, 8.5], [0.4, 6.4], [1.0, 5.0], [1.3, 3.8], [0.9, 1.6], [0.6, -8.4], [-0.3, -8.6], [-0.9, -4], [-1.0, 2], [-0.5, 5.5]],
    section: [1.7, 0.75, 0],
  },
  // MiG-21: 7.15 m span, 14 m long; a slim delta with a tailplane
  mig21: {
    span: 7.15,
    wing: [[0, 7.0], [0.5, 6.4], [0.65, 1.4], [3.57, -3.0], [3.57, -3.5], [0.7, -3.6], [0.6, -4.6], [1.9, -6.2], [1.9, -6.7], [0.5, -6.5], [0.45, -7.0], [0, -7.0]],
    fins: [{ x: 0, pts: [[0, -2.4], [2.6, -5.4], [2.6, -6.3], [0, -6.6]] }],
    side: [[0, 7.0], [0.55, 6.6], [0.75, 4.0], [1.05, 3.0], [0.75, 0.0], [0.5, -6.9], [-0.4, -7.0], [-0.7, -2], [-0.65, 5]],
    section: [0.65, 0.7, 0.05],
  },
  // F-86 Sabre: 11.3 m span, 11.4 m long; 35° swept wing, low tailplane
  f86: {
    span: 11.3,
    wing: [[0, 5.2], [0.6, 4.6], [0.7, 1.4], [5.65, -2.0], [5.65, -3.0], [0.75, -1.4], [0.5, -4.4], [2.0, -5.9], [2.0, -6.5], [0.4, -6.2], [0, -6.2]],
    fins: [{ x: 0, pts: [[0, -3.0], [2.7, -5.8], [2.7, -6.6], [0, -6.2]] }],
    side: [[0, 5.2], [0.65, 5.0], [0.75, 2.5], [1.15, 1.6], [0.8, -0.5], [0.4, -6.1], [-0.3, -6.2], [-0.75, -1], [-0.65, 4], [-0.5, 5]],
    section: [0.75, 0.8, 0],
  },
});

/**
 * A propeller fighter's outline from a few numbers (metres): span, length,
 * root and tip chord, how far back the tip's leading edge sits (`sweep`),
 * the tips' shape ("ellipse": an elliptical wing, "round" or "square"),
 * the fuselage's half width, the tailplane's half span, the fin's height.
 */
function prop({ span, len, root, tip = root / 2, sweep = 0.4, shape = "round", body = 0.6, tail = 1.7, fin = 1.6 }) {
  const n = 0.38 * len;
  const t = -0.62 * len;
  const le = n - 0.22 * len;
  const s = span / 2;
  const wing = [[0, n], [body * 0.75, n - 0.35], [body, n - 1.0], [body, le]];
  if (shape === "ellipse") {
    const k = 8;
    for (let i = 1; i <= k; i++) {
      const a = (i / k) * (Math.PI / 2);
      wing.push([body + (s - body) * Math.sin(a), le - 0.25 * root + 0.25 * root * Math.cos(a)]);
    }
    for (let i = k - 1; i >= 0; i--) {
      const a = (i / k) * (Math.PI / 2);
      wing.push([body + (s - body) * Math.sin(a), le - 0.25 * root - 0.75 * root * Math.cos(a)]);
    }
  } else {
    const [lx, lf] = [s, le - sweep];
    if (shape === "round") wing.push([lx - 0.35, lf + 0.02], [lx, lf - 0.3 * tip], [lx, lf - 0.7 * tip], [lx - 0.35, lf - tip]);
    else wing.push([lx, lf], [lx, lf - tip]);
    wing.push([body, le - root]);
  }
  wing.push([body * 0.7, t + 1.5], [tail, t + 0.8], [tail, t + 0.2], [0.25, t + 0.05], [0, t]);
  const r = (x) => Math.round(x * 100) / 100;
  return {
    span,
    wing: wing.map(([x, y]) => [r(x), r(y)]),
    fins: [{ x: 0, pts: [[0, r(t + 1.7)], [fin, r(t + 0.7)], [fin, r(t + 0.15)], [0, r(t)]] }],
    side: [[0, n], [body * 0.8, n - 0.3], [body, r(le - root * 0.3)], [body + 0.4, r(le - root * 0.6)], [body + 0.1, r(le - root * 1.3)], [0.3, r(t + 0.1)], [-0.2, r(t)], [-(body + 0.1), r(le - root * 0.7)], [-body, r(n - 0.6)]].map(([u, y]) => [r(u), y]),
    section: [body, body + 0.05, 0.1],
  };
}

// Propeller fighters, from their spans, lengths and wing shapes.
Object.assign(PLANE_MODELS, {
  spitfire: prop({ span: 11.23, len: 9.12, root: 2.5, shape: "ellipse", body: 0.55 }),
  p51: prop({ span: 11.28, len: 9.83, root: 2.6, tip: 1.2, sweep: 0.2, shape: "square", body: 0.6 }),
  fw190: prop({ span: 10.5, len: 9.0, root: 2.4, tip: 1.2, sweep: 0.4, body: 0.68 }),
  a6m: prop({ span: 12.0, len: 9.06, root: 2.5, tip: 1.2, sweep: 0.5, body: 0.62 }),
  la: prop({ span: 9.8, len: 8.6, root: 2.4, tip: 1.1, sweep: 0.5, body: 0.66 }),
  ki84: prop({ span: 11.24, len: 9.92, root: 2.4, tip: 1.2, sweep: 0.4, body: 0.62 }),
  j2m: prop({ span: 10.8, len: 9.7, root: 2.5, tip: 1.1, sweep: 0.5, body: 0.72 }),
  p47: prop({ span: 12.42, len: 11.0, root: 2.8, shape: "ellipse", body: 0.78, tail: 2.2, fin: 1.9 }),
  tempest: prop({ span: 12.5, len: 10.26, root: 2.7, shape: "ellipse", body: 0.65, tail: 2.1 }),
  f8f: prop({ span: 10.92, len: 8.61, root: 2.4, tip: 1.3, sweep: 0.3, body: 0.7 }),
});

/** @type {[RegExp, string][]} unit id (lower case, "-" as "_") → model */
const MODEL_RULES = [
  [/^f_15/, "f15"],
  [/rafale/, "rafale"],
  [/^mig_15/, "mig15"],
  [/^mig_17/, "mig17"],
  [/^yak_(3|9)(?!\d)/, "yak3"],
  [/^bf_109/, "bf109"],
  [/^f_16/, "f16"],
  [/^mig_29/, "mig29"],
  [/^(su_27|su_30|su_33|su_35|su_37|j_11|j_16)/, "su27"],
  [/^f_14/, "f14"],
  [/^f_4(?!\d)/, "f4"],
  [/^mirage_2000/, "mirage2000"],
  [/jas_?39|gripen/, "gripen"],
  [/^(ef_2000|j_10)/, "typhoon"],
  [/^(fa_18|f_18)/, "f18"],
  [/^mig_21/, "mig21"],
  [/^f_86/, "f86"],
  [/^(spitfire|seafire)/, "spitfire"],
  [/^p_51/, "p51"],
  [/^fw_190/, "fw190"],
  [/^a6m/, "a6m"],
  [/^la_(5|7)/, "la"],
  [/^ki_84/, "ki84"],
  [/^j2m/, "j2m"],
  [/^p_47/, "p47"],
  [/^tempest/, "tempest"],
  [/^f8f/, "f8f"],
];

/** Which model an aircraft (a unit id such as "f_15j_kai", "bf-109f-4") is drawn as. */
export function modelFor(unit) {
  const u = String(unit || "").toLowerCase().replace(/-/g, "_");
  const hit = MODEL_RULES.find(([re]) => re.test(u));
  return hit ? PLANE_MODELS[hit[1]] : GENERIC;
}

/**
 * An aircraft's outline as offsets [x, altitude, z] in metres from where it
 * is: { body (wings and tailplane), fins: [polygon], side (the fuselage
 * from the side), section (its cross-section) }, from `attitude`, `size`
 * times the real size, as `model` (see PLANE_MODELS) or a generic fighter.
 */
export function planeModel(att, size = 1, model = GENERIC) {
  const at = (right, up, fwd) => [0, 1, 2].map((i) => (att.r[i] * right + att.u[i] * up + att.f[i] * fwd) * size);
  const half = model.wing.map(([x, y]) => at(x, 0, y));
  const mirror = model.wing.slice(1, -1).reverse().map(([x, y]) => at(-x, 0, y));
  const [w, h, dy] = model.section;
  const mid = model.side.reduce((a, p) => Math.max(a, p[1]), -Infinity) * 0.12;
  const fins = model.fins.map(({ x, pts }) => pts.map(([up, y]) => at(x, up, y)));
  if (model.tail) {
    const { up, pts } = model.tail;
    fins.push([...pts.map(([x, y]) => at(x, up, y)), ...pts.slice(1, -1).reverse().map(([x, y]) => at(-x, up, y))]);
  }
  return {
    body: [...half, ...mirror],
    fins,
    fin: fins[0],
    side: model.side.map(([up, y]) => at(0, up, y)),
    section: Array.from({ length: 10 }, (_, i) => at(w * Math.cos((i * Math.PI) / 5), dy + h * Math.sin((i * Math.PI) / 5), mid)),
  };
}
