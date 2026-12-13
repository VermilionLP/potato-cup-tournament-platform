/**
 * Race colours. Light: pale tint with dark ink. Dark: a saturated, deep fill with
 * white text - the two look nothing alike on purpose, because a pale wash disappears
 * on a dark page and a saturated fill shouts on a white one.
 */
export const RACE_PALETTE = {
  P: {
    row: "bg-[#d7f7cf] text-[#14532d] dark:bg-[#0b5f0b] dark:text-white",
    accent: "border-green-600/50",
    label: "Protoss",
  },
  T: {
    row: "bg-[#cfe4ff] text-[#1e3a8a] dark:bg-[#0d3f7f] dark:text-white",
    accent: "border-blue-600/50",
    label: "Terran",
  },
  Z: {
    row: "bg-[#ffd8d8] text-[#7f1d1d] dark:bg-[#6d0b0b] dark:text-white",
    accent: "border-red-600/50",
    label: "Zerg",
  },
  R: {
    row: "bg-[#fdf6c9] text-[#5c4405] dark:bg-[#6e5a05] dark:text-white",
    accent: "border-amber-600/50",
    label: "Random",
  },
};

/** No race on record: a neutral row with the same faded accent stripe. */
export const UNKNOWN_RACE_ROW = {
  row: "bg-[#f4f4f5] text-[#3f3f46] dark:bg-[#1c1c1c] dark:text-neutral-200",
  accent: "border-[#ffd4d4] dark:border-[#4a0a0a]",
};

/** Row classes for a race letter; `accent` adds the left divider the live bracket uses. */
export function raceRowClass(race, { accent = false, hover = false } = {}) {
  const key = String(race || "").toUpperCase();
  const palette = RACE_PALETTE[key] || UNKNOWN_RACE_ROW;
  const parts = [palette.row];
  if (accent) parts.push("border-l", palette.accent);
  if (hover) parts.push("hover:brightness-95 dark:hover:brightness-110");
  return parts.join(" ");
}
