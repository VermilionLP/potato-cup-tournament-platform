// War Thunder replays on the page (/replay and the replays attached to a
// match): reading a .wrpl file in the browser and saying what the summary
// means. The file is never uploaded whole: the header, the mission
// settings, the results and the packets with the kills (a few KB of a file
// of several MB; the packet stream is unpacked here to find them) are what
// the server receives when a replay is attached to a match. Parsing is
// @potato-cup/shared/wrpl.js.

import {
  HEADER_SIZE, ReplayError, readReplayHeader, replayRanges, streamStart, summaryFromParts,
} from "@potato-cup/shared/wrpl.js";
import { eventsOf } from "#lib/replay-stream.js";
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
 * The kill packets of a client replay (`eventPackets`), or null when the
 * stream cannot be unpacked (the summary is shown without a timeline).
 */
async function readEvents(file, header, settings, onProgress) {
  try {
    const start = header.settingsSize > 0 ? (settings ? streamStart(header, settings) : null) : HEADER_SIZE;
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

// A fighter seen from above, metres: [right, forward] around its middle
// (the left half is mirrored); its fin and fuselage from the side: [up,
// forward]; the fuselage's cross-section (what shows from behind): [right, up].
const SIDE = [[0, 5.2], [0.55, 3], [0.95, 0.6], [0.6, -1.4], [0.25, -5], [-0.15, -5], [-0.65, -1.2], [-0.6, 2.5]];
const SECTION = Array.from({ length: 8 }, (_, i) => [0.7 * Math.cos((i * Math.PI) / 4), 0.15 + 0.7 * Math.sin((i * Math.PI) / 4)]);
const WING = [[0, 5.2], [0.7, 1.4], [5.6, -0.2], [5.6, -1.2], [0.7, -1.6], [0.45, -3.8], [2.2, -4.4], [2.2, -5], [0, -5]];
const FIN = [[0, -3], [2.1, -4.5], [2.1, -5.1], [0, -5]];

/**
 * An aircraft's outline as offsets [x, altitude, z] in metres from where it
 * is: { body (wings and tailplane), fin, side (the fuselage from the side),
 * section (its cross-section) }, from `attitude`, `size` times the real size.
 */
export function planeModel(att, size = 1) {
  const at = (right, up, fwd) => [0, 1, 2].map((i) => (att.r[i] * right + att.u[i] * up + att.f[i] * fwd) * size);
  const half = WING.map(([x, y]) => at(x, 0, y));
  const mirror = WING.slice(1, -1).reverse().map(([x, y]) => at(-x, 0, y));
  return {
    body: [...half, ...mirror],
    fin: FIN.map(([up, y]) => at(0, up, y)),
    side: SIDE.map(([up, y]) => at(0, up, y)),
    section: SECTION.map(([x, up]) => at(x, up, 0.6)),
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
