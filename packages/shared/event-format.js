// Event format numbers both apps need: the fewest players a format can
// start with, Swiss and round-robin round counts, and group count / labels
// of two-stage events. The server checks starts and settings with them; the
// site shows the same numbers in the create / settings forms.

export const MIN_PLAYERS_BY_FORMAT = Object.freeze({ single_elim: 2, double_elim: 4, swiss: 2 });

export function minPlayersForFormat(format) {
  return MIN_PLAYERS_BY_FORMAT[format] ?? MIN_PLAYERS_BY_FORMAT.single_elim;
}

export const MIN_SWISS_ROUNDS = 1;

/** Swiss rounds that usually leave one unbeaten player: ceil(log2 n). */
export function suggestedSwissRounds(playerCount) {
  const n = Number(playerCount) || 0;
  if (n < 2) return MIN_SWISS_ROUNDS;
  return Math.max(MIN_SWISS_ROUNDS, Math.ceil(Math.log2(n)));
}

/** Rounds for everyone to meet everyone once (one bye a round when odd). */
export function roundRobinRounds(playerCount) {
  const n = Number(playerCount) || 0;
  if (n < 2) return 1;
  return n % 2 === 0 ? n - 1 : n;
}

/** A stored round count that means "pick it from the player count". */
export function isAutoRounds(value) {
  return value === null || value === undefined || value === '' || value === 'auto';
}

/** Groups needed for `playerCount` players at `groupSize` each (old events' 每组人数). */
export function groupCountFor(playerCount, groupSize) {
  const n = Number(playerCount) || 0;
  const size = Number(groupSize) || 0;
  if (!size || n <= 0) return 1;
  return Math.max(1, Math.ceil(n / size));
}

/** Group 1 → "A", 2 → "B", ... */
export function groupLabel(group) {
  return String.fromCharCode(64 + Number(group || 1));
}
