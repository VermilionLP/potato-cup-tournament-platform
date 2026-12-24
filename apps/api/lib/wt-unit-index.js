// War Thunder unit ids for pool vehicles, filled in on the server so event
// pages don't download the name index. The index is the web app's
// static/wt-units.json (tools/wt-units/build-index.mjs) and the lookup is
// the web app's own $lib/vehicles/wt-units.js (pure, no imports), so both sides pick
// the same unit. WT_UNITS_FILE overrides the index path.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { looseName, pickUnit, unitIdOf } from '../../web/src/lib/vehicles/wt-units.js';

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

const jetSets = new WeakMap();
/** Whether a unit id is a jet (or rocket) aircraft (the index's `jets`, tools/wt-units/jets.mjs). */
export function isJetUnit(unit, idx = unitIndex()) {
  if (!jetSets.has(idx)) jetSets.set(idx, new Set(idx.jets || []));
  return Boolean(unit) && jetSets.get(idx).has(unit);
}

/** A plane or helicopter by unit id, as a lobby hands it out: { name, unit, nation, premium }, or null. */
export function aircraftOf(unit, idx = unitIndex()) {
  const nation = idx.aircraft?.[unit];
  if (!nation) return null;
  return { name: idx.titles?.[unit] || unit, unit, nation, premium: isPremiumUnit(unit, idx) };
}

/**
 * A plane or helicopter by its name as players type it ("Re.2005 Serie 0",
 * "re2005", "零战", or its unit id): { vehicle, suggestions }. `vehicle`
 * (aircraftOf) when the name is known; otherwise up to `max` names that
 * contain what was typed, researchable ones first.
 */
export function findAircraft(query, idx = unitIndex(), max = 5) {
  const text = String(query ?? '').trim();
  const air = idx.aircraft || {};
  if (!text) return { vehicle: null, suggestions: [] };
  if (air[text]) return { vehicle: aircraftOf(text, idx), suggestions: [] };
  const key = looseName(text);
  const units = [].concat(idx.names?.[key] || []).filter((u) => air[u]);
  if (units.length) return { vehicle: aircraftOf(pickUnit(units), idx), suggestions: [] };
  if (key.length < 2) return { vehicle: null, suggestions: [] };
  const found = new Map(); // unit -> how close (the shorter the name, the closer)
  for (const [name, ids] of Object.entries(idx.names || {})) {
    if (!name.includes(key)) continue;
    for (const u of [].concat(ids)) {
      if (air[u] && (!found.has(u) || found.get(u) > name.length)) found.set(u, name.length);
    }
  }
  const suggestions = [...found.entries()]
    .sort(([a, x], [b, y]) => isPremiumUnit(a, idx) - isPremiumUnit(b, idx) || x - y || (a < b ? -1 : 1))
    .slice(0, max)
    .map(([u]) => idx.titles?.[u] || u);
  return { vehicle: null, suggestions: [...new Set(suggestions)] };
}
