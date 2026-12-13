/** The races the app tracks; anything else (unknown) is not a main race. */
export const MAIN_RACES = Object.freeze(['T', 'P', 'Z']);

/** What a badge may show: the three real races plus Random, which has its own icon. */
export const DISPLAY_RACES = Object.freeze(['T', 'P', 'Z', 'R']);

/** Self-reported main race as it may arrive from the client. */
export function normalizeMainRace(value) {
  if (value == null) return null;
  const race = String(value).trim().toUpperCase();
  return MAIN_RACES.includes(race) ? race : null;
}

/**
 * Races a player can actually switch to, judged by rating rather than by how
 * many games they happen to have: an off-race counts when it has a real sample
 * and sits within `gap` of the player's main-race rating. Two players who share
 * a main race are only stuck in a mirror when neither of them has one of these.
 *
 * `ratings` is [{ race, rating, rd, games }] for one player. `maxRd` is the
 * uncertainty gate: a race rating from a handful of games is a guess, so it
 * does not count as something the player can switch to (Buqun's Z sits at
 * 3080 but with rd 165 against a Terran at rd 127).
 */
/** Off-race ratings above this rd are too uncertain to call a usable race. */
export const OFF_RACE_MAX_RD = 160;

export function alternateRaces(
  mainRace,
  ratings = [],
  { minGames = 5, gap = 150, maxRd = 160 } = {}
) {
  if (!mainRace) return [];
  const byRace = new Map(ratings.map((row) => [row.race, row]));
  const main = byRace.get(mainRace);
  if (!main) return [];
  return [...byRace.values()]
    .filter((row) => row.race !== mainRace)
    .filter((row) => row.games >= minGames)
    .filter((row) => row.rating >= main.rating - gap)
    .filter((row) => Number.isFinite(Number(row.rd)) ? Number(row.rd) <= maxRd : true)
    .map((row) => row.race)
    .sort();
}
