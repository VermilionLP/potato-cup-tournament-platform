#!/usr/bin/env node
// Builds apps/web/static/wt-flight.json: a few numbers per aircraft from its
// flight model, for the replay's labels (stall margin, lift coefficient,
// overspeed, energy). Source: the War Thunder datamine
// (github.com/gszabi99/War-Thunder-Datamine), aces.vromfs.bin_u/gamedata/
// flightmodels: <unit id>.blkx names its flight model (`fmFile`, fm/*.blk),
// whose .blkx holds the numbers. Run after big game updates:
//   node tools/wt-units/build-flight.mjs path/to/gamedata/flightmodels
//
// Per unit id: { m: empty mass kg, f: full internal fuel kg, s: wing area m²
// (both wings, ailerons in them), a: [critical angle of attack of the
// aircraft, degrees, flaps up / flaps down] (the wing's alphaCritHigh less
// its incidence), c: [maximum lift coefficient, flaps up / down], v: wing
// destruction speed (IAS km/h), mn: limit Mach, fl: [[flaps 0–1, IAS km/h
// at which they break], ...], g: the wing's destruction load (N), cm:
// [rounds in each built-in countermeasure launcher] }.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node tools/wt-units/build-flight.mjs path/to/gamedata/flightmodels');
  process.exit(1);
}

const round = (x, k = 10) => Math.round(x * k) / k;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
// flight models by lower-case name (units spell them in either case)
const fmFiles = new Map(readdirSync(join(dir, 'fm')).map((f) => [f.toLowerCase(), join(dir, 'fm', f)]));
const out = {};
let skipped = 0;
for (const file of readdirSync(dir).sort()) {
  if (!file.endsWith('.blkx')) continue;
  const id = file.slice(0, -5);
  let unit;
  try {
    unit = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch {
    skipped++;
    continue;
  }
  const fmName = (typeof unit.fmFile === 'string' ? unit.fmFile.replace(/^.*\//, '').replace(/\.blk$/i, '') : id).toLowerCase() + '.blkx';
  const fmPath = fmFiles.get(fmName);
  if (!fmPath) {
    skipped++;
    continue;
  }
  let fm;
  try {
    fm = JSON.parse(readFileSync(fmPath, 'utf8'));
  } catch {
    skipped++;
    continue;
  }
  const mass = fm.Mass || {};
  // two layouts: newer ones in Aerodynamics.WingPlane, older ones at the top
  const wing = fm.Aerodynamics?.WingPlane;
  const areas = wing?.Areas || fm.Areas;
  if (!num(mass.EmptyMass) || !areas) {
    skipped++;
    continue;
  }
  const area = Object.entries(areas)
    .filter(([k, v]) => /^(Wing)?(Left|Right)(In|Mid|Out)$/.test(k) && num(v))
    .reduce((s, [, v]) => s + v, 0);
  const incidence = num(wing ? wing.Angle : fm.WingAngle) || 0;
  const polars = (wing ? [wing.FlapsPolar0, wing.FlapsPolar1] : [fm.Aerodynamics?.NoFlaps, fm.Aerodynamics?.FullFlaps]).filter((p) => p && num(p.alphaCritHigh) != null);
  const fuel = Object.entries(mass)
    .filter(([k, v]) => /^MaxFuelMass\d+$/.test(k) && num(v))
    .reduce((s, [, v]) => s + v, 0);
  /** @type {Record<string, any>} */
  const row = { m: round(mass.EmptyMass, 1), f: round(fuel, 1), s: round(area, 100) };
  if (polars.length) {
    row.a = polars.map((p) => round(p.alphaCritHigh - incidence));
    row.c = polars.map((p) => round(p.ClCritHigh ?? 0, 100));
  }
  const strength = wing?.Strength || {};
  const vne = num(strength.VNE) ?? num(fm.Vne);
  const mne = num(strength.MNE) ?? num(fm.VneMach);
  if (vne) row.v = Math.round(vne);
  if (mne) row.mn = round(mne, 100);
  const flaps = [0, 1, 2, 3, 4, 5]
    .map((n) => mass[`FlapsDestructionIndSpeedP${n}`])
    .filter((p) => Array.isArray(p) && num(p[0]) != null && num(p[1]) > 0)
    .map(([f, v]) => [round(f, 100), Math.round(v)]);
  if (flaps.length) row.fl = flaps;
  const crit = strength.CritOverload || mass.WingCritOverload;
  if (Array.isArray(crit) && num(crit[1])) row.g = Math.round(crit[1]);
  // countermeasure launchers built in (weapon slot 0's first preset): their loads, in order
  const list = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const slot0 = list(unit.WeaponSlots?.WeaponSlot).find((w) => w?.index === 0);
  const cm = list(list(slot0?.WeaponPreset)[0]?.Weapon)
    .filter((w) => w?.trigger === 'countermeasures' && num(w.bullets))
    .map((w) => w.bullets);
  if (cm.length) row.cm = cm;
  out[id] = row;
}
const target = join(dirname(fileURLToPath(import.meta.url)), '../../apps/web/static/wt-flight.json');
writeFileSync(target, JSON.stringify({ source: 'War-Thunder-Datamine gamedata/flightmodels', units: out }));
console.log(`${Object.keys(out).length} aircraft (${skipped} skipped) -> ${target}`);
