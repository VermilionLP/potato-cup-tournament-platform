// War Thunder unit ids for pool vehicles, filled in on the server so event
// pages don't download the name index. The index is the web app's
// static/wt-units.json (tools/wt-units/build-index.mjs) and the lookup is
// the web app's own $lib/vehicles/wt-units.js (pure, no imports), so both sides pick
// the same unit. WT_UNITS_FILE overrides the index path.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unitIdOf } from '../../web/src/lib/vehicles/wt-units.js';

const DEFAULT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'static', 'wt-units.json');
let index = null;

/** The name index, read once ({ names: {} } when the file is missing). */
export function unitIndex(file = process.env.WT_UNITS_FILE || DEFAULT_FILE) {
  if (!index) {
    try {
      index = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      index = { names: {} };
    }
  }
  return index;
}

const premiumSets = new WeakMap();
/** Whether a unit id is a premium / pack / gift / event vehicle (the index's `premium`, tools/wt-units/premium.mjs). */
export function isPremiumUnit(unit, idx = unitIndex()) {
  if (!premiumSets.has(idx)) premiumSets.set(idx, new Set(idx.premium || []));
  return Boolean(unit) && premiumSets.get(idx).has(unit);
}

/**
 * The template with `unit` (wiki unit id or null) on every vehicle, and
 * `premium` (a lobby can't hand it out; the spaded filter only leaves these out).
 */
export function withUnits(template, idx = unitIndex()) {
  if (!template) return template;
  return {
    ...template,
    vehicles: (template.vehicles || []).map((v) => {
      const unit = unitIdOf(v, idx);
      return { ...v, unit, premium: isPremiumUnit(unit, idx) };
    }),
  };
}
