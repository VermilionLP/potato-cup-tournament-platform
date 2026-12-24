#!/usr/bin/env node
// Adds `jets` to apps/web/static/wt-units.json: the unit ids of the jet (and
// rocket) aircraft, so a ladder lobby can pick the period's jet map for them
// and the prop map for the rest (lib/ladder-queue.js). Source: the flight
// models of the War Thunder datamine (github.com/gszabi99/War-Thunder-Datamine,
// aces.vromfs.bin_u/gamedata/flightmodels): <unit id>.blkx names its flight
// model (`fmFile`, fm/*.blk), whose engines have a Type (Inline, Radial, Jet,
// Rocket...). Run after build-index.mjs:
//   node tools/wt-units/jets.mjs path/to/gamedata/flightmodels
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node tools/wt-units/jets.mjs path/to/gamedata/flightmodels');
  process.exit(1);
}

const fmFiles = new Map(readdirSync(join(dir, 'fm')).map((f) => [f.toLowerCase(), join(dir, 'fm', f)]));
const JET = /"Type":\s*"(Jet|Rocket)"/;
const jets = [];
for (const file of readdirSync(dir)) {
  if (!file.endsWith('.blkx')) continue;
  const unit = file.slice(0, -5);
  let fm = null;
  try {
    const own = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const name = basename(String(own.fmFile || `${unit}.blk`)).replace(/\.blk$/i, '.blkx').toLowerCase();
    fm = fmFiles.get(name) || (existsSync(join(dir, 'fm', `${unit}.blkx`)) ? join(dir, 'fm', `${unit}.blkx`) : null);
  } catch {
    continue;
  }
  if (fm && JET.test(readFileSync(fm, 'utf8'))) jets.push(unit);
}
jets.sort();
const target = join(dirname(fileURLToPath(import.meta.url)), '../../apps/web/static/wt-units.json');
const index = JSON.parse(readFileSync(target, 'utf8'));
writeFileSync(target, JSON.stringify({ ...index, jets }));
console.log(`${jets.length} jet units -> ${target}`);
