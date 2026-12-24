// Time voting. Slots are Beijing wall-clock strings ("2026-12-26T20:30"), the shape the
// API stores, so everything here works on those strings and never goes through the
// viewer's own time zone.
import { isRestDay } from "./cn-holidays.js";

const DAY_MS = 86400000;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** A day off gets an afternoon and two evening slots; a working day keeps 20:30. */
const REST_TIMES = ["15:00", "20:00", "20:30"];
const WORK_TIMES = ["20:30"];

export const SUGGESTED_DAYS = 28;
export const WEEKS_PER_PAGE = 5;

const pad = (n) => String(n).padStart(2, "0");
const utcOf = (iso) => Date.parse(`${iso}T00:00:00Z`);

/** The current Beijing time as a slot string. */
export function beijingNow(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 16);
}

export function addDays(iso, days) {
  return new Date(utcOf(iso) + days * DAY_MS).toISOString().slice(0, 10);
}

export function weekdayLabel(iso) {
  return WEEKDAYS[new Date(utcOf(iso)).getUTCDay()];
}

/** "2026-12-26T20:30" → "12/26 周六 20:30" */
export function slotLabel(slot) {
  const [iso, time] = slot.split("T");
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))} ${weekdayLabel(iso)} ${time}`;
}

/** Recommended slots still ahead, four weeks out. Computed, never stored. */
export function suggestedSlots(now) {
  const today = now.slice(0, 10);
  const out = [];
  for (let offset = 0; offset < SUGGESTED_DAYS; offset += 1) {
    const iso = addDays(today, offset);
    for (const time of isRestDay(iso) ? REST_TIMES : WORK_TIMES) {
      const slot = `${iso}T${time}`;
      if (slot > now) out.push(slot);
    }
  }
  return out;
}

/** Every slot with its voters: the recommended ones plus whatever has been voted for. */
export function buildVoteOptions(votes, now) {
  const map = new Map();
  const at = (slot) => {
    if (!map.has(slot)) {
      map.set(slot, { proposed_time: slot, count: 0, voters: [], past: slot <= now });
    }
    return map.get(slot);
  };
  for (const vote of votes || []) {
    const option = at(String(vote.proposed_time).replace(" ", "T").slice(0, 16));
    option.count += 1;
    option.voters.push(vote);
  }
  for (const slot of suggestedSlots(now)) at(slot);
  return [...map.values()].sort((a, b) => a.proposed_time.localeCompare(b.proposed_time));
}

/** Upcoming slots with votes, most votes first; the earlier slot wins a tie. */
export function rankedOptions(options) {
  return options
    .filter((option) => !option.past && option.count > 0)
    .sort((a, b) => b.count - a.count || a.proposed_time.localeCompare(b.proposed_time));
}

/** Weeks (Monday first) from the current one on; `page` moves by WEEKS_PER_PAGE. */
export function voteWeeks(options, now, page = 0) {
  const today = now.slice(0, 10);
  const byDate = new Map();
  for (const option of options) {
    const iso = option.proposed_time.slice(0, 10);
    if (!byDate.has(iso)) byDate.set(iso, []);
    byDate.get(iso).push(option);
  }
  const mondayOffset = (new Date(utcOf(today)).getUTCDay() + 6) % 7;
  const start = addDays(today, page * WEEKS_PER_PAGE * 7 - mondayOffset);
  return Array.from({ length: WEEKS_PER_PAGE }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const iso = addDays(start, week * 7 + weekday);
      return {
        iso,
        month: Number(iso.slice(5, 7)),
        day: Number(iso.slice(8, 10)),
        today: iso === today,
        past: iso < today,
        rest: isRestDay(iso),
        options: byDate.get(iso) || [],
      };
    }),
  );
}
