// A replay's summary in words: map, mode, conditions, times, outcome,
// players, vehicle and weapon names, air data.

import { timeLabel, weatherLabel } from "#lib/vehicles/missions.js";

/** "avg_egypt_sinai" → "Egypt Sinai": the level's file name made readable. */
export function mapLabel(level) {
  const words = String(level || "")
    .replace(/^(avg|air|water|tank|ship|snow)_/i, "")
    .split(/[_-]+/)
    .filter(Boolean);
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** @type {[RegExp, string][]} */
const MODES = [
  [/conq/i, "占领"],
  [/dom/i, "争夺"],
  [/bttl|battle/i, "遭遇战"],
  [/bfd/i, "对战"],
];

/** The battle's mode, from the mission's name ("sinai_02_Conq1" → 占领), or "". */
export function modeLabel(summary) {
  const name = `${summary?.mission || ""} ${summary?.battleClass || ""}`;
  return MODES.find(([re]) => re.test(name))?.[1] || "";
}

/** "正午 · 薄云": the battle's time of day and weather. */
export function conditionsLabel(summary) {
  const env = String(summary?.environment || "");
  const time = env ? timeLabel(env.charAt(0).toUpperCase() + env.slice(1)) : "";
  return [time, summary?.weather ? weatherLabel(summary.weather) : ""].filter(Boolean).join(" · ");
}

/** "9:30" for 570 seconds. */
export function durationLabel(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return "";
  const s = Math.max(0, Math.round(Number(seconds)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * "开始 2026/12/05 周六 20:13 · 时长 12:34": a match's start and length
 * from its replays (matches.started_at / duration_seconds, set by the API
 * when replays are attached). `format` turns a Date into text (the site's
 * time zone: #lib/datetime.js formatInZone). '' when neither is known.
 */
export function matchTimingLabel(timing, format = (d) => d.toISOString()) {
  const at = timing?.started_at ? new Date(timing.started_at) : null;
  const start = at && !Number.isNaN(at.getTime()) ? `开始 ${format(at)}` : "";
  const length = timing?.duration_seconds != null ? `时长 ${durationLabel(timing.duration_seconds)}` : "";
  return [start, length].filter(Boolean).join(" · ");
}

/** "客户端录像" / "服务器录像" / "机器人录像" (the lobby bot's battles, from WTApi). */
export const kindLabel = (kind) => (kind === "server" ? "服务器录像" : kind === "wtapi" ? "机器人录像" : "客户端录像");

/**
 * The result line: who won, as far as the replay says.
 *   { text, tone: "win" | "loss" | "" }
 */
export function outcomeLabel(summary) {
  if (!summary?.hasResults) return { text: "没有结算数据", tone: "" };
  if (summary.winner) return { text: `队伍 ${summary.winner} 获胜`, tone: "win" };
  if (summary.outcome === "left") return { text: "录制者提前离开", tone: "" };
  if (summary.outcome === "draw") return { text: "平局", tone: "" };
  if (summary.kind === "server") return { text: "服务器录像不记录胜负", tone: "" };
  return { text: "胜负未知", tone: "" };
}

/** Kills of a player or a team's totals: air + ground + naval. */
export const killsOf = (p) => (Number(p?.airKills) || 0) + (Number(p?.groundKills) || 0) + (Number(p?.navalKills) || 0);

/**
 * Player names in the replay matched to the match's two players (names
 * compared without case and squadron tags), for "this is 选手 A" marks:
 * { [replayPlayerId]: siteId }.
 */
export function matchPlayers(summary, ids = []) {
  const loose = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9一-鿿]/g, "");
  const out = {};
  for (const team of summary?.teams || []) {
    for (const p of team.players) {
      const hit = ids.find((id) => id && loose(id) === loose(p.name));
      if (hit) out[p.id] = hit;
    }
  }
  return out;
}

/**
 * Reverse of /wt-units.json (names → unit ids): unit id → a display name,
 * preferring the Chinese name (`english`: an English one), then the shortest. The index
 * keeps names squeezed (#lib/vehicles/wt-units.js looseName: no spaces, lower case),
 * so Latin parts of a Chinese name are put back in upper case
 * ("虎式坦克e型" → "虎式坦克E型", as the game writes model letters).
 */
export function unitNames(index, english = false) {
  const out = new Map();
  for (const [name, ids] of Object.entries(index?.names || {})) {
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const had = out.get(id);
      const preferred = /[一-鿿]/.test(name) !== english;
      const hadPreferred = Boolean(had) && /[一-鿿]/.test(had) !== english;
      if (!had || (preferred && !hadPreferred) || (preferred === hadPreferred && name.length < had.length)) out.set(id, name);
    }
  }
  for (const [id, name] of out) if (!english && /[一-鿿]/.test(name)) out.set(id, name.replace(/[a-z]/g, (c) => c.toUpperCase()));
  return out;
}

const TYPE_LABELS = {
  fighter: "战斗机", assault: "攻击机", bomber: "轰炸机", helicopter: "直升机",
  tank: "坦克", light_tank: "轻型坦克", medium_tank: "中型坦克", heavy_tank: "重型坦克", tank_destroyer: "坦克歼击车", SPAA: "防空车",
  ship: "舰艇", boat: "艇",
};
/** "战斗机" for "fighter"; unknown classes as they are. */
export const vehicleTypeLabel = (type) => TYPE_LABELS[type] || String(type || "");

/**
 * Air data in the standard atmosphere (ISA, sea level 15 °C; each map's own
 * weather is not in the replay, so a few per cent off): Mach number and
 * indicated (calibrated) airspeed in km/h, and the air's density (kg/m³),
 * for a true airspeed `tas` (m/s) at `alt` metres.
 */
export function airData(alt, tas) {
  const h = Math.max(-500, Math.min(30000, Number(alt) || 0));
  const T = h < 11000 ? 288.15 - 0.0065 * h : 216.65;
  const p = h < 11000 ? 101325 * Math.pow(T / 288.15, 5.25588) : 22632.1 * Math.exp(-(h - 11000) / 6341.62);
  const sound = Math.sqrt(1.4 * 287.053 * T);
  const mach = Math.max(0, Number(tas) || 0) / sound;
  // impact pressure: subsonic isentropic, supersonic Rayleigh pitot
  const qc = mach < 1 ? p * (Math.pow(1 + 0.2 * mach * mach, 3.5) - 1) : p * ((166.92158 * Math.pow(mach, 7)) / Math.pow(7 * mach * mach - 1, 2.5) - 1);
  const ias = 340.294 * Math.sqrt(5 * (Math.pow(qc / 101325 + 1, 2 / 7) - 1));
  return { mach, ias: ias * 3.6, rho: p / (287.053 * T) };
}

/**
 * The speed (IAS km/h) flaps out `flaps` (0–1) break at, from a flight
 * model's [[flaps, IAS], ...] (wt-flight.json `fl`, in flaps order), or null
 * (no flaps out, or no limits known).
 */
export function flapsLimit(list, flaps) {
  if (!list?.length || !(flaps > 0)) return null;
  if (flaps <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    const [f0, v0] = list[i - 1];
    const [f1, v1] = list[i];
    if (flaps <= f1) return v0 + ((v1 - v0) * (flaps - f0)) / (f1 - f0 || 1);
  }
  return list[list.length - 1][1];
}

/** "1:44" for 104.11 seconds: a moment in the battle. */
export const clockLabel = (seconds) => durationLabel(Math.floor(Number(seconds) || 0));

const COUNTRY_PREFIX = /^(us|usa|jp|japan|ussr|ru|uk|gb|britain|germ|ger|de|fr|it|cn|sw|sv|il|isr)_/;
const CANNON_TOKENS = /^(ap|he|hei|api|apds|apfsds|apcr|aphe|apc|i|t|ti|fi|frag|sap|sapi|mg|hvap|apit|heit|hef|tp|tracer|ball|hefi|default|universal|stealth|ground|air|targets|armor)$/;

/**
 * A weapon id in words: missiles and bombs as the game writes them
 * ("us_aim_120a_default" → "AIM-120A", "jp_aam4" → "AAM-4"), gun belts as
 * 机炮 ("ap_i_t" → "机炮 AP-I-T").
 */
export function weaponLabel(id) {
  const raw = String(id || "").toLowerCase();
  if (!raw) return "";
  const tokens = raw.replace(COUNTRY_PREFIX, "").replace(/_default$/, "").split("_").filter(Boolean);
  if (tokens.length && tokens.every((t) => CANNON_TOKENS.test(t))) return `机炮 ${tokens.join("-").toUpperCase()}`;
  return tokens
    .map((t) => t.toUpperCase().replace(/^([A-Z]+)(\d)/, "$1-$2"))
    .join("-");
}
