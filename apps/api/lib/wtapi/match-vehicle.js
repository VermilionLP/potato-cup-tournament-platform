// The vehicle a match's Ban / Pick drew, given to both players in the
// in-game lobby (WTApi session_settings.slotbar): the same aircraft with all
// modifications and weapons and an ace crew at 100 %, so nobody needs to own
// or have spaded it. Not a premium (pack, gift, event) vehicle: the game only
// lets players use those when they own them, so then the lobby opens with the
// players' own lineups.

import { resolveTemplate } from '@potato-cup/shared/vehicle-pools.js';
import { unitIdOf } from '../../../web/src/lib/vehicles/wt-units.js';
import { isPremiumUnit, unitIndex } from '../wt-unit-index.js';

const COUNTRIES = {
  usa: 'usa', 'united states': 'usa', us: 'usa',
  germany: 'germany', ussr: 'ussr', russia: 'ussr',
  britain: 'britain', 'great britain': 'britain', uk: 'britain',
  japan: 'japan', china: 'china', italy: 'italy', france: 'france', sweden: 'sweden', israel: 'israel',
};

/** The slotbar key of a pool vehicle's nation ("Germany" → country_germany), or null. */
export function countryOf(nation) {
  const key = COUNTRIES[String(nation || '').trim().toLowerCase()];
  return key ? `country_${key}` : null;
}

// Copies of the vehicle in the lineup: one. Eight copies (to get round a
// slot greying out) made the vehicle "not available" after the first death
// and ended the battle; the WTApi author's advice (2026-12-20): one slot,
// and don't limit its use (spawn_limit -2 in lobby-rules.js RESPAWN).
export const SLOT_COPIES = 1;

/** session_settings.slotbar for one vehicle ({ unit, nation, premium }), or null (premium: players use their own). */
export function slotbarFor(vehicle) {
  const country = countryOf(vehicle?.nation);
  if (!vehicle?.unit || !country || vehicle.premium) return null;
  const slot = { unit: vehicle.unit, crew: 100, qualification: 2, all_mods: true, all_weapons: true };
  return { [country]: Array.from({ length: SLOT_COPIES }, () => ({ ...slot })) };
}

/**
 * The drawn vehicle of a confirmed Ban / Pick (or the match's fixed
 * vehicle, matches.vehicle): { name, unit, nation }, or null (no Ban / Pick, not confirmed yet, or the vehicle isn't in the pool).
 * `templates` and `event` as MatchRepo.banpickSetup gives them.
 */
export function drawnVehicle(match, { event, templates } = {}, index = unitIndex()) {
  // A vehicle fixed for the match (the Discord ladder's vehicle of the day, migration 071).
  const fixed = match?.vehicle;
  if (fixed?.name) {
    const unit = fixed.unit || unitIdOf({ name: fixed.name, nation: fixed.nation }, index) || null;
    return unit ? { name: fixed.name, unit, nation: fixed.nation || null, br: fixed.br ?? null, premium: isPremiumUnit(unit, index) } : null;
  }
  const state = match?.banpick?.state;
  if (!state || state.phase !== 'done' || !state.vehicle) return null;
  const pool = resolveTemplate(templates || [], event || {});
  const vehicles = pool?.vehicles || [];
  const found = vehicles.find((v) => v.name === state.vehicle && (!state.group || v.group === state.group))
    || vehicles.find((v) => v.name === state.vehicle);
  if (!found) return null;
  const unit = unitIdOf(found, index);
  return unit ? { name: found.name, unit, nation: found.nation || null, br: found.br ?? null, premium: isPremiumUnit(unit, index) } : null;
}
