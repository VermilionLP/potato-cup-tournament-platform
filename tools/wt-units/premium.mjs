#!/usr/bin/env node
// Adds `premium` to apps/web/static/wt-units.json: the unit ids of the
// vehicles a lobby can't simply hand out (premium, pack, gift, event and
// marketplace vehicles; the rest are researchable and the WTApi bot gives
// them to players through the slotbar), and `aircraft`: each plane's and
// helicopter's nation (unit id -> "italy"), for the slotbar of a vehicle
// chosen by name (/practice <vehicle>, lib/wt-unit-index.js findAircraft). The Ban / Pick spaded filter only
// leaves out these (packages/shared/spaded.js). Source: wpcost.blkx of the
// War Thunder datamine (github.com/gszabi99/War-Thunder-Datamine,
// char.vromfs.bin_u/config/wpcost.blkx). Run after build-index.mjs:
//   node tools/wt-units/premium.mjs path/to/wpcost.blkx
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [costPath] = process.argv.slice(2);
if (!costPath) {
  console.error('usage: node tools/wt-units/premium.mjs path/to/wpcost.blkx');
  process.exit(1);
}

/** Bought with Golden Eagles, from a pack, a gift, an event or only shown once bought. */
export const isPremium = (u) => Boolean(u && (u.costGold || u.gift || u.event || u.showOnlyWhenBought));

const cost = JSON.parse(readFileSync(costPath, 'utf8'));
const premium = Object.entries(cost)
  .filter(([, u]) => u && typeof u === 'object' && u.country && isPremium(u))
  .map(([id]) => id)
  .sort();
// Planes and helicopters: their nation, as the slotbar's country_<nation> key.
const AIR = new Set(['exp_fighter', 'exp_assault', 'exp_bomber', 'exp_helicopter']);
const aircraft = Object.fromEntries(Object.entries(cost)
  .filter(([, u]) => u && typeof u === 'object' && AIR.has(u.unitClass) && /^country_/.test(u.country || ''))
  .map(([id, u]) => [id, u.country.replace(/^country_/, '')])
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const target = join(dirname(fileURLToPath(import.meta.url)), '../../apps/web/static/wt-units.json');
const index = JSON.parse(readFileSync(target, 'utf8'));
writeFileSync(target, JSON.stringify({ ...index, premium, aircraft }));
console.log(`${premium.length} premium units, ${Object.keys(aircraft).length} aircraft -> ${target}`);
