// War Thunder replays on the page (/replay and the replays attached to a
// match): reading a .wrpl file in the browser and saying what the summary
// means. The file is never uploaded whole: the header, the mission
// settings, the results and the packets with the kills (a few KB of a file
// of several MB; the packet stream is unpacked here to find them) are what
// the server receives when a replay is attached to a match. Parsing is
// @potato-cup/shared/wrpl.js.

import {
  HEADER_SIZE, PART_PROBE, ReplayError, joinReplayParts, orderReplayParts, readReplayHeader, replayPart, replayRanges, streamStart, summaryFromParts,
} from "@potato-cup/shared/wrpl.js";
import { eventsOf } from "#lib/replay/replay-stream.js";
import { timeLabel, weatherLabel } from "#lib/vehicles/missions.js";

export { serverReplayId } from "@potato-cup/shared/wrpl.js";

const MAX_FILE = 1024 * 1024 * 1024;

/** The bytes [start, end) of a File / Blob. */
async function slice(file, start, end) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

/**
 * Reads a .wrpl File: { summary, parts } where `parts` are the bytes the
 * server needs to attach it ({ header, settings, results }, Uint8Array or
 * null). Throws ReplayError with a message for people. `onProgress(f,
 * label)`: how far it is (0–1) and what it is doing, for a progress bar.
 * @param {any} file
 * @param {(f: number, label: string) => void} [onProgress]
 */
export async function readReplayFile(file, onProgress = () => {}) {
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
  onProgress(0.05, "读取文件");
  if (parts.results) parts.events = await readEvents(file, header, parts.settings, onProgress);
  onProgress(0.95, "整理航迹");
  await new Promise((r) => setTimeout(r, 0)); // let the bar show it
  const summary = summaryFromParts(header, parts);
  onProgress(1, "完成");
  return { summary, parts };
}

/**
 * Server replay parts (0000.wrpl, 0001.wrpl... as File / Blob, any order)
 * → one .wrpl of the whole battle: { bytes, name, warnings }. Each part's
 * stream is unpacked here (ZSTD with fzstd, zlib with DecompressionStream)
 * and the whole stream packed again as one zlib stream
 * (CompressionStream), a part at a time. See `joinReplayParts`.
 * @param {any[]} files
 * @param {(f: number, label: string) => void} [onProgress]
 */
export async function mergeReplayFiles(files, onProgress = () => {}) {
  const list = [];
  for (const file of files) {
    if (!file || typeof file.slice !== "function") throw new ReplayError("请选择 .wrpl 录像分段");
    if (file.size > MAX_FILE) throw new ReplayError("文件太大，不像是录像文件");
    const header = readReplayHeader(await slice(file, 0, HEADER_SIZE));
    const head = await slice(file, 0, HEADER_SIZE + header.settingsSize + PART_PROBE);
    list.push({ name: file.name || "", file, info: replayPart(head, file.size) });
  }
  const { parts, warnings } = orderReplayParts(list);
  const total = parts.reduce((s, p) => s + p.file.size, 0);
  let done = 0;

  const packer = new CompressionStream("deflate");
  const packed = new Response(packer.readable).arrayBuffer();
  const writer = packer.writable.getWriter();
  try {
    for (const [i, { file, info, name }] of parts.entries()) {
      onProgress(done / total, `合并第 ${i + 1} / ${parts.length} 段`);
      const raw = file.slice(info.streamStart, info.streamEnd);
      try {
        if (info.compression === "zstd") {
          const { decompress } = await import("fzstd");
          const out = /** @type {Uint8Array<ArrayBuffer>} */ (decompress(new Uint8Array(await raw.arrayBuffer())));
          await writer.write(out);
        } else {
          const reader = raw.stream().pipeThrough(new DecompressionStream("deflate")).getReader();
          for (let r = await reader.read(); !r.done; r = await reader.read()) await writer.write(r.value);
        }
      } catch {
        throw new ReplayError(`${name || `第 ${i + 1} 段`} 解压失败，文件可能没下载完整`);
      }
      done += file.size;
    }
    await writer.close();
  } catch (err) {
    writer.abort().catch(() => {});
    packed.catch(() => {});
    throw err;
  }
  const first = parts[0];
  const last = parts[parts.length - 1];
  const head = await slice(first.file, 0, first.info.streamStart);
  const results = last.info.resultsStart != null ? await slice(last.file, last.info.resultsStart, last.file.size) : null;
  const bytes = joinReplayParts(head, new Uint8Array(await packed), results);
  onProgress(1, "合并完成");
  return { bytes, name: `${first.info.header.sessionId}_merged.wrpl`, warnings };
}

/**
 * The kill packets of a client replay (`eventPackets`), or null when the
 * stream cannot be unpacked (the summary is shown without a timeline).
 */
