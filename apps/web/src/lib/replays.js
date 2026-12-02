// War Thunder replays on the page (/replay and the replays attached to a
// match): reading a .wrpl file in the browser and saying what the summary
// means. The file is never uploaded whole: the header, the mission
// settings, the results and the packets with the kills (a few KB of a file
// of several MB; the packet stream is unpacked here to find them) are what
// the server receives when a replay is attached to a match. Parsing is
// @potato-cup/shared/wrpl.js.

import {
  HEADER_SIZE, ReplayError, eventPackets, readReplayHeader, replayRanges, streamCompression, streamStart, summaryFromParts,
} from "@potato-cup/shared/wrpl.js";
import { timeLabel, weatherLabel } from "#lib/missions.js";

export { serverReplayId } from "@potato-cup/shared/wrpl.js";

const MAX_FILE = 1024 * 1024 * 1024;

/** The bytes [start, end) of a File / Blob. */
async function slice(file, start, end) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

/**
 * Reads a .wrpl File: { summary, parts } where `parts` are the bytes the
 * server needs to attach it ({ header, settings, results }, Uint8Array or
 * null). Throws ReplayError with a message for people.
 */
export async function readReplayFile(file) {
  if (!file || typeof file.slice !== "function") throw new ReplayError("请选择一个 .wrpl 录像文件");
  if (file.size > MAX_FILE) throw new ReplayError("文件太大，不像是录像文件");
  const headerBytes = await slice(file, 0, HEADER_SIZE);
  const header = readReplayHeader(headerBytes);
  const ranges = replayRanges(header, file.size);
  const parts = {
    header: headerBytes,
    settings: ranges.settings ? await slice(file, ...ranges.settings) : null,
    results: ranges.results ? await slice(file, ranges.results[0], file.size) : null,
    events: null,
  };
  if (parts.results) parts.events = await readEvents(file, header, parts.settings);
  const summary = summaryFromParts(header, parts);
  return { summary, parts };
}

/**
 * The kill packets of a client replay (`eventPackets`), or null when the
 * stream cannot be unpacked (the summary is shown without a timeline).
 */
async function readEvents(file, header, settings) {
  try {
    const start = header.settingsSize > 0 ? (settings ? streamStart(header, settings) : null) : HEADER_SIZE;
    if (start == null || header.resultsOffset <= start) return null;
    const raw = await slice(file, start, header.resultsOffset);
    const kind = streamCompression(raw);
    let stream;
    if (kind === "zstd") {
      const { decompress } = await import("fzstd");
      stream = decompress(raw);
    } else if (kind === "zlib") {
      stream = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    } else return null;
    return eventPackets(stream);
  } catch {
    return null;
  }
}

/** Bytes → base64 (in chunks: large arrays overflow String.fromCharCode). */
export function toBase64(bytes) {
  if (!bytes) return null;
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(s);
}

/** The body for attaching a read file to a match. */
export function attachBody(read, fileName = "") {
  const p = read.parts;
  return {
    parts: { header: toBase64(p.header), settings: toBase64(p.settings), results: toBase64(p.results), events: toBase64(p.events) },
    file_name: fileName || undefined,
  };
}

// ------------------------------------------------------------ in words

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

/** "客户端录像" / "服务器录像". */
export const kindLabel = (kind) => (kind === "server" ? "服务器录像" : "客户端录像");

/**
 * The result line: who won, as far as the replay says.
 *   { text, tone: "win" | "loss" | "" }
 */
export function outcomeLabel(summary) {
  if (!summary?.hasResults) return { text: "没有结算数据", tone: "" };
  if (summary.winner) return { text: `队伍 ${summary.winner} 获胜`, tone: "win" };
  if (summary.outcome === "left") return { text: "录制者提前离开", tone: "" };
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
 * keeps names squeezed (#lib/wt-units.js looseName: no spaces, lower case),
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

/**
 * The rounds of a battle played as several rounds in one game (custom
 * battles: every aircraft is put back at its spawn together when a round
 * ends), found from the flight paths (summary.tracks): a round starts when
 * most aircraft start a new piece of path within a few seconds of each
 * other. [{ n, start, end }] in seconds (`end` of the last: `duration`);
 * one round for an ordinary battle, none without paths.
 */
export function trackRounds(tracks = [], duration = null) {
  const starts = [];
  let flying = 0;
  tracks.forEach((t, i) => {
    let prev = null;
    let any = false;
    for (const p of t.points || []) {
      if (p && !prev) starts.push({ time: p[0], track: i });
      if (p) any = true;
      prev = p;
    }
    if (any) flying++;
  });
  if (!starts.length) return [];
  starts.sort((a, b) => a.time - b.time);
  const need = Math.max(2, Math.ceil(flying * 0.6));
  const begins = [];
  for (let i = 0; i < starts.length; ) {
    let j = i;
    while (j + 1 < starts.length && starts[j + 1].time - starts[i].time <= 3) j++;
    const group = starts.slice(i, j + 1);
    if (!begins.length || new Set(group.map((s) => s.track)).size >= need) begins.push(group[0].time);
    i = j + 1;
  }
  const last = Math.max(Number(duration) || 0, ...tracks.flatMap((t) => (t.points || []).filter(Boolean).map((p) => p[0])));
  return begins.map((start, i) => ({ n: i + 1, start, end: begins[i + 1] ?? last }));
}
