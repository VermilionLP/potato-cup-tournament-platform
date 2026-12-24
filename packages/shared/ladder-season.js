// The Discord ranked ladder (天梯赛): periods set by the admins, each with
// its game mode, event type (the MMR division it shares with tournaments)
// and an exact vehicle cycle (载具循环, not a pool, no Ban / Pick). Every
// ladder match of a day uses the same vehicle; at Beijing midnight the next
// one in the list takes over, looping until the period ends. Used by the
// server (apps/api/lib/ladder-queue.js, routes/ladder-season.js) and the
// site's ladder page, so both show the same vehicle for a day.

/** Games per ladder match. */
export const LADDER_BEST_OF = 5;
/** How long an open /queue or /practice challenge waits for someone to accept it. */
export const CHALLENGE_TTL_MINUTES = 15;
/** Vehicles one period's cycle can hold. */
export const MAX_CYCLE = 60;
export const NAME_MAX = 60;
export const REWARDS_MAX = 2000;
export const GAME_MODES = ['ab', 'rb', 'sb'];
export const EVENT_TYPES = ['prop', 'legacy-jet', 'top-jet', 'proleague'];
/** The ladder matches' bracket (matches.bracket) inside a period's event. */
export const LADDER_BRACKET = 'ld';
/** tournaments.event_kind of the event that holds a period's matches. */
export const LADDER_KIND = 'ladder';

const DAY_MS = 24 * 60 * 60 * 1000;
const BEIJING_MS = 8 * 60 * 60 * 1000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" in Beijing time. */
export function beijingDate(now = new Date()) {
  return new Date(new Date(now).getTime() + BEIJING_MS).toISOString().slice(0, 10);
}

/** A "YYYY-MM-DD" as a day number (days since 1970-01-01), or null. */
export function dayNumber(date) {
  const m = DATE.exec(String(date ?? '').slice(0, 10));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const back = new Date(t).toISOString().slice(0, 10);
  return back === m[0] ? Math.round(t / DAY_MS) : null;
}

/** The day number back as "YYYY-MM-DD". */
export const dateOfDay = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** The next Beijing midnight after `now`, as a Date (when the vehicle changes). */
export function nextRotation(now = new Date()) {
  const day = dayNumber(beijingDate(now));
  return new Date((day + 1) * DAY_MS - BEIJING_MS);
}

/** Whether `date` ("YYYY-MM-DD", Beijing) is inside the period (both ends included). */
export function isActiveOn(period, date) {
  const d = dayNumber(date);
  const from = dayNumber(period?.starts_on);
  const to = dayNumber(period?.ends_on);
  return d != null && from != null && to != null && d >= from && d <= to;
}

/** The vehicle of a day: the cycle from the period's first day, looping; null outside the period or without vehicles. */
export function vehicleOfDay(period, date) {
  const list = Array.isArray(period?.vehicles) ? period.vehicles : [];
  if (!list.length || !isActiveOn(period, date)) return null;
  const i = dayNumber(date) - dayNumber(period.starts_on);
  return list[i % list.length];
}

/** The days left in the period from `date` on, with their vehicles: [{ date, vehicle }] (at most `days`). */
export function rotationFrom(period, date, days = 7) {
  const out = [];
  const start = dayNumber(date);
  const end = dayNumber(period?.ends_on);
  if (start == null || end == null) return out;
  for (let d = start; d <= end && out.length < days; d += 1) {
    const vehicle = vehicleOfDay(period, dateOfDay(d));
    if (vehicle) out.push({ date: dateOfDay(d), vehicle });
  }
  return out;
}

/** The period running on `date` (the one that started last when they overlap), or null. */
export function currentPeriod(periods, date) {
  return (periods || [])
    .filter((p) => isActiveOn(p, date))
    .sort((a, b) => dayNumber(b.starts_on) - dayNumber(a.starts_on) || Number(b.id) - Number(a.id))[0] || null;
}

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** One cycle entry as kept: { name, nation, br, unit, premium }. */
export function cleanVehicle(v) {
  const name = clean(v?.name, 80);
  if (!name) return null;
  const br = v?.br === null || v?.br === undefined || v?.br === '' ? null : Number(v.br);
  return {
    name,
    nation: clean(v?.nation, 32) || null,
    br: Number.isFinite(br) ? br : null,
    unit: v?.unit ? clean(v.unit, 80) : null,
    premium: Boolean(v?.premium),
  };
}

/**
 * A period from an admin's form, cleaned: { name, game_mode, vehicle_pool,
 * starts_on, ends_on, vehicles, mission_id, practice_mission_id, jet_mission_id,
 * practice_jet_mission_id, rewards } (the mission ids: prop maps, then jet maps).
 */
export function cleanPeriod(raw = {}) {
  return {
    name: clean(raw.name, NAME_MAX),
    game_mode: String(raw.game_mode || '').trim(),
    vehicle_pool: String(raw.vehicle_pool || '').trim(),
    starts_on: String(raw.starts_on || '').slice(0, 10),
    ends_on: String(raw.ends_on || '').slice(0, 10),
    vehicles: (Array.isArray(raw.vehicles) ? raw.vehicles : []).map(cleanVehicle).filter(Boolean),
    mission_id: raw.mission_id ? String(raw.mission_id).trim() : null,
    practice_mission_id: raw.practice_mission_id ? String(raw.practice_mission_id).trim() : null,
    jet_mission_id: raw.jet_mission_id ? String(raw.jet_mission_id).trim() : null,
    practice_jet_mission_id: raw.practice_jet_mission_id ? String(raw.practice_jet_mission_id).trim() : null,
    rewards: String(raw.rewards ?? '').trim().slice(0, REWARDS_MAX),
  };
}

/** Why a cleaned period can't be saved (Chinese, for the admin), or null. */
export function periodProblem(p) {
  if (!p.name) return '请填写赛期名称';
  if (!GAME_MODES.includes(p.game_mode)) return '请选择游戏模式';
  if (!EVENT_TYPES.includes(p.vehicle_pool)) return '请选择比赛类型（和锦标赛共用这一类的天梯分）';
  const from = dayNumber(p.starts_on);
  const to = dayNumber(p.ends_on);
  if (from == null || to == null) return '请填写开始和结束日期';
  if (to < from) return '结束日期不能早于开始日期';
  if (to - from > 366) return '一个赛期最长一年';
  if (!p.vehicles.length) return '请至少选一辆载具';
  if (p.vehicles.length > MAX_CYCLE) return `载具循环最多 ${MAX_CYCLE} 辆`;
  return null;
}

/** Whether a challenge is still open at `now` (not taken, cancelled or past its time). */
export function challengeOpen(c, now = new Date()) {
  return c?.status === 'open' && new Date(c.expires_at).getTime() > new Date(now).getTime();
}

/**
 * The map of a ladder lobby: ranked or practice, for a jet or a prop. The
 * period's map of that kind first, then the nearest one it has (a jet
 * practice falls back to the jet ranked map, then to the prop maps); null
 * when it has none.
 */
export function ladderMission(period, kind, jet = false) {
  const p = period || {};
  const prop = kind === 'practice' ? [p.practice_mission_id, p.mission_id] : [p.mission_id];
  const jets = kind === 'practice' ? [p.practice_jet_mission_id, p.jet_mission_id] : [p.jet_mission_id];
  const order = jet ? [...jets, ...prop] : [...prop, ...jets];
  const rest = kind === 'practice' ? [] : jet ? [p.practice_jet_mission_id, p.practice_mission_id] : [p.practice_mission_id, p.practice_jet_mission_id];
  return [...order, ...rest].find(Boolean) || null;
}