async function readEvents(file, header, settings, onProgress) {
  try {
    // without settings (server replays) the stream is found by its magic bytes, past the gap after the header
    const start = header.settingsSize > 0
      ? (settings ? streamStart(header, settings) : null)
      : replayPart(await slice(file, 0, HEADER_SIZE + PART_PROBE), file.size).streamStart;
    if (start == null || header.resultsOffset <= start) return null;
    const raw = await slice(file, start, header.resultsOffset);
    // unpacking 10–30 %, the packets 30–95 %
    const tell = (stage, f) => onProgress(stage === "unpack" ? 0.1 + f * 0.2 : 0.3 + f * 0.65, stage === "unpack" ? "解压数据" : "读取击杀、航迹和镜头");
    tell("unpack", 0);
    if (typeof Worker === "undefined") return await eventsOf(raw, tell);
    // on the main thread instead (the bytes read again: they went to the worker)
    const here = () => slice(file, start, header.resultsOffset).then((r) => eventsOf(r, tell)).catch(() => null);
    return await new Promise((resolve) => {
      let worker;
      try {
        worker = new Worker(new URL("./replay-events.worker.js", import.meta.url), { type: "module" });
      } catch {
        resolve(here());
        return;
      }
      worker.onmessage = ({ data }) => {
        if ("events" in data) {
          worker.terminate();
          resolve(data.events);
        } else tell(data.stage, data.f);
      };
      worker.onerror = () => {
        worker.terminate();
        resolve(here());
      };
      worker.postMessage(raw, [raw.buffer]);
    });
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

// Flight paths between their samples (about two a second per aircraft,
// fewer where it flew straight): a cubic curve through each pair of
// samples whose slopes come from the neighbours (Catmull-Rom in time), so
// paths and moving aircraft turn smoothly instead of in corners.

/** The slope (units per second) of a piece's value `k` at sample `i`. */
function slope(piece, i, k) {
  const a = piece[Math.max(0, i - 1)];
  const b = piece[Math.min(piece.length - 1, i + 1)];
  return b[0] > a[0] ? (b[k] - a[k]) / (b[0] - a[0]) : 0;
}

/** Value `k` and its rate between samples i and i + 1 at fraction f. */
function curve(piece, i, k, f) {
  const a = piece[i];
  const b = piece[i + 1];
  const dt = b[0] - a[0];
  const [m0, m1] = [slope(piece, i, k) * dt, slope(piece, i + 1, k) * dt];
  const [f2, f3] = [f * f, f * f * f];
  const value = (2 * f3 - 3 * f2 + 1) * a[k] + (f3 - 2 * f2 + f) * m0 + (-2 * f3 + 3 * f2) * b[k] + (f3 - f2) * m1;
  const rate = dt > 0 ? ((6 * f2 - 6 * f) * a[k] + (3 * f2 - 4 * f + 1) * m0 + (-6 * f2 + 6 * f) * b[k] + (3 * f2 - 2 * f) * m1) / dt : 0;
  return [value, rate];
}

/**
 * Where a piece of a path ([[t, x, z, altitude]]) is at `t`: { x, z, alt,
 * vx, vz, valt (m/s), speed (km/h) }, or null outside it (up to `grace`
 * seconds after its last sample counts as its last place).
 */
export function trackAt(piece, t, grace = 2) {
  if (!piece.length || t < piece[0][0] || t > piece[piece.length - 1][0] + grace) return null;
  if (piece.length === 1 || t >= piece[piece.length - 1][0]) {
    const p = piece[piece.length - 1];
    const n = piece.length - 1;
    const v = piece.length > 1 ? [slope(piece, n, 1), slope(piece, n, 2), slope(piece, n, 3)] : [0, 0, 0];
    return { x: p[1], z: p[2], alt: p[3], vx: v[0], vz: v[1], valt: v[2], speed: piece.length > 1 ? Math.hypot(...v) * 3.6 : null };
  }
  let lo = 0;
  let hi = piece.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (piece[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const dt = piece[hi][0] - piece[lo][0];
  const f = dt > 0 ? (t - piece[lo][0]) / dt : 0;
  const [x, vx] = curve(piece, lo, 1, f);
  const [z, vz] = curve(piece, lo, 2, f);
  const [alt, valt] = curve(piece, lo, 3, f);
  return { x, z, alt, vx, vz, valt, speed: Math.hypot(vx, vz, valt) * 3.6 };
}

/** A piece with points added along the curve, at most every `step` seconds. */
export function smoothPiece(piece, step = 0.25) {
  if (piece.length < 3) return piece;
  const out = [piece[0]];
  for (let i = 0; i + 1 < piece.length; i++) {
    const dt = piece[i + 1][0] - piece[i][0];
    const n = Math.min(16, Math.ceil(dt / step));
    for (let j = 1; j < n; j++) {
      const f = j / n;
      out.push([piece[i][0] + dt * f, curve(piece, i, 1, f)[0], curve(piece, i, 2, f)[0], curve(piece, i, 3, f)[0]]);
    }
    out.push(piece[i + 1]);
  }
  return out;
}

/**
 * An aircraft's flaps and airbrake at `t` from a track's `controls`
 * ([[t, flaps, airbrake]] where they change, 0–15): { flaps, airbrake } in
 * per cent, or null without data.
 */
export function controlsAt(controls, t) {
  if (!controls?.length) return null;
  let hit = null;
  let lo = 0;
  let hi = controls.length - 1;
  if (t < controls[0][0]) return { flaps: 0, airbrake: 0 };
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (controls[mid][0] <= t) (hit = controls[mid]), (lo = mid + 1);
    else hi = mid - 1;
  }
  return { flaps: stepPercent(hit[1]), airbrake: stepPercent(hit[2]) };
}
// The game stores these as 16 steps, rounded down: 20 % is step 3, but the
// 33 % take-off flaps (1/3) come out as step 4, so step 4 reads 33 %, not 27 %
// (checked with a Bf 109 F-4 replay: combat 20 % = 3, take-off 33 % = 4,
// landing 100 % = 15).
const stepPercent = (n) => (n === 4 ? 33 : Math.round((n / 15) * 100));

/** "襟翼 20% · 减速板 100%" (the parts that are out), or "". */
export function controlsLabel(c) {
  if (!c) return "";
  return [c.flaps ? `襟翼 ${c.flaps}%` : "", c.airbrake ? `减速板 ${c.airbrake}%` : ""].filter(Boolean).join(" · ");
}

/**
 * Which way an aircraft points, from where it is at `t` (`a`) and `dt`
 * seconds later (`b`), both from `trackAt`: unit vectors { f (forward),
 * r (right wing), u (up) } in world [x, altitude, z], banked into turns as
 * in a coordinated turn; null when it hardly moves.
 */
export function attitude(a, b, dt) {
  const v = Math.hypot(a.vx, a.valt, a.vz);
  if (!(v > 5)) return null;
  const f = [a.vx / v, a.valt / v, a.vz / v];
  const h = Math.atan2(a.vx, a.vz);
  const vh = Math.hypot(a.vx, a.vz);
  let bank = 0;
  if (b && dt > 0 && vh > 5 && Math.hypot(b.vx, b.vz) > 5) {
    const turn = Math.atan2(Math.sin(Math.atan2(b.vx, b.vz) - h), Math.cos(Math.atan2(b.vx, b.vz) - h)) / dt;
    bank = Math.max(-1.4, Math.min(1.4, Math.atan((vh * turn) / 9.81)));
  }
  // level: right is horizontal, up is square to forward
  const r0 = [Math.cos(h), 0, -Math.sin(h)];
  let u0 = [-f[1] * f[0], 1 - f[1] * f[1], -f[1] * f[2]];
  const n = Math.hypot(...u0);
  u0 = n > 1e-6 ? u0.map((c) => c / n) : [-Math.sin(h), 0, -Math.cos(h)];
  const [c, s] = [Math.cos(bank), Math.sin(bank)];
  return { f, r: r0.map((x, i) => x * c - u0[i] * s), u: u0.map((x, i) => x * c + r0[i] * s) };
}

// Aircraft outlines, metres around the middle: `wing` the right half seen
// from above, [right, forward], nose to tail (the left half is mirrored),
// wings and tailplanes in one; `fins` [{ x: right, pts: [[up, forward], ...] }];
// `tail` a tailplane up on the fin, { up, pts } (as `wing`);
// `side` the fuselage from the side, [up, forward]; `section` its
// cross-section (what shows from behind): half width, half height, how far
// up its middle is; `span` (m). Simple shapes after the real ones (sizes
// from their published dimensions); `GENERIC` for any other aircraft.
const GENERIC = {
  span: 11.2,
  wing: [[0, 5.2], [0.7, 1.4], [5.6, -0.2], [5.6, -1.2], [0.7, -1.6], [0.45, -3.8], [2.2, -4.4], [2.2, -5], [0, -5]],
  fins: [{ x: 0, pts: [[0, -3], [2.1, -4.5], [2.1, -5.1], [0, -5]] }],
  side: [[0, 5.2], [0.55, 3], [0.95, 0.6], [0.6, -1.4], [0.25, -5], [-0.15, -5], [-0.65, -1.2], [-0.6, 2.5]],
  section: [0.7, 0.7, 0.15],
};
export const PLANE_MODELS = {
  generic: GENERIC,
  // F-15: 13.05 m span, 19.4 m long; big intakes, a 45° wing with a straight trailing edge and raked tips, twin fins
  f15: {
    span: 13.05,
    wing: [[0, 9.7], [0.25, 8.9], [0.45, 7.9], [0.6, 6.9], [0.72, 5.9], [0.8, 4.9], [0.9, 4.6], [1.65, 4.25], [1.75, 3.6], [1.95, 2.4], [2.05, 1.4], [6.3, -3.4], [6.52, -3.9], [6.52, -5.3], [2.1, -5.1], [2.0, -5.5], [2.1, -5.6], [3.5, -7.3], [3.6, -6.95], [4.3, -7.8], [4.3, -9.2], [2.1, -9.5], [1.9, -9.9], [1.5, -9.6], [0.6, -9.6], [0.35, -8.8], [0, -8.8]],
    fins: [{ x: -1.6, pts: [[0, -5.7], [3.0, -8.4], [3.0, -9.5], [0, -9.3]] }, { x: 1.6, pts: [[0, -5.7], [3.0, -8.4], [3.0, -9.5], [0, -9.3]] }],
    side: [[0, 9.7], [0.45, 7.6], [1.0, 5.6], [1.45, 4.3], [1.05, 2.4], [0.7, -9.4], [-0.3, -9.7], [-0.8, -6], [-1.0, 3], [-0.6, 6.5]],
    section: [1.9, 0.8, 0.1],
  },
  // Rafale: 10.9 m span, 15.3 m long; delta wing and canards, one fin
  rafale: {
    span: 10.9,
    wing: [[0, 7.6], [0.5, 5.5], [0.8, 3.4], [1.0, 2.9], [2.7, 1.7], [2.7, 1.2], [1.0, 1.4], [1.05, 0.7], [5.45, -4.5], [5.45, -5.3], [1.2, -5.5], [0.6, -7.6], [0, -7.6]],
    fins: [{ x: 0, pts: [[0, -2.4], [3.4, -6.3], [3.4, -7.2], [0, -7.4]] }],
    side: [[0, 7.6], [0.4, 5.5], [0.95, 4.3], [1.2, 3.0], [0.8, 0.9], [0.5, -7.4], [-0.4, -7.6], [-0.75, -3], [-0.8, 2], [-0.4, 5]],
    section: [1.1, 0.8, 0],
  },
  // MiG-15: 10.08 m span, 10.1 m long; 35° swept wing, high tailplane on a big swept fin
  mig15: {
    span: 10.08,
    wing: [[0, 4.8], [0.6, 4.3], [0.68, 0.9], [5.04, -2.2], [5.04, -3.3], [0.72, -1.6], [0.5, -4.0], [0.35, -5.3], [0, -5.3]],
    fins: [{ x: 0, pts: [[0, -2.6], [2.5, -5.0], [2.6, -5.9], [0.3, -5.4]] }],
    tail: { up: 2.0, pts: [[0, -4.6], [1.7, -5.2], [1.7, -5.7], [0, -5.6]] },
    side: [[0, 4.8], [0.6, 4.6], [0.7, 2.6], [1.15, 1.8], [0.75, -0.2], [0.4, -5.2], [-0.3, -5.3], [-0.7, -1], [-0.65, 3.5], [-0.5, 4.6]],
    section: [0.72, 0.75, 0],
  },
  // MiG-17: 9.63 m span, 11.26 m long; more sweep (45° inboard), longer
  mig17: {
    span: 9.63,
    wing: [[0, 5.4], [0.6, 4.9], [0.68, 1.6], [4.82, -2.6], [4.82, -3.6], [0.72, -1.3], [0.5, -4.6], [0.35, -5.9], [0, -5.9]],
    fins: [{ x: 0, pts: [[0, -3.0], [2.6, -5.7], [2.7, -6.5], [0.3, -6.0]] }],
    tail: { up: 2.1, pts: [[0, -5.2], [1.6, -5.9], [1.6, -6.3], [0, -6.2]] },
    side: [[0, 5.4], [0.6, 5.2], [0.7, 3.0], [1.15, 2.2], [0.75, 0.2], [0.4, -5.8], [-0.3, -5.9], [-0.7, -1], [-0.65, 3.9], [-0.5, 5.2]],
    section: [0.72, 0.75, 0],
  },
  // Yak-3: 9.2 m span, 8.5 m long; tapered wing with round tips
  yak3: {
    span: 9.2,
    wing: [[0, 3.0], [0.45, 2.6], [0.6, 1.8], [0.65, 1.0], [3.6, 0.6], [4.35, 0.25], [4.6, -0.2], [4.4, -0.6], [0.7, -1.0], [0.45, -3.8], [1.65, -4.5], [1.7, -5.0], [0.2, -5.3], [0, -5.5]],
    fins: [{ x: 0, pts: [[0, -3.9], [1.5, -4.8], [1.55, -5.3], [0, -5.5]] }],
    side: [[0, 3.0], [0.5, 2.7], [0.6, 0.2], [1.0, -0.3], [0.7, -1.8], [0.3, -5.4], [-0.2, -5.5], [-0.7, -0.5], [-0.6, 2.4]],
    section: [0.6, 0.65, 0.1],
  },
  // Bf 109: 9.92 m span, 9.0 m long; squarer tips, strut-braced tailplane high on the fin
  bf109: {
    span: 9.92,
    wing: [[0, 3.4], [0.5, 3.0], [0.6, 1.4], [4.6, 0.55], [4.96, 0.25], [4.96, -0.4], [4.7, -0.7], [0.65, -0.9], [0.4, -4.1], [1.6, -4.6], [1.6, -5.2], [0.2, -5.4], [0, -5.6]],
    fins: [{ x: 0, pts: [[0, -4.2], [1.7, -5.0], [1.75, -5.5], [0, -5.6]] }],
    side: [[0, 3.4], [0.5, 3.1], [0.6, 0.5], [0.95, 0.0], [0.65, -1.6], [0.3, -5.5], [-0.2, -5.6], [-0.75, -0.4], [-0.6, 2.6]],
    section: [0.6, 0.7, 0.05],
  },
};

// More jets, the same way.
Object.assign(PLANE_MODELS, {
  // F-16: 9.96 m span, 15.0 m long; cropped delta, one fin, the intake under it
  f16: {
    span: 9.96,
    wing: [[0, 7.5], [0.45, 5.8], [0.75, 3.5], [1.4, 0.6], [1.6, -0.3], [4.98, -3.0], [4.98, -3.9], [1.5, -3.6], [1.5, -4.4], [3.0, -6.0], [3.0, -6.9], [1.0, -6.6], [0.6, -7.5], [0, -7.5]],
    fins: [{ x: 0, pts: [[0, -3.6], [3.3, -6.4], [3.3, -7.2], [0, -7.4]] }],
    side: [[0, 7.5], [0.4, 5.8], [1.0, 4.3], [1.3, 3.0], [0.9, 1.0], [0.6, -7.3], [-0.3, -7.5], [-0.9, -3], [-1.1, 3.5], [-0.5, 5.5]],
    section: [0.8, 0.8, 0],
  },
  // MiG-29: 11.36 m span, 17.3 m long; wide body, twin fins
  mig29: {
    span: 11.36,
    wing: [[0, 8.6], [0.25, 7.6], [0.45, 6.6], [0.65, 5.4], [0.8, 4.4], [1.3, 2.6], [1.8, 0.9], [2.3, -0.6], [5.68, -4.2], [5.68, -5.8], [1.95, -5.1], [1.9, -5.8], [3.9, -8.2], [3.9, -9.1], [1.85, -7.85], [1.7, -7.85], [1.6, -8.0], [0.8, -8.0], [0.6, -7.2], [0, -7.2]],
    fins: [-1.55, 1.55].map((x) => ({ x, pts: [[0, -4.8], [2.6, -7.3], [2.6, -8.2], [0, -8.0]] })),
    side: [[0, 8.6], [0.4, 6.4], [1.0, 5.0], [1.35, 3.8], [0.9, 2.0], [0.6, -8.5], [-0.3, -8.7], [-0.9, -5], [-1.0, 1], [-0.6, 5]],
    section: [2.0, 0.7, 0],
  },
  // Su-27 (and Su-30 / 33 / 35, J-11): 14.7 m span, 21.9 m long; twin fins wide apart, the tail sting
  su27: {
    span: 14.7,
    wing: [[0, 11], [0.3, 10], [0.5, 8.7], [0.7, 6.4], [1.0, 4.1], [1.45, 1.8], [2.0, 0.5], [7.35, -4.1], [7.35, -6.3], [2.0, -4.8], [2.0, -5.4], [4.6, -8.85], [4.3, -9.6], [0.75, -9.6], [0.6, -9.2], [0.45, -10.2], [0.15, -10.9], [0, -11]],
    fins: [-2.15, 2.15].map((x) => ({ x, pts: [[0, -5.6], [3.4, -8.5], [3.4, -9.5], [0, -9.3]] })),
    side: [[0, 11], [0.5, 8.4], [1.2, 6.6], [1.6, 5.0], [1.1, 3.0], [0.6, -11.4], [-0.2, -11.6], [-1.0, -6], [-1.1, 2], [-0.6, 7]],
    section: [2.4, 0.8, 0],
  },
  // F-14: 19.1 m long, wings spread (19.5 m) from the glove's pivot, intakes and nacelles wide apart, big tailplanes
  f14: {
    span: 19.5,
    wing: [[0, 9.5], [0.45, 7.6], [0.75, 5.6], [0.9, 4.0], [2.1, 3.6], [3.4, -0.5], [9.75, -2.6], [9.75, -4.1], [3.6, -4.4], [2.6, -5.0], [2.6, -5.4], [5.2, -8.4], [5.2, -9.1], [2.4, -8.8], [2.3, -9.6], [1.2, -9.6], [0.4, -9.3], [0, -9.6]],
    fins: [-1.6, 1.6].map((x) => ({ x, pts: [[0, -5.4], [3.0, -8.2], [3.0, -9.1], [0, -9.0]] })),
    side: [[0, 9.5], [0.45, 7.6], [1.0, 5.6], [1.45, 4.3], [1.05, 2.4], [0.7, -9.3], [-0.3, -9.6], [-0.8, -6], [-1.0, 3], [-0.6, 6.5]],
    section: [2.4, 0.7, 0],
  },
  // F-4: 11.7 m span, 19.2 m long; the wing's outer panels, one fin
  f4: {
    span: 11.7,
    wing: [[0, 9.6], [0.5, 7.0], [0.85, 3.8], [1.6, 2.6], [1.7, 1.6], [4.6, -1.6], [5.85, -2.0], [5.85, -2.9], [1.7, -2.8], [0.9, -6.4], [3.2, -8.4], [3.2, -9.2], [0.6, -9.0], [0.4, -9.6], [0, -9.6]],
    fins: [{ x: 0, pts: [[0, -5.0], [3.4, -8.0], [3.4, -9.0], [0.2, -9.2]] }],
    side: [[0, 9.6], [0.4, 7.4], [1.0, 5.4], [1.4, 3.8], [1.1, 1.5], [0.6, -9.2], [0, -9.6], [-0.9, -4], [-0.9, 4], [-0.5, 7]],
    section: [1.6, 0.8, 0],
  },
  // Mirage 2000: 9.13 m span, 14.4 m long; a delta, no tailplane
  mirage2000: {
    span: 9.13,
    wing: [[0, 7.2], [0.45, 5.0], [0.8, 2.8], [1.0, 1.6], [4.57, -4.4], [4.57, -5.0], [1.0, -5.2], [0.6, -7.2], [0, -7.2]],
    fins: [{ x: 0, pts: [[0, -1.8], [3.2, -5.6], [3.2, -6.6], [0, -6.9]] }],
    side: [[0, 7.2], [0.35, 5.4], [0.9, 4.0], [1.15, 2.8], [0.8, 1.0], [0.5, -7.0], [-0.3, -7.2], [-0.7, -3], [-0.7, 2], [-0.4, 5]],
    section: [1.0, 0.8, 0],
  },
  // Gripen: 8.4 m span, 14.1 m long; delta and canards
  gripen: {
    span: 8.4,
    wing: [[0, 7.0], [0.45, 5.0], [0.75, 2.8], [0.9, 2.2], [2.2, 0.9], [2.2, 0.4], [0.9, 0.6], [1.0, 0.0], [4.2, -4.6], [4.2, -5.2], [1.0, -5.4], [0.5, -7.1], [0, -7.1]],
    fins: [{ x: 0, pts: [[0, -2.2], [2.8, -5.8], [2.8, -6.6], [0, -6.8]] }],
    side: [[0, 7.0], [0.35, 5.2], [0.85, 3.8], [1.1, 2.7], [0.75, 0.8], [0.5, -6.9], [-0.3, -7.1], [-0.7, -3], [-0.7, 2], [-0.4, 5]],
    section: [0.95, 0.8, 0],
  },
  // Eurofighter Typhoon (also drawn for the J-10): 10.95 m span, 16 m long; canards by the cockpit
  typhoon: {
    span: 10.95,
    wing: [[0, 8.0], [0.45, 6.2], [0.75, 4.4], [0.8, 4.0], [2.4, 3.0], [2.4, 2.6], [0.85, 2.7], [1.2, 0.8], [5.47, -5.0], [5.47, -5.7], [1.2, -6.0], [0.8, -8.0], [0, -8.0]],
    fins: [{ x: 0, pts: [[0, -3.2], [3.3, -6.6], [3.3, -7.5], [0, -7.7]] }],
    side: [[0, 8.0], [0.35, 6.4], [0.9, 5.2], [1.2, 4.0], [0.8, 2.0], [0.5, -7.8], [-0.3, -8.0], [-1.0, -3], [-1.0, 3], [-0.5, 5.5]],
    section: [1.3, 0.8, 0],
  },
  // F/A-18: 12.3 m span, 17.1 m long; straight tapered wing, long thin LEX, twin fins ahead of the tailplanes
  f18: {
    span: 12.3,
    wing: [[0, 8.5], [0.45, 6.6], [0.75, 4.6], [1.15, 2.2], [1.6, 0.4], [1.8, -0.4], [6.15, -2.0], [6.15, -3.4], [1.9, -4.6], [1.6, -5.4], [3.3, -7.2], [3.3, -8.1], [1.2, -8.2], [0.8, -8.6], [0, -8.6]],
    fins: [-1.3, 1.3].map((x) => ({ x, pts: [[0, -3.6], [3.0, -5.8], [3.0, -6.8], [0, -6.6]] })),
    side: [[0, 8.5], [0.4, 6.4], [1.0, 5.0], [1.3, 3.8], [0.9, 1.6], [0.6, -8.4], [-0.3, -8.6], [-0.9, -4], [-1.0, 2], [-0.5, 5.5]],
    section: [1.7, 0.75, 0],
  },
  // MiG-21: 7.15 m span, 14 m long; a slim delta with a tailplane
  mig21: {
    span: 7.15,
    wing: [[0, 7.0], [0.5, 6.4], [0.65, 1.4], [3.57, -3.0], [3.57, -3.5], [0.7, -3.6], [0.6, -4.6], [1.9, -6.2], [1.9, -6.7], [0.5, -6.5], [0.45, -7.0], [0, -7.0]],
    fins: [{ x: 0, pts: [[0, -2.4], [2.6, -5.4], [2.6, -6.3], [0, -6.6]] }],
    side: [[0, 7.0], [0.55, 6.6], [0.75, 4.0], [1.05, 3.0], [0.75, 0.0], [0.5, -6.9], [-0.4, -7.0], [-0.7, -2], [-0.65, 5]],
    section: [0.65, 0.7, 0.05],
  },
  // F-86 Sabre: 11.3 m span, 11.4 m long; 35° swept wing, low tailplane
  f86: {
    span: 11.3,
    wing: [[0, 5.2], [0.6, 4.6], [0.7, 1.4], [5.65, -2.0], [5.65, -3.0], [0.75, -1.4], [0.5, -4.4], [2.0, -5.9], [2.0, -6.5], [0.4, -6.2], [0, -6.2]],
    fins: [{ x: 0, pts: [[0, -3.0], [2.7, -5.8], [2.7, -6.6], [0, -6.2]] }],
    side: [[0, 5.2], [0.65, 5.0], [0.75, 2.5], [1.15, 1.6], [0.8, -0.5], [0.4, -6.1], [-0.3, -6.2], [-0.75, -1], [-0.65, 4], [-0.5, 5]],
    section: [0.75, 0.8, 0],
  },
});

/**
 * A propeller fighter's outline from a few numbers (metres): span, length,
 * root and tip chord, how far back the tip's leading edge sits (`sweep`),
 * the tips' shape ("ellipse": an elliptical wing, "round" or "square"),
 * the fuselage's half width, the tailplane's half span, the fin's height.
 */
function prop({ span, len, root, tip = root / 2, sweep = 0.4, shape = "round", body = 0.6, tail = 1.7, fin = 1.6 }) {
  const n = 0.38 * len;
  const t = -0.62 * len;
  const le = n - 0.22 * len;
  const s = span / 2;
  const wing = [[0, n], [body * 0.75, n - 0.35], [body, n - 1.0], [body, le]];
  if (shape === "ellipse") {
    const k = 8;
    for (let i = 1; i <= k; i++) {
      const a = (i / k) * (Math.PI / 2);
      wing.push([body + (s - body) * Math.sin(a), le - 0.25 * root + 0.25 * root * Math.cos(a)]);
    }
    for (let i = k - 1; i >= 0; i--) {
      const a = (i / k) * (Math.PI / 2);
      wing.push([body + (s - body) * Math.sin(a), le - 0.25 * root - 0.75 * root * Math.cos(a)]);
    }
  } else {
    const [lx, lf] = [s, le - sweep];
    if (shape === "round") wing.push([lx - 0.35, lf + 0.02], [lx, lf - 0.3 * tip], [lx, lf - 0.7 * tip], [lx - 0.35, lf - tip]);
    else wing.push([lx, lf], [lx, lf - tip]);
    wing.push([body, le - root]);
  }
  wing.push([body * 0.7, t + 1.5], [tail, t + 0.8], [tail, t + 0.2], [0.25, t + 0.05], [0, t]);
  const r = (x) => Math.round(x * 100) / 100;
  return {
    span,
    wing: wing.map(([x, y]) => [r(x), r(y)]),
    fins: [{ x: 0, pts: [[0, r(t + 1.7)], [fin, r(t + 0.7)], [fin, r(t + 0.15)], [0, r(t)]] }],
    side: [[0, n], [body * 0.8, n - 0.3], [body, r(le - root * 0.3)], [body + 0.4, r(le - root * 0.6)], [body + 0.1, r(le - root * 1.3)], [0.3, r(t + 0.1)], [-0.2, r(t)], [-(body + 0.1), r(le - root * 0.7)], [-body, r(n - 0.6)]].map(([u, y]) => [r(u), y]),
    section: [body, body + 0.05, 0.1],
  };
}

// Propeller fighters, from their spans, lengths and wing shapes.
Object.assign(PLANE_MODELS, {
  spitfire: prop({ span: 11.23, len: 9.12, root: 2.5, shape: "ellipse", body: 0.55 }),
  p51: prop({ span: 11.28, len: 9.83, root: 2.6, tip: 1.2, sweep: 0.2, shape: "square", body: 0.6 }),
  fw190: prop({ span: 10.5, len: 9.0, root: 2.4, tip: 1.2, sweep: 0.4, body: 0.68 }),
  a6m: prop({ span: 12.0, len: 9.06, root: 2.5, tip: 1.2, sweep: 0.5, body: 0.62 }),
  la: prop({ span: 9.8, len: 8.6, root: 2.4, tip: 1.1, sweep: 0.5, body: 0.66 }),
  ki84: prop({ span: 11.24, len: 9.92, root: 2.4, tip: 1.2, sweep: 0.4, body: 0.62 }),
  j2m: prop({ span: 10.8, len: 9.7, root: 2.5, tip: 1.1, sweep: 0.5, body: 0.72 }),
  p47: prop({ span: 12.42, len: 11.0, root: 2.8, shape: "ellipse", body: 0.78, tail: 2.2, fin: 1.9 }),
  tempest: prop({ span: 12.5, len: 10.26, root: 2.7, shape: "ellipse", body: 0.65, tail: 2.1 }),
  f8f: prop({ span: 10.92, len: 8.61, root: 2.4, tip: 1.3, sweep: 0.3, body: 0.7 }),
});

/** @type {[RegExp, string][]} unit id (lower case, "-" as "_") → model */
const MODEL_RULES = [
  [/^f_15/, "f15"],
  [/rafale/, "rafale"],
  [/^mig_15/, "mig15"],
  [/^mig_17/, "mig17"],
  [/^yak_(3|9)(?!\d)/, "yak3"],
  [/^bf_109/, "bf109"],
  [/^f_16/, "f16"],
  [/^mig_29/, "mig29"],
  [/^(su_27|su_30|su_33|su_35|su_37|j_11|j_16)/, "su27"],
  [/^f_14/, "f14"],
  [/^f_4(?!\d)/, "f4"],
  [/^mirage_2000/, "mirage2000"],
  [/jas_?39|gripen/, "gripen"],
  [/^(ef_2000|j_10)/, "typhoon"],
  [/^(fa_18|f_18)/, "f18"],
  [/^mig_21/, "mig21"],
  [/^f_86/, "f86"],
  [/^(spitfire|seafire)/, "spitfire"],
  [/^p_51/, "p51"],
  [/^fw_190/, "fw190"],
  [/^a6m/, "a6m"],
  [/^la_(5|7)/, "la"],
  [/^ki_84/, "ki84"],
  [/^j2m/, "j2m"],
  [/^p_47/, "p47"],
  [/^tempest/, "tempest"],
  [/^f8f/, "f8f"],
];

/** Which model an aircraft (a unit id such as "f_15j_kai", "bf-109f-4") is drawn as. */
export function modelFor(unit) {
  const u = String(unit || "").toLowerCase().replace(/-/g, "_");
  const hit = MODEL_RULES.find(([re]) => re.test(u));
  return hit ? PLANE_MODELS[hit[1]] : GENERIC;
}

/**
 * An aircraft's outline as offsets [x, altitude, z] in metres from where it
 * is: { body (wings and tailplane), fins: [polygon], side (the fuselage
 * from the side), section (its cross-section) }, from `attitude`, `size`
 * times the real size, as `model` (see PLANE_MODELS) or a generic fighter.
 */
export function planeModel(att, size = 1, model = GENERIC) {
  const at = (right, up, fwd) => [0, 1, 2].map((i) => (att.r[i] * right + att.u[i] * up + att.f[i] * fwd) * size);
  const half = model.wing.map(([x, y]) => at(x, 0, y));
  const mirror = model.wing.slice(1, -1).reverse().map(([x, y]) => at(-x, 0, y));
  const [w, h, dy] = model.section;
  const mid = model.side.reduce((a, p) => Math.max(a, p[1]), -Infinity) * 0.12;
  const fins = model.fins.map(({ x, pts }) => pts.map(([up, y]) => at(x, up, y)));
  if (model.tail) {
    const { up, pts } = model.tail;
    fins.push([...pts.map(([x, y]) => at(x, up, y)), ...pts.slice(1, -1).reverse().map(([x, y]) => at(-x, up, y))]);
  }
  return {
    body: [...half, ...mirror],
    fins,
    fin: fins[0],
    side: model.side.map(([up, y]) => at(0, up, y)),
    section: Array.from({ length: 10 }, (_, i) => at(w * Math.cos((i * Math.PI) / 5), dy + h * Math.sin((i * Math.PI) / 5), mid)),
  };
}

/** [heading, pitch, bank] in degrees (the replay's own, see unpackEuler) → { f, r, u } as `attitude` gives. */
export function eulerAxes([heading, pitch, bank]) {
  const [h, p, b] = [heading, pitch, bank].map((d) => (d * Math.PI) / 180);
  // the nose is +x: turned by the bank about x, the pitch about z, the heading about y
  const turn = (v) => {
    let [x, y, z] = v;
    [y, z] = [y * Math.cos(b) - z * Math.sin(b), y * Math.sin(b) + z * Math.cos(b)];
    [x, y] = [x * Math.cos(p) - y * Math.sin(p), x * Math.sin(p) + y * Math.cos(p)];
    [x, z] = [x * Math.cos(h) + z * Math.sin(h), -x * Math.sin(h) + z * Math.cos(h)];
    return [x, y, z];
  };
  const f = turn([1, 0, 0]);
  const u = turn([0, 1, 0]);
  return { f, u, r: [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]] };
}

/**
 * Which way an aircraft pointed at `t` from a track's `attitude` ([[t,
 * heading, pitch, bank]]): { f, r, u } as `attitude` gives, between two
 * samples turned part of the way; null outside them (or more than 3 s
 * between them).
 */
export function attitudeAt(list, t) {
  if (!list?.length || t < list[0][0] || t > list[list.length - 1][0] + 0.5) return null;
  let lo = 0;
  let hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const a = eulerAxes(list[lo].slice(1));
  if (t >= list[hi][0] || hi === lo) return t >= list[hi][0] ? eulerAxes(list[hi].slice(1)) : a;
  if (list[hi][0] - list[lo][0] > 3) return a;
  const b = eulerAxes(list[hi].slice(1));
  const k = (t - list[lo][0]) / (list[hi][0] - list[lo][0]);
  const mix = (p, q) => {
    const v = p.map((x, i) => x + (q[i] - x) * k);
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  };
  const f = mix(a.f, b.f);
  let u = mix(a.u, b.u);
  // square to the nose again
  const d = f[0] * u[0] + f[1] * u[1] + f[2] * u[2];
  u = u.map((x, i) => x - d * f[i]);
  const n = Math.hypot(...u) || 1;
  u = u.map((x) => x / n);
  return { f, u, r: [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]] };
}

/**
 * Which way the recording player's camera looked at `t` from a track's
 * `camera` ([[t, heading, pitch, bank]], as `attitude`): { f, r, u } as
 * `attitudeAt` gives, or null where there is none (before, after, or more
 * than 1.5 s between two samples: the replay showed something else).
 */
export function cameraAt(list, t) {
  if (!list?.length || t < list[0][0] || t > list[list.length - 1][0] + 0.5) return null;
  let lo = 0;
  let hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  if (t < list[hi][0] && list[hi][0] - list[lo][0] > 1.5) return null;
  return attitudeAt(list, t);
}

// Duel geometry: how two aircraft stood against each other over time.

/** A track's points split into pieces (runs without a break). */
export function piecesOf(points = []) {
  const out = [];
  let cur = [];
  for (const p of points) {
    if (p) cur.push(p);
    else if (cur.length) (out.push(cur), (cur = []));
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Where a track (its pieces) is at `t`, as `trackAt`, or null. */
export function pieceAt(pieces, t, grace = 0) {
  for (const piece of pieces) {
    const p = trackAt(piece, t, grace);
    if (p) return p;
  }
  return null;
}

const DEG = 180 / Math.PI;
/** The angle (degrees, 0–180) between two vectors, or null if either is ~0. */
function angleBetween(a, b) {
  const la = Math.hypot(...a);
  const lb = Math.hypot(...b);
  if (!(la > 1e-6 && lb > 1e-6)) return null;
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
}

/**
 * Who is on whose tail: A is offensive when its flight path points within
 * `OFFENSIVE.nose` degrees of B (`ata`) and it is behind B, within
 * `OFFENSIVE.tail` degrees of B's tail (`aot`); B the other way round;
 * else neutral.
 */
export const OFFENSIVE = { nose: 60, tail: 90 };

/**
 * Pursuit: how a chasing aircraft points at the one it chases. Lead: its
 * flight path points ahead of the target (where the target is going);
 * pure: at the target, within `PURSUIT.pure` degrees; lag: behind it. An
 * aircraft is chasing when the other is in front of it (within
 * `PURSUIT.nose` degrees), it is not ahead of the other's wings line
 * (within `PURSUIT.tail` degrees of the other's tail) and within
 * `PURSUIT.range` metres.
 */
export const PURSUIT = { pure: 5, nose: 90, tail: 120, range: 3000 };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/**
 * The pursuit angle of an aircraft flying `v` towards a target along
 * `los` (from it to the target) and flying `vt`: degrees off the line of
 * sight, positive ahead of the target (lead) and negative behind (lag),
 * measured in the plane of the line of sight and the target's motion
 * across it; null when it is not chasing.
 */
export function pursuitAngle(v, los, vt, ata, aot, range) {
  if (ata == null || aot == null || ata >= PURSUIT.nose || aot >= PURSUIT.tail || !(range <= PURSUIT.range) || range < 1) return null;
  const l = los.map((c) => c / range);
  const across = vt.map((c, i) => c - dot(vt, l) * l[i]); // the target's motion across the line of sight
  const n = Math.hypot(...across);
  const along = dot(v, l);
  // the target flying straight along the line of sight: no ahead or behind
  if (n < 0.1 * Math.hypot(...vt)) return Math.abs(ata) <= PURSUIT.pure ? 0 : null;
  const side = dot(v, across) / n;
  return (Math.atan2(side, along) * 180) / Math.PI;
}
/** "lead", "pure" or "lag" for a pursuit angle (null when not chasing). */
export const pursuitKind = (p) => (p == null ? null : p > PURSUIT.pure ? "lead" : p < -PURSUIT.pure ? "lag" : "pure");

/**
 * Two aircraft against each other, every `step` seconds while both fly:
 * [{ t, range (m), closure (km/h, + closing), alt (m, A's height over B),
 *  a: { ata, aot }, b: { ata, aot }, side (1: A on B's tail, -1: B on A's,
 *  0: neutral) }]. `ata` is how far (degrees) the aircraft's flight path
 * points off the line to the other (0: straight at it); `aot` is how far
 * it is off the other's tail (0: right behind it, 180: head on). Both from
 * the paths' velocities, which is where the aircraft is going (its nose
 * differs by the angle of attack). Also `cross` (degrees between the two
 * flight paths) and `ha` / `hb` (each one's compass heading, radians).
 */
export function duelSeries(trackA, trackB, step = 0.5) {
  const pa = piecesOf(trackA?.points);
  const pb = piecesOf(trackB?.points);
  if (!pa.length || !pb.length) return [];
  const from = Math.max(pa[0][0][0], pb[0][0][0]);
  const lastOf = (ps) => ps[ps.length - 1][ps[ps.length - 1].length - 1][0];
  const to = Math.min(lastOf(pa), lastOf(pb));
  const out = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
    const a = pieceAt(pa, t);
    const b = pieceAt(pb, t);
    if (!a || !b) continue;
    const los = [b.x - a.x, b.alt - a.alt, b.z - a.z]; // A → B
    const range = Math.hypot(...los);
    const va = [a.vx, a.valt, a.vz];
    const vb = [b.vx, b.valt, b.vz];
    const rel = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
    const closure = range > 1 ? (-(rel[0] * los[0] + rel[1] * los[1] + rel[2] * los[2]) / range) * 3.6 : 0;
    const back = los.map((c) => -c);
    const ata = (v, l) => angleBetween(v, l);
    // off the other's tail: the other's velocity against the line to it
    const aA = { ata: ata(va, los), aot: angleBetween(vb, los) };
    const aB = { ata: ata(vb, back), aot: angleBetween(va, back) };
    aA.lead = pursuitAngle(va, los, vb, aA.ata, aA.aot, range);
    aB.lead = pursuitAngle(vb, back, va, aB.ata, aB.aot, range);
    const on = (s) => s.ata != null && s.aot != null && s.ata < OFFENSIVE.nose && s.aot < OFFENSIVE.tail;
    const side = on(aA) ? 1 : on(aB) ? -1 : 0;
    const cross = angleBetween(va, vb);
    const ha = Math.atan2(a.vx, a.vz);
    const hb = Math.atan2(b.vx, b.vz);
    out.push({ t: Math.round(t * 100) / 100, range, closure, alt: a.alt - b.alt, a: aA, b: aB, side, cross, ha, hb });
  }
  return out;
}

/**
 * Totals over a duel series: seconds each side was offensive and neutral,
 * the closest range and when.
 */
export function duelTotals(series, step = 0.5) {
  const out = { a: 0, b: 0, neutral: 0, minRange: null, minAt: null };
  for (const s of series) {
    if (s.side === 1) out.a += step;
    else if (s.side === -1) out.b += step;
    else out.neutral += step;
    if (out.minRange == null || s.range < out.minRange) (out.minRange = s.range), (out.minAt = s.t);
  }
  return out;
}

/**
 * One side's pursuit over a duel series (`who` "a" or "b"): seconds
 * chasing in each kind, the mean closing speed (km/h) in each, and the
 * overshoots: times it sat on the other's tail (OFFENSIVE) within 1 km
 * and within 3 s flew past the other's wing line (the other's tail more
 * than 90° off), the two flying the same way (not a head-on pass).
 */
export function pursuitTotals(series, who, step = 0.5) {
  const out = { time: 0, lead: 0, pure: 0, lag: 0, closure: { lead: null, pure: null, lag: null }, overshoots: [] };
  const sum = { lead: 0, pure: 0, lag: 0 };
  const mine = who === "a" ? 1 : -1;
  let chasing = null; // when it last sat on the other's tail close in
  for (const s of series) {
    const me = s[who];
    const kind = pursuitKind(me.lead);
    if (kind) {
      out.time += step;
      out[kind] += step;
      sum[kind] += s.closure;
    }
    if (s.side === mine && s.range < 1000) chasing = s.t;
    if (chasing != null && s.t - chasing > 3) chasing = null;
    if (chasing != null && me.aot != null && me.aot > 90 && s.cross < 90 && s.range < 1000) {
      const last = out.overshoots[out.overshoots.length - 1];
      if (last == null || s.t - last > 5) out.overshoots.push(s.t);
      chasing = null;
    }
  }
  for (const k of ["lead", "pure", "lag"]) out.closure[k] = out[k] ? sum[k] / (out[k] / step) : null;
  return out;
}

/**
 * The pair a duel view starts with: the first two tracks with paths on
 * different teams (else the first two), as indexes, or null.
 */
export function duelPair(tracks = []) {
  const flying = tracks.map((t, i) => ((t.points || []).some(Boolean) ? i : -1)).filter((i) => i >= 0);
  if (flying.length < 2) return null;
  for (const i of flying) for (const j of flying) if (j > i && tracks[i].team && tracks[j].team && tracks[i].team !== tracks[j].team) return [i, j];
  return [flying[0], flying[1]];
}

// Energy: what each aircraft did with its speed and height.

const G0 = 9.81;
/**
 * An aircraft's energy and manoeuvring every `step` seconds while it flies:
 * [{ t, speed (km/h), alt (m), es (specific energy, m: height + v²/2g),
 * ps (specific excess power, m/s: how fast es changes), turn (°/s, how
 * fast the flight path turns), g (load factor) }]. Place and velocity
 * come from a straight-line fit through the raw samples within ±`w` s
 * (the samples' times jitter: two a fifth of a second apart can be a few
 * metres apart, which a curve through them turns into spikes), and
 * accelerations from the velocities ±`span` s apart.
 */
export function energySeries(track, step = 0.5, span = 1, w = 1) {
  const pieces = piecesOf(track?.points);
  const out = [];
  for (const piece of pieces) {
    const from = piece[0][0] + span;
    const to = piece[piece.length - 1][0] - span;
    if (to <= from) continue;
    const firstAt = (t) => {
      let lo = 0;
      let hi = piece.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (piece[mid][0] < t) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    // [place [x, alt, z], velocity] at t from the samples around it, or null
    const fit = (t, ww = w) => {
      const i0 = firstAt(t - ww);
      let n = 0;
      let st = 0;
      let stt = 0;
      const sp = [0, 0, 0];
      const stp = [0, 0, 0];
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = i0; i < piece.length && piece[i][0] <= t + ww; i++) {
        const p = piece[i];
        const dt = p[0] - t;
        const c = [p[1], p[3], p[2]];
        n++;
        lo = Math.min(lo, dt);
        hi = Math.max(hi, dt);
        st += dt;
        stt += dt * dt;
        for (let k = 0; k < 3; k++) (sp[k] += c[k]), (stp[k] += dt * c[k]);
      }
      const den = n * stt - st * st;
      // sparse samples (straight flight): two far enough apart will do, else look wider
      if (n < 2 || hi - lo < 0.8 || !(den > 1e-6)) return ww < 2 * w ? fit(t, 2 * w) : null;
      const v = sp.map((_, k) => (n * stp[k] - st * sp[k]) / den);
      const p = sp.map((_, k) => (sp[k] - v[k] * st) / n);
      return [p, v];
    };
    const es = ([p, v]) => p[1] + (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) / (2 * G0);
    for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
      const a = fit(t - span);
      const m = fit(t);
      const b = fit(t + span);
      if (!a || !m || !b) continue;
      const v = Math.hypot(...m[1]);
      const acc = [0, 1, 2].map((i) => (b[1][i] - a[1][i]) / (2 * span));
      const turn = v > 20 ? (angleBetween(a[1], b[1]) ?? 0) / (2 * span) : 0;
      const g = Math.hypot(acc[0], acc[1] + G0, acc[2]) / G0;
      const ps = (es(b) - es(a)) / (2 * span);
      if (g > 15 || Math.abs(ps) > 300) continue; // a jump in the path, not flying
      out.push({ t: Math.round(t * 100) / 100, speed: v * 3.6, alt: m[0][1], es: es(m), ps, turn, g });
    }
  }
  return out;
}

/** Turning faster than this (°/s) counts as turning in `energyTotals`. */
export const TURNING = 6;

/**
 * Totals over an energy series: { time, gained, lost (m of specific energy),
 * turned (degrees while turning), turnLost (energy lost while turning),
 * efficiency (degrees turned per 100 m lost while turning, null if none
 * lost), sustained (share of turning time with ps ≥ −10 m/s: turning
 * without bleeding energy), turnTime, maxG, avgSpeed, avgAlt }.
 */
export function energyTotals(series, step = 0.5) {
  const out = { time: 0, gained: 0, lost: 0, turned: 0, turnLost: 0, turnTime: 0, sustainedTime: 0, maxG: 0, avgSpeed: 0, avgAlt: 0 };
  for (const s of series) {
    out.time += step;
    const d = s.ps * step;
    if (d > 0) out.gained += d;
    else out.lost -= d;
    if (s.turn >= TURNING) {
      out.turnTime += step;
      out.turned += s.turn * step;
      if (d < 0) out.turnLost -= d;
      if (s.ps >= -10) out.sustainedTime += step;
    }
    out.maxG = Math.max(out.maxG, s.g);
    out.avgSpeed += s.speed;
    out.avgAlt += s.alt;
  }
  const n = series.length || 1;
  out.avgSpeed /= n;
  out.avgAlt /= n;
  return {
    ...out,
    efficiency: out.turnLost > 1 ? (out.turned / out.turnLost) * 100 : null,
    sustained: out.turnTime ? out.sustainedTime / out.turnTime : null,
  };
}

// Merges: where two aircraft pass each other, and what came of it.

/** Closer than this (m), flying more than 90° apart, at the closest point: a merge. */
export const MERGE_RANGE = 1000;

/** The sample of an energy series nearest `t` (within a second), or null. */
export function energyAt(series, t) {
  let lo = 0;
  let hi = series.length - 1;
  if (hi < 0) return null;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (series[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const s = Math.abs(series[hi].t - t) < Math.abs(series[lo].t - t) ? series[hi] : series[lo];
  return Math.abs(s.t - t) <= 1 ? s : null;
}

/** How far a heading turned (radians, + clockwise seen from above) from sample i to j of a duel series. */
function headingTurn(series, i, j, key) {
  let sum = 0;
  for (let k = i + 1; k <= j; k++) {
    let d = series[k][key] - series[k - 1][key];
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    sum += d;
  }
  return sum;
}

/**
 * The merges in a duel series (`duelSeries`), with the two aircraft's
 * energy series (`energySeries`, optional): [{ t, range (m), cross (°),
 * alt (m, A over B), speed: { a, b } (km/h), es: { a, b } (m, energy height
 * at the merge), kind ("one": they turned opposite ways, nose to nose;
 * "two": the same way, nose to tail; null: one of them hardly turned),
 * turn: { a, b } (° turned in the 8 s after, + right), first ("a" / "b":
 * who got on the other's tail first before the next merge, within
 * `window` s; null: nobody), after (s from the merge to that), spent:
 * { a, b } (energy height lost from the merge to then, m; + spent) }].
 */
export function duelMerges(series, energyA = [], energyB = [], window = 30) {
  const found = [];
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    if (!(s.range < MERGE_RANGE) || !(s.cross > 90)) continue;
    let min = true;
    for (let k = Math.max(0, i - 4); k <= Math.min(series.length - 1, i + 4); k++) {
      if (k !== i && Math.abs(series[k].t - s.t) <= 2.5 && series[k].range < s.range) min = false;
    }
    if (!min) continue;
    const last = found[found.length - 1];
    if (last && s.t - series[last].t < 5) {
      if (s.range < series[last].range) found[found.length - 1] = i;
      continue;
    }
    found.push(i);
  }
  return found.map((i, n) => {
    const s = series[i];
    const next = n + 1 < found.length ? series[found[n + 1]].t : Infinity;
    const end = Math.min(next, s.t + window);
    // samples after the merge, while the series runs on without a gap
    let j = i;
    while (j + 1 < series.length && series[j + 1].t <= end && series[j + 1].t - series[j].t <= 1.5) j++;
    let k8 = i;
    while (k8 < j && series[k8 + 1].t <= s.t + 8) k8++;
    const ta = (headingTurn(series, i, k8, "ha") * 180) / Math.PI;
    const tb = (headingTurn(series, i, k8, "hb") * 180) / Math.PI;
    const kind = Math.abs(ta) < 20 || Math.abs(tb) < 20 ? null : Math.sign(ta) === Math.sign(tb) ? "two" : "one";
    let first = null;
    let at = null;
    for (let k = i + 1; k <= j; k++) {
      if (series[k].side) {
        first = series[k].side === 1 ? "a" : "b";
        at = series[k].t;
        break;
      }
    }
    const upto = at ?? series[j].t;
    const ea = energyAt(energyA, s.t);
    const eb = energyAt(energyB, s.t);
    const ea2 = energyAt(energyA, upto);
    const eb2 = energyAt(energyB, upto);
    return {
      t: s.t,
      range: s.range,
      cross: s.cross,
      alt: s.alt,
      speed: { a: ea?.speed ?? null, b: eb?.speed ?? null },
      es: { a: ea?.es ?? null, b: eb?.es ?? null },
      kind,
      turn: { a: ta, b: tb },
      first,
      after: at != null ? at - s.t : null,
      spent: { a: ea && ea2 ? ea.es - ea2.es : null, b: eb && eb2 ? eb.es - eb2.es : null },
    };
  });
}

/**
 * A's angular advantage over B at a duel sample (degrees, −180 to 180):
 * + when A points at B and sits behind it, − the other way round, 0 when
 * they are even (head on, or side by side).
 */
export const angleAdvantage = (s) =>
  s.a.ata == null || s.b.ata == null || s.a.aot == null || s.b.aot == null ? null : (s.b.ata - s.a.ata + (s.b.aot - s.a.aot)) / 2;

/**
 * Energy against angles over a duel series: [{ t, de (m: A's energy height
 * minus B's), da (°, `angleAdvantage`) }] where both are known, and the
 * seconds in each quadrant: { both (A ahead on both), energy (A on energy,
 * B on angles), angles (A on angles, B on energy), none (B ahead on both),
 * even (within `evenE` m and `evenA`°) }.
 */
export function energyAngles(series, energyA = [], energyB = [], step = 0.5, evenE = 100, evenA = 15) {
  const points = [];
  const time = { both: 0, energy: 0, angles: 0, none: 0, even: 0 };
  for (const s of series) {
    const ea = energyAt(energyA, s.t);
    const eb = energyAt(energyB, s.t);
    const da = angleAdvantage(s);
    if (!ea || !eb || da == null) continue;
    const de = ea.es - eb.es;
    points.push({ t: s.t, de, da });
    if (Math.abs(de) < evenE && Math.abs(da) < evenA) time.even += step;
    else if (de >= 0) time[da >= 0 ? "both" : "energy"] += step;
    else time[da >= 0 ? "angles" : "none"] += step;
  }
  return { points, time };
}
