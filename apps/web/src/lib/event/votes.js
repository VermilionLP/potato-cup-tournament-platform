// Time votes of an event in the voting stage. Pure helpers (no
// Svelte, no DOM) so they can be tested with node --test. Vote times are
// Beijing wall-clock strings: compare them as strings, or against
// beijingClock(), never against the viewer's own clock.
import { WEEKDAYS } from "../datetime.js";

// Half-hour slots offered when proposing a new time.
export const VOTE_TIME_SLOTS = Array.from({ length: 22 }, (_, i) => {
  const minutes = 13 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${minutes % 60 ? "30" : "00"}`;
});

// Weeks shown at once, and how many of them get suggested times.
export const VOTE_WEEKS = 5;
const SUGGESTED_WEEKS = 4;

const pad = (n) => String(n).padStart(2, "0");

/** A Date whose local fields read the current Beijing time, whatever the viewer's zone. */
export function beijingClock(now = new Date()) {
  return new Date(new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19));
}

/** The next `weekday` (0 = Sunday) at hour:minute after `now`. */
export function nextVoteOccurrence(weekday, hour, minute, now = new Date()) {
  const d = new Date(now);
  d.setHours(hour, minute, 0, 0);
  let delta = (weekday - d.getDay() + 7) % 7;
  if (delta === 0 && d.getTime() <= now.getTime()) delta = 7;
  d.setDate(d.getDate() + delta);
  return d;
}

/** Local "YYYY-MM-DDTHH:mm:00", the format votes are stored in. */
export function voteIso(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

/**
 * Up to six suggested times: the most played slots in past events, the
 * usual Thursday 20:30 and weekend afternoons, `weekOffset` weeks ahead.
 */
export function suggestedVoteTimes(playTimes, weekOffset = 0, now = new Date()) {
  const fallback = [
    { weekday: 4, hour: 20, minute: 30 },
    { weekday: 6, hour: 20, minute: 30 },
    { weekday: 0, hour: 20, minute: 30 },
    { weekday: 6, hour: 15, minute: 0 },
    { weekday: 0, hour: 15, minute: 0 },
  ];
  const historical = (playTimes?.top_slots || []).slice(0, 3).map((slot) => {
    const [hour, minute] = String(slot.time).split(":").map(Number);
    return { weekday: slot.weekday, hour, minute };
  });
  const extra = [
    { weekday: 4, hour: 20, minute: 30 },
    { weekday: 6, hour: 15, minute: 0 },
    { weekday: 0, hour: 15, minute: 0 },
  ];
  const anchor = new Date(now.getTime() + weekOffset * 7 * 24 * 3600 * 1000);
  const seen = new Set();
  const out = [];
  for (const spec of [...historical, ...extra, ...fallback]) {
    const iso = voteIso(nextVoteOccurrence(spec.weekday, spec.hour, spec.minute, anchor));
    if (seen.has(iso)) continue;
    seen.add(iso);
    out.push({ proposed_time: iso });
    if (out.length >= 6) break;
  }
  return out;
}

/** The suggestions of the next four weeks. */
export function upcomingSuggestions(playTimes, now = beijingClock()) {
  return Array.from({ length: SUGGESTED_WEEKS }, (_, week) => suggestedVoteTimes(playTimes, week, now)).flat();
}

/** Voted times plus suggested ones without votes, in time order; `past` ones can't be voted for. */
export function voteOptionsFrom(votes = [], suggested = [], now = beijingClock()) {
  const nowIso = voteIso(now);
  const map = {};
  const at = (time) => (map[time] ??= { proposed_time: time, count: 0, voters: [], past: time <= nowIso });
  for (const v of votes) {
    const opt = at(v.proposed_time);
    opt.count++;
    opt.voters.push(v);
  }
  for (const q of suggested) at(q.proposed_time);
  return Object.values(map).sort((a, b) => a.proposed_time.localeCompare(b.proposed_time));
}

/** Times still ahead that have votes: most votes first, the earlier time on a tie. */
export function rankedOptions(options = []) {
  return options
    .filter((opt) => !opt.past && opt.count > 0)
    .sort((a, b) => b.count - a.count || a.proposed_time.localeCompare(b.proposed_time));
}

/** Weeks (Monday first) of days with their options, from this week on; `page` moves by VOTE_WEEKS. */
export function voteWeeks(options = [], now = beijingClock(), page = 0) {
  const byDate = {};
  for (const opt of options) (byDate[opt.proposed_time.slice(0, 10)] ??= []).push(opt);
  const today = voteIso(now).slice(0, 10);
  const monday = now.getDate() - ((now.getDay() + 6) % 7) + page * VOTE_WEEKS * 7;
  return Array.from({ length: VOTE_WEEKS }, (_, week) =>
    Array.from({ length: 7 }, (_, i) => {
      const day = new Date(now.getFullYear(), now.getMonth(), monday + week * 7 + i);
      const date = voteIso(day).slice(0, 10);
      return {
        date,
        label: `${day.getMonth() + 1}/${day.getDate()}`,
        dayOfMonth: day.getDate(),
        weekday: WEEKDAYS[day.getDay()],
        weekend: i >= 5,
        today: date === today,
        past: date < today,
        options: byDate[date] || [],
      };
    }),
  );
}

/** "10/31 周六 20:30" for a stored vote time. */
export function voteTimeLabel(time) {
  const date = new Date(time);
  return `${date.getMonth() + 1}/${date.getDate()} ${WEEKDAYS[date.getDay()]} ${time.slice(11, 16)}`;
}

/** "2026-10-31 (周六) 20:30"; the input unchanged when it is not a date. */
export function formatVoteTime(timeStr) {
  if (!timeStr) return "";
  const date = new Date(String(timeStr).replace(" ", "T"));
  if (isNaN(date.getTime())) return timeStr;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} (${WEEKDAYS[date.getDay()]}) ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
