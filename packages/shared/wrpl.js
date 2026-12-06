// War Thunder replays (.wrpl): the match a replay file holds, without
// playing it back. Used by the website's replay preview (/replay, reads the
// file in the browser) and the API (replays attached to matches, server
// replays read from Gaijin's CDN).
//
// A .wrpl file is
//   - a fixed 1224-byte header: level, mission, weather, start time, limits,
//     the session id, and two sizes / offsets (below);
//   - 2 unknown bytes (10 in newer files, 2026), then the mission settings
//     as a binary BLK (`settingsSize` bytes; 0 in server replay parts);
//   - the packet stream (positions, shots, kills, chat...), zlib or, in
//     newer files, ZSTD compressed, up to `resultsOffset`: only the kills
//     are read from it (`streamEvents`, below);
//   - from `resultsOffset` to the end, the results as a binary BLK: every
//     player's name, squadron, team, kills, deaths, score and the vehicles
//     they brought (client replays) or flew / drove (server replays). Only
//     the last part of a server replay has it (`resultsOffset` 0 in others).
// So a preview needs the header, the settings and the tail of the file:
// `replayRanges(header)` says which bytes, and the browser sends only those
// (plus the few packets of the stream that hold the kills: `eventPackets`).
//
// Binary BLK (Gaijin's config format) is decoded by `decodeBlk`, written from
// the format notes of wt_blk (github.com/Warthunder-Open-Source-Foundation/
// wt_blk, MIT). Header offsets as found by github.com/llama-for3ver/
// wt_replay_decoder and checked against real client and server replays.
//
// Plain JS for both apps: Uint8Array / DataView / TextDecoder, no Buffer.
// ZSTD-compressed BLK (not seen in replays so far) needs `opts.zstd`
// (the API passes node:zlib's zstdDecompressSync); without it they fail
// with a clear error.

export const HEADER_SIZE = 1224;
const MAGIC = [0xe5, 0xac];
// Bytes between the header and the settings BLK: 2 in older files, 10 in
// newer ones (3c 00 25 00 00 00 3d 00 02 00, version 101421 and up).
const SETTINGS_GAPS = [2, 10, 0, 8];
const SETTINGS_GAP_MAX = 10;

/** Thrown for files that are not replays or cannot be read. */
export class ReplayError extends Error {
  constructor(message, code = 'BAD_REPLAY') {
    super(message);
    this.code = code;
  }
}

const utf8 = new TextDecoder('utf-8');

function bytesOf(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new ReplayError('不是二进制数据');
}

const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function cString(b, offset, max = b.length - offset) {
  const end = Math.min(b.length, offset + max);
  let z = offset;
  while (z < end && b[z] !== 0) z++;
  return utf8.decode(b.subarray(offset, z));
}

/** Whether the bytes start like a .wrpl file. */
export function isReplay(input) {
  const b = bytesOf(input);
  return b.length >= 4 && b[0] === MAGIC[0] && b[1] === MAGIC[1];
}

/**
 * The fixed header (needs the first HEADER_SIZE bytes). `sessionId` is the
 * battle's id in hex, as in server replay links; `startTime` is unix seconds.
 */
export function readReplayHeader(input) {
  const b = bytesOf(input);
  if (!isReplay(b)) throw new ReplayError('这不是战争雷霆录像文件（.wrpl）', 'NOT_REPLAY');
  if (b.length < HEADER_SIZE) throw new ReplayError('录像文件不完整', 'TRUNCATED');
  const v = viewOf(b);
  const u32 = (o) => v.getUint32(o, true);
  return {
    version: u32(4),
    level: cString(b, 8, 128),
    missionFile: cString(b, 136, 260),
    mission: cString(b, 396, 128),
    environment: cString(b, 524, 128),
    weather: cString(b, 652, 32),
    resultsOffset: u32(684),
    sessionType: u32(724),
    sessionId: v.getBigUint64(732, true).toString(16),
    settingsSize: u32(748),
    locName: cString(b, 780, 128),
    startTime: u32(908),
    timeLimit: u32(912),
    scoreLimit: u32(916),
    battleClass: cString(b, 968, 128),
    killStreaks: cString(b, 1096, 128),
  };
}

/**
 * The byte ranges a preview needs, as [start, end) pairs: the mission
 * settings (when the file has them; from the header's end, with the few
 * bytes before the BLK: `settingsBlk` finds it) and the results (to the
 * file's end, `fileSize`). A server replay part without results gives none
 * for them.
 */
export function replayRanges(header, fileSize) {
  const out = { header: [0, HEADER_SIZE], settings: null, results: null };
  if (header.settingsSize > 0) {
    out.settings = [HEADER_SIZE, HEADER_SIZE + SETTINGS_GAP_MAX + header.settingsSize];
    if (fileSize != null) out.settings[1] = Math.min(out.settings[1], fileSize);
  }
  if (header.resultsOffset > HEADER_SIZE && (fileSize == null || header.resultsOffset < fileSize)) {
    out.results = [header.resultsOffset, fileSize ?? Infinity];
  }
  return out;
}

// ---------------------------------------------------------------- BLK

function uleb(b, pos) {
  let value = 0;
  let scale = 1;
  for (let i = pos; i < b.length; i++) {
    value += (b[i] & 0x7f) * scale;
    if (!(b[i] & 0x80)) return [value, i + 1];
    scale *= 128;
    if (scale > 2 ** 49) break;
  }
  throw new ReplayError('BLK 数据损坏（变长整数）');
}

/**
 * Decodes a binary BLK (FAT, or FAT_ZSTD with `opts.zstd`) into plain
 * objects. Repeated names in a block become arrays, as BLK lists are
 * written (several `player { }` blocks → `player: [...]`). Longs outside
 * the safe integer range become strings.
 */
export function decodeBlk(input, opts = {}) {
  let b = bytesOf(input);
  const kind = b[0];
  if (kind === 0x02) {
    if (typeof opts.zstd !== 'function') throw new ReplayError('这份数据是 ZSTD 压缩的，这里不能解压', 'ZSTD');
    const len = b[1] | (b[2] << 8) | (b[3] << 16);
    b = bytesOf(opts.zstd(b.subarray(4, 4 + len))).subarray(1);
  } else if (kind === 0x01) {
    b = b.subarray(1);
  } else {
    throw new ReplayError(`不支持的 BLK 类型 ${kind}`, 'BLK_KIND');
  }

  let p = 0;
  let n;
  [n, p] = uleb(b, p);
  const namesCount = n;
  [n, p] = uleb(b, p);
  if (p + n > b.length) throw new ReplayError('BLK 数据损坏（名称表）');
  const names = utf8.decode(b.subarray(p, p + n)).split('\0').slice(0, namesCount);
  p += n;
  let blocksCount, paramsCount, dataSize;
  [blocksCount, p] = uleb(b, p);
  [paramsCount, p] = uleb(b, p);
  [dataSize, p] = uleb(b, p);
  if (p + dataSize + paramsCount * 8 > b.length) throw new ReplayError('BLK 数据损坏（字段表）');
  const data = b.subarray(p, p + dataSize);
  p += dataSize;
  const info = b.subarray(p, p + paramsCount * 8);
  p += paramsCount * 8;
  const dv = viewOf(data);
  const iv = viewOf(info);

  const need = (o, len) => {
    if (o + len > data.length) throw new ReplayError('BLK 数据损坏（越界）');
    return o;
  };
  const floats = (o, k) => Array.from({ length: k }, (_, j) => dv.getFloat32(need(o, k * 4) + j * 4, true));
  const ints = (o, k) => Array.from({ length: k }, (_, j) => dv.getInt32(need(o, k * 4) + j * 4, true));

  function param(i) {
    const o = i * 8;
    const nameId = info[o] | (info[o + 1] << 8) | (info[o + 2] << 16);
    const type = info[o + 3];
    const raw = iv.getUint32(o + 4, true);
    let value;
    switch (type) {
      case 0x01: value = raw >>> 31 ? names[raw & 0x7fffffff] ?? '' : cString(data, need(raw, 0)); break;
      case 0x02: value = iv.getInt32(o + 4, true); break;
      case 0x03: value = iv.getFloat32(o + 4, true); break;
      case 0x04: value = floats(raw, 2); break;
      case 0x05: value = floats(raw, 3); break;
      case 0x06: value = floats(raw, 4); break;
      case 0x07: value = ints(raw, 2); break;
      case 0x08: value = ints(raw, 3); break;
      case 0x09: value = raw !== 0; break;
      case 0x0a: value = [info[o + 6], info[o + 5], info[o + 4], info[o + 7]]; break;
      case 0x0b: value = floats(raw, 12); break;
      case 0x0c: {
        const big = dv.getBigInt64(need(raw, 8), true);
        const num = Number(big);
        value = Number.isSafeInteger(num) ? num : big.toString();
        break;
      }
      default: throw new ReplayError(`未知的 BLK 字段类型 ${type}`);
    }
    return [names[nameId] ?? `#${nameId}`, value];
  }

  const blocks = [];
  let field = 0;
  for (let k = 0; k < blocksCount; k++) {
    let nameId, fieldCount, childCount, first = 0;
    [nameId, p] = uleb(b, p);
    [fieldCount, p] = uleb(b, p);
    [childCount, p] = uleb(b, p);
    if (childCount > 0) [first, p] = uleb(b, p);
    if (field + fieldCount > paramsCount || first + childCount > blocksCount) throw new ReplayError('BLK 数据损坏（结构）');
    const fields = [];
    for (let j = 0; j < fieldCount; j++) fields.push(param(field++));
    blocks.push({ name: nameId === 0 ? 'root' : names[nameId - 1], fields, first, childCount });
  }
  if (!blocks.length) return {};

  const lists = new WeakSet();
  const put = (obj, key, value) => {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) obj[key] = value;
    else if (lists.has(obj[key])) obj[key].push(value);
    else {
      obj[key] = [obj[key], value];
      lists.add(obj[key]);
    }
  };
  const build = (blk, depth) => {
    if (depth > 64) throw new ReplayError('BLK 数据损坏（嵌套过深）');
    const out = {};
    for (const [key, value] of blk.fields) put(out, key, value);
    for (let c = blk.first; c < blk.first + blk.childCount; c++) put(out, blocks[c].name, build(blocks[c], depth + 1));
    return out;
  };
  return build(blocks[0], 0);
}

// ------------------------------------------------------------ summary

/** BLK writes some lists as { __array: true, array0: …, array1: … }. */
function listOf(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'object' && value.__array) {
    return Object.keys(value)
      .filter((k) => /^array\d+$/.test(k))
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
      .map((k) => value[k]);
  }
  if (typeof value === 'object') return Object.values(value);
  return [value];
}

const int = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);

const COUNTRIES = {
  country_usa: 'usa', country_germany: 'germany', country_ussr: 'ussr', country_britain: 'britain', country_japan: 'japan',
  country_china: 'china', country_italy: 'italy', country_france: 'france', country_sweden: 'sweden', country_israel: 'israel',
};

/** The player rows of the results BLK, with what the info blocks add. */
function playersOf(results) {
  const infos = new Map();
  for (const info of listOf(results?.uiScriptsData?.playersInfo)) {
    if (info && info.id != null) infos.set(String(info.id), info);
  }
  const matching = results?.matchingInfo && typeof results.matchingInfo === 'object' ? results.matchingInfo : {};
  const out = [];
  for (const row of listOf(results?.player)) {
    const id = String(row?.userId ?? '');
    if (!row || !id || id === '-1' || !row.name) continue;
    const info = infos.get(id);
    const team = int(row.team || info?.team);
    // Vehicles: the lineup (client replays: every slot with its class;
    // server replays' matchingInfo: fewer details). `main` marks the one
    // that sets the player's battle rating (BLK's rankUnused = false),
    // listed first.
    const seen = new Set();
    const vehicles = [];
    for (const craft of listOf(info?.crafts_info ?? matching[id]?.crafts_info)) {
      const unit = String(craft?.name || '');
      if (!unit || seen.has(unit)) continue;
      seen.add(unit);
      vehicles.push({ unit, type: craft.type ? String(craft.type) : null, main: craft.rankUnused === false });
    }
    for (const unit of listOf(info?.crafts)) {
      if (typeof unit === 'string' && unit && !seen.has(unit)) {
        seen.add(unit);
        vehicles.push({ unit, type: null, main: false });
      }
    }
    out.push({
      id,
      name: String(row.name),
      clan: String(row.clanTag || info?.clanTag || ''),
      team,
      squad: int(row.squadId),
      country: COUNTRIES[info?.country] || null,
      platform: info?.platform ? String(info.platform) : null,
      airKills: int(row.kills),
      groundKills: int(row.groundKills),
      navalKills: int(row.navalKills),
      aiKills: int(row.aiKills) + int(row.aiGroundKills) + int(row.aiNavalKills),
      teamKills: int(row.teamKills),
      assists: int(row.assists),
      deaths: int(row.deaths),
      captures: int(row.captureZone),
      score: int(row.score),
      vehicles: vehicles.sort((a, b) => Number(b.main) - Number(a.main)),
    });
  }
  return out;
}

const SUM_KEYS = ['airKills', 'groundKills', 'navalKills', 'aiKills', 'assists', 'deaths', 'score'];

/**
 * What a replay shows, from its header and (when present) settings and
 * results BLK, already decoded:
 *   { kind, sessionId, startTime, level, mission, missionFile, locName,
 *     battleClass, environment, weather, timeLimit, scoreLimit,
 *     duration, hasResults, author, status, outcome, winner,
 *     teams: [{ team, players, totals }] }
 * `kind` is 'client' (saved by a player's game) or 'server'. `status` is
 * the raw result: in a client replay it is the recording player's
 * ("success" = won, "fail" = lost, "left"), so `winner` is their team or
 * the other one; a server replay's status says nothing about who won, so
 * `winner` is null there.
 */
export function replaySummary(header, settings = null, results = null) {
  const players = results ? playersOf(results) : [];
  const author = results?.authorUserId != null && String(results.authorUserId) !== '-1'
    ? { id: String(results.authorUserId), name: String(results.author || '') }
    : null;
  const kind = author || header.settingsSize > 0 ? 'client' : 'server';
  const status = results?.status ? String(results.status) : null;

  const teamNumbers = [...new Set(players.map((p) => p.team))].sort((a, b) => (a || 99) - (b || 99));
  const teams = teamNumbers.map((team) => {
    const list = players.filter((p) => p.team === team).sort((a, b) => b.score - a.score);
    const totals = Object.fromEntries(SUM_KEYS.map((k) => [k, list.reduce((s, p) => s + p[k], 0)]));
    totals.kills = totals.airKills + totals.groundKills + totals.navalKills;
    return { team, players: list, totals };
  });

  let outcome = null;
  let winner = null;
  const authorTeam = author ? players.find((p) => p.id === author.id)?.team : null;
  if (kind === 'client' && status) {
    outcome = status === 'success' ? 'win' : status === 'fail' ? 'loss' : status === 'left' ? 'left' : null;
    const others = teamNumbers.filter((t) => t > 0 && t !== authorTeam);
    if (authorTeam && outcome === 'win') winner = authorTeam;
    if (authorTeam && outcome === 'loss' && others.length === 1) winner = others[0];
  }

  return {
    kind,
    version: header.version,
    sessionId: header.sessionId,
    startTime: header.startTime || null,
    level: levelName(header.level),
    mission: header.mission || settings?.locName || '',
    missionFile: header.missionFile,
    locName: header.locName,
    battleClass: header.battleClass,
    gameType: settings?.type ? String(settings.type) : null,
    environment: header.environment || settings?.environment || '',
    weather: header.weather || settings?.weather || '',
    timeLimit: header.timeLimit || null,
    scoreLimit: header.scoreLimit || null,
    duration: results?.timePlayed != null ? Math.round(Number(results.timePlayed)) : null,
    hasResults: Boolean(results),
    author: author ? { ...author, team: authorTeam ?? null } : null,
    status,
    outcome,
    winner,
    teams,
  };
}

/** "levels/avg_egypt_sinai.bin" → "avg_egypt_sinai". */
export function levelName(path) {
  return String(path || '').replace(/^.*\//, '').replace(/\.bin$/i, '');
}

/**
 * Reads a whole replay file, or a buffer made of the parts it needs (the
 * header, settings and results at their own offsets: `fromRanges`).
 */
export function parseReplay(input, opts = {}) {
  const b = bytesOf(input);
  const header = readReplayHeader(b);
  const ranges = replayRanges(header, b.length);
  return summaryFromParts(header, {
    settings: ranges.settings ? b.subarray(...ranges.settings) : null,
    results: ranges.results ? b.subarray(ranges.results[0]) : null,
  }, opts);
}

/**
 * The summary from the header and the raw settings / results bytes (as cut
 * out by `replayRanges`). Settings that cannot be read are left out (the
 * results matter more); results that cannot be read are an error.
 */
export function summaryFromParts(header, { settings = null, results = null, events = null } = {}, opts = {}) {
  const settingsBlk = settings?.length ? settingsBlk_(settings, header.settingsSize, opts)?.blk ?? null : null;
  const resultsBlk = results?.length ? decodeBlk(results, opts) : null;
  const summary = replaySummary(header, settingsBlk, resultsBlk);
  if (events?.length) {
    try {
      const found = streamEvents(events);
      if (found.kills.length || found.flight.length) addKills(summary, found);
    } catch {
      // a timeline that cannot be read is left out
    }
  }
  return summary;
}

/**
 * Where the settings BLK starts in `bytes` (cut from the header's end, as
 * `replayRanges` does, or from the BLK itself as older pages sent it):
 * { blk, start } with `start` relative to those bytes, or null.
 */
function settingsBlk_(bytes, size, opts) {
  const b = bytesOf(bytes);
  for (const start of SETTINGS_GAPS) {
    if (b[start] !== 0x01 && b[start] !== 0x02) continue;
    try {
      return { blk: decodeBlk(b.subarray(start, size ? start + size : b.length), opts), start };
    } catch {
      // not here
    }
  }
  return null;
}

/**
 * Where the packet stream starts in the file, from the bytes after the
 * header (at least `settingsSize` + 10 of them, as `replayRanges` cuts the
 * settings), or null when the settings cannot be found.
 */
export function streamStart(header, afterHeader, opts = {}) {
  if (!(header.settingsSize > 0)) return HEADER_SIZE;
  const found = settingsBlk_(afterHeader, header.settingsSize, opts);
  return found ? HEADER_SIZE + found.start + header.settingsSize : null;
}

/**
 * A server replay's session id from what people paste: the hex id
 * ("4a65b2a003348be"), a decimal id, or a link with either (warthunder.com
 * replay pages, the CDN's /0<hex>/0000.wrpl). Lower-case hex, or null.
 */
export function serverReplayId(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const cdn = s.match(/\/0?([0-9a-f]{8,16})\/\d{4}\.wrpl/i);
  if (cdn) return cdn[1].toLowerCase().replace(/^0+/, '');
  const param = s.match(/[?&#](?:id|replay|session)=([0-9a-fx]+)/i);
  const raw = param ? param[1] : s.replace(/^.*\/(?:replay|replays)\/?/i, '').replace(/[/?#].*$/, '');
  if (/^\d{15,20}$/.test(raw)) {
    try {
      return BigInt(raw).toString(16);
    } catch {
      return null;
    }
  }
  const hex = raw.replace(/^0x/i, '');
  if (/^[0-9a-f]{8,16}$/i.test(hex) && /[a-f]/i.test(hex)) return hex.toLowerCase().replace(/^0+/, '');
  return null;
}

/** Url of a server replay part on Gaijin's CDN (part 0, 1, ...). */
export function serverReplayUrl(id, part, base = 'https://wt-replays-cdnnow.cdn.gaijin.net') {
  return `${String(base).replace(/\/+$/, '')}/0${id}/${String(part).padStart(4, '0')}.wrpl`;
}

// ------------------------------------------------- server replay parts
//
// A server replay comes in parts (0000.wrpl, 0001.wrpl...), each a whole
// .wrpl file: its own header, an empty settings BLK and a piece of the
// packet stream (compressed on its own); only the last part has results.
// One file of the whole battle is part 0's header and settings, every
// part's stream unpacked and put end to end, packed again as one stream
// (ZSTD frames could be put end to end as they are, but some decoders stop
// after the first frame), and the last part's results, with
// `resultsOffset` set again. The caller unpacks and packs (browsers and
// Node do it differently): `replayPart` says where things are,
// `orderReplayParts` puts parts in order, `joinReplayParts` builds the file.

/** Bytes of a part's start `replayPart` needs, past the header and settings. */
export const PART_PROBE = 20;
const OFF_PART = 740; // the part's number (wrpl-inspector's ReplayPartNumber)

/**
 * Where a replay file's packet stream and results are, from its first
 * HEADER_SIZE + settingsSize + PART_PROBE bytes and its size: { header,
 * part, streamStart, streamEnd, compression, resultsStart (null without
 * results) }. The stream is found by its compression's magic bytes, as the
 * gap after the header changes between versions.
 */
export function replayPart(head, fileSize) {
  const b = bytesOf(head);
  const header = readReplayHeader(b);
  const resultsStart = header.resultsOffset > HEADER_SIZE && header.resultsOffset < fileSize ? header.resultsOffset : null;
  const streamEnd = resultsStart ?? fileSize;
  const from = HEADER_SIZE + header.settingsSize;
  for (let p = from; p <= from + PART_PROBE - 4 && p + 4 <= Math.min(b.length, streamEnd); p++) {
    const compression = streamCompression(b.subarray(p, p + 4));
    if (compression === 'zstd' || (compression === 'zlib' && ((b[p] << 8) | b[p + 1]) % 31 === 0)) {
      return { header, part: b[OFF_PART], streamStart: p, streamEnd, compression, resultsStart };
    }
  }
  throw new ReplayError('录像分段里找不到数据包流，文件可能不完整', 'TRUNCATED');
}

/**
 * Parts ({ name, info: replayPart(...) }) in order: by the number in their
 * file names (0000.wrpl...) when each has its own, else by the part number
 * in the header. { parts, warnings } with warnings in words (a missing
 * part, no results at the end); parts of different battles throw.
 */
export function orderReplayParts(list) {
  const sessions = [...new Set(list.map((p) => p.info.header.sessionId))];
  if (sessions.length > 1) throw new ReplayError(`这些分段来自不同的场次：${sessions.join('、')}`, 'MIXED_PARTS');
  if (!list.length) throw new ReplayError('没有录像分段', 'NO_PARTS');
  const warnings = [];
  const numOf = (name) => {
    const m = String(name || '').replace(/\.wrpl$/i, '').match(/(\d+)\D*$/);
    return m ? Number(m[1]) : null;
  };
  const nums = list.map((p) => numOf(p.name));
  const byName = nums.every((n) => n != null) && new Set(nums).size === nums.length;
  const parts = list.map((p, i) => ({ ...p, num: byName ? nums[i] : p.info.part }));
  parts.sort((a, b) => a.num - b.num);
  if (!byName) warnings.push('文件名里没有各自的编号，按文件头里的分段号排序');
  else {
    const gaps = [];
    if (parts[0].num > 1) gaps.push(`从 ${parts[0].num} 开始`);
    for (let i = 1; i < parts.length; i++) if (parts[i].num !== parts[i - 1].num + 1) gaps.push(`${parts[i - 1].num}→${parts[i].num}`);
    if (gaps.length) warnings.push(`分段编号不连续（${gaps.join('，')}），可能少了分段`);
  }
  const last = parts[parts.length - 1];
  if (last.info.resultsStart == null) warnings.push(`最后一段 ${last.name || '?'} 没有结算数据，可能不是录像的最后一段`);
  return { parts, warnings };
}

/**
 * One replay file from part 0's bytes up to its stream (`head`, header and
 * settings), the whole stream packed again (`stream`) and the last part's
 * results (or null).
 */
export function joinReplayParts(head, stream, results = null) {
  const h = bytesOf(head);
  const s = bytesOf(stream);
  const r = results ? bytesOf(results) : new Uint8Array(0);
  const out = new Uint8Array(h.length + s.length + r.length);
  out.set(h);
  out.set(s, h.length);
  out.set(r, h.length + s.length);
  viewOf(out).setUint32(684, r.length ? h.length + s.length : 0, true);
  return out;
}

// ------------------------------------------------------- packet stream
//
// The stream between the settings and the results, once decompressed
// (`streamCompression` says how: the caller decompresses, as browsers and
// Node do it differently), is a list of packets:
//   - the size, big-endian with its length in the first byte's high bits
//     (1xxxxxxx: 1 byte, 01: 2, 001: 3, 0001: 4, 0000 0000: a u32 after);
//   - a byte with the packet type; with 0x10 set the time is the previous
//     packet's, otherwise a byte (0) and a u32 time in ms follow (read
//     here together as a u32 in 1/256 ms, the extra byte as the lowest);
//   - the data. Type 4 packets are game events, named by their first 4
//     bytes; type 2 packets are the aircraft's flight state, 4 a second
//     (`readFlight`). Kills were worked out from a real 2026 client
//     replay; the flight state follows FMSync in LivingTheDagor's
//     WrplReplayParser (github.com/LivingTheDagor/WrplReplayParser,
//     BSD-3-Clause).
//
// A kill (00 02 58 58):
//   [4..9] ?  [10] killer's team + 1  [12..13] ?  [14] length + killer's
//   vehicle  then u16 killer slot, u16 victim slot (ff ff: none, e.g. a
//   crash), 4 bytes, and the weapon as a length + name written one bit off
//   the byte grid.
// A hit (UnitHitEffects, message f0e9 in WrplReplayParser's names): 00,
//   then ff 07 and a compressed id (the hit object), e9 f0, and a payload
//   that starts ?? ?? 02 9b 02 and the hit aircraft's slot. One per hit
//   effect: a shell that lands, not every bullet.
// Slots are not players' ids: the killer's id is in the reward packet that
// follows the kill (00 02 58 2d, two bits off the grid), which is how
// `addKills` names them. The same slots number the aircraft in the flight
// state packets.

const PKT_FLIGHT = 2;
const PKT_MPI = 4;
// Not in replays: what `eventPackets` writes for the flight state it read,
// each aircraft as u16 slot (top bit: ammunition follows), f32 x, altitude,
// z, then (when it changed) u8 guns and u16 rounds per gun.
const PKT_TRACK = 0x60;
// The same with a byte after the position: flaps (top 4 bits) and airbrake
// (bottom 4 bits), 0–15 each.
const PKT_TRACK2 = 0x61;
// The same with a u32 after that byte: which way the aircraft points, as
// in the replay (pack_euler).
const PKT_TRACK3 = 0x63;
// Missiles, rockets, bombs and torpedoes in flight (see `readWeapons`), one
// packet a weapon: u32 id, u8 kind (0 rocket / missile, 1 bomb, 2 torpedo),
// u16 points, then per point u16 hundredths of a second after the packet's
// time and f32 x, altitude, z.
const PKT_WEAPON = 0x62;
// The same with 3 bytes after the kind: which entity it was made as (see
// `ecsWeapon`; 0 0 0 when not known).
const PKT_WEAPON2 = 0x65;
const PKT_ECS = 6;
const SIG_KILL = 0x00025858;
const SIG_AWARD = 0x0002582d;
const MAX_HIT_BYTES = 16; // what is kept of a hit packet
const AWARD_WINDOW = 1.5; // seconds after a kill its reward can come
const MAX_EVENT_BYTES = 256 * 1024;
const MAX_FLIGHT_BYTES = 1536 * 1024;
const MAX_WEAPON_BYTES = 512 * 1024;
const WEAPON_STEP = 0.25; // seconds between kept weapon samples (they come about 50 a second)
export const MAX_EVENTS_SIZE = MAX_EVENT_BYTES + MAX_FLIGHT_BYTES + MAX_WEAPON_BYTES + 256 * 1024 + 64 * 1024; // 256 KB: the cameras

/** How a packet stream is compressed: 'zstd', 'zlib' or null (unknown). */
export function streamCompression(input) {
  const b = bytesOf(input);
  if (b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) return 'zstd';
  if (b[0] === 0x78) return 'zlib';
  return null;
}

/** Calls fn({ type, time (seconds), data }) for each packet of a decompressed stream. */
export function readPackets(input, fn, onProgress = null) {
  const b = bytesOf(input);
  const v = viewOf(b);
  let p = 0;
  let ts = 0;
  let told = 0;
  while (p < b.length) {
    if (onProgress && p - told >= 1 << 20) onProgress((told = p) / b.length);
    const c = b[p];
    let size, n;
    if (c & 0x80) {
      if (c & 0x40) break;
      [size, n] = [c & 0x7f, 1];
    } else if (c & 0x40) [size, n] = [((c << 8) | b[p + 1]) ^ 0x4000, 2];
    else if (c & 0x20) [size, n] = [((c << 16) | (b[p + 1] << 8) | b[p + 2]) ^ 0x200000, 3];
    else if (c & 0x10) [size, n] = [(((c << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) ^ 0x10000000) >>> 0, 4];
    else if (p + 5 <= b.length) [size, n] = [v.getUint32(p + 1, true), 5];
    else break;
    p += n;
    const end = p + size;
    if (size < 1 || end > b.length) break;
    let q = p;
    let type = b[q++];
    if (type & 0x10) type ^= 0x10;
    else {
      if (q + 4 > end) break;
      ts = v.getUint32(q, true);
      q += 4;
    }
    fn({ type, time: ts / 256000, data: b.subarray(q, end) });
    p = end;
  }
}

const sigOf = (data) => (data.length >= 4 ? viewOf(data).getUint32(0, false) : -1);

/** Where a hit packet's payload starts, or -1 when the packet is not one. */
function hitStart(d) {
  if (d.length < 10 || d[0] !== 0 || d[1] !== 0xff || d[2] !== 0x07) return -1;
  for (let i = 3; i < 9 && i + 8 <= d.length; i++) {
    if (d[i] === 0xe9 && d[i + 1] === 0xf0 && d[i + 4] === 0x02 && d[i + 5] === 0x9b && d[i + 6] === 0x02) return i + 2;
  }
  return -1;
}

function vlqBytes(n) {
  if (n < 0x40) return [0x80 | n];
  if (n < 0x4000) return [0x40 | (n >> 8), n & 0xff];
  if (n < 0x200000) return [0x20 | (n >> 16), (n >> 8) & 0xff, n & 0xff];
  if (n < 0x10000000) return [0x10 | (n >>> 24), (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  return [0, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24];
}

/** Packets ({ type, time, data }) written back as a stream, each with its time. */
export function writePackets(list) {
  const chunks = [];
  let total = 0;
  for (const { type, time, data } of list) {
    const size = vlqBytes(1 + 4 + data.length);
    const head = new Uint8Array(size.length + 5);
    head.set(size);
    head[size.length] = type & 0xef;
    viewOf(head).setUint32(size.length + 1, Math.round(time * 256000) >>> 0, true);
    chunks.push(head, data);
    total += head.length + data.length;
  }
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/** The aircraft of a flight packet as a PKT_TRACK2 packet's data; `sent` holds each slot's last ammunition. */
function trackData(aircraft, sent) {
  const out = [];
  const f = new DataView(new ArrayBuffer(4));
  const f32 = (v) => {
    f.setFloat32(0, v, true);
    out.push(f.getUint8(0), f.getUint8(1), f.getUint8(2), f.getUint8(3));
  };
  for (const a of aircraft) {
    const ammo = (a.ammo || []).slice(0, 255).map((n) => Math.max(0, Math.min(0xffff, n)));
    const last = sent.get(a.slot);
    const changed = ammo.length > 0 && (!last || last.length !== ammo.length || ammo.some((n, i) => n !== last[i]));
    const slot = (a.slot & 0x7fff) | (changed ? 0x8000 : 0);
    out.push(slot & 0xff, slot >> 8);
    for (const v of a.pos) f32(v);
    out.push(((a.flaps & 15) << 4) | (a.airbrake & 15));
    const e = (a.euler || 0) >>> 0;
    out.push(e & 0xff, (e >>> 8) & 0xff, (e >>> 16) & 0xff, e >>> 24);
    if (changed) {
      out.push(ammo.length);
      for (const n of ammo) out.push(n & 0xff, n >> 8);
      sent.set(a.slot, ammo);
    }
  }
  return Uint8Array.from(out);
}

/** A PKT_TRACK(2, 3) packet's aircraft ({ slot, pos, ammo, flaps?, airbrake?, euler? }); `last` carries each slot's ammunition. */
function readTrack(data, last, controls = false, euler = false) {
  const v = viewOf(data);
  const out = [];
  let p = 0;
  const size = euler ? 19 : controls ? 15 : 14;
  while (p + size <= data.length) {
    const head = v.getUint16(p, true);
    const slot = head & 0x7fff;
    const pos = [v.getFloat32(p + 2, true), v.getFloat32(p + 6, true), v.getFloat32(p + 10, true)];
    const c = controls || euler ? data[p + 14] : null;
    const e = euler ? v.getUint32(p + 15, true) : null;
    p += size;
    if (head & 0x8000) {
      const n = data[p++];
      if (p + n * 2 > data.length) break;
      const ammo = [];
      for (let i = 0; i < n; i++) ammo.push(v.getUint16(p + i * 2, true));
      p += n * 2;
      last.set(slot, ammo);
    }
    const a = { slot, pos, ammo: last.get(slot) || [] };
    if (c != null) Object.assign(a, { flaps: c >> 4, airbrake: c & 15 });
    if (e != null) a.euler = e;
    out.push(a);
  }
  return out;
}

/**
 * The packets a timeline and the flight paths need out of a whole
 * decompressed stream (a few hundred KB at most of several MB): the kills,
 * the rewards just after them, the hits, and the aircraft's flight state
 * read here and written compactly (PKT_TRACK) at the replay's 4 a second,
 * or fewer when that would not fit, as a small stream of their own (what
 * the browser sends; `streamEvents` reads it).
 */
export function eventPackets(stream, onProgress = null) {
  const kills = [];
  const awards = [];
  const hits = [];
  const flight = [];
  const weapons = new Map(); // id → { kind, pts: [[t, x, alt, z]] }
  const camera = [];
  const made = []; // [time, entity] of weapons made (type 6 packets)
  const tell = (f) => onProgress?.(f);
  readPackets(stream, (pk) => {
    if (pk.type === PKT_FLIGHT) flight.push(pk);
    if (pk.type === PKT_ECS) {
      const e = ecsWeapon(pk.data);
      if (e) made.push([pk.time, e]);
      return;
    }
    if (pk.type !== PKT_MPI) return;
    const view = readCamera(pk.data);
    if (view) {
      camera.push({ time: pk.time, ...view });
      return;
    }
    const sig = sigOf(pk.data);
    const list = sig === SIG_KILL || sig === SIG_AWARD ? null : readWeapons(pk.data);
    if (list) {
      for (const w of list) {
        const e = weapons.get(w.id) || { kind: w.kind, pts: [] };
        weapons.set(w.id, e);
        const last = e.pts[e.pts.length - 1];
        if (!last || pk.time >= last[0] + WEAPON_STEP - 1e-6) e.pts.push([pk.time, ...w.pos]);
      }
      return;
    }
    if (sig === SIG_KILL) kills.push(pk);
    else if (sig === SIG_AWARD) awards.push(pk);
    else {
      const p = hitStart(pk.data);
      if (p >= 0) hits.push({ ...pk, data: pk.data.subarray(0, Math.min(pk.data.length, p + MAX_HIT_BYTES)) });
    }
  }, (f) => tell(f * 0.7));
  tell(0.7);
  const near = awards.filter((a) => kills.some((k) => a.time >= k.time - 0.3 && a.time <= k.time + AWARD_WINDOW));
  let size = 0;
  const fits = (pk) => (size += pk.data.length + 10) <= MAX_EVENT_BYTES;
  const kept = [...kills, ...near].sort((a, b) => a.time - b.time).filter(fits);
  kept.push(...hits.filter(fits));
  const read = [];
  const readFlightPacket = flightReader();
  for (let i = 0; i < flight.length; i++) {
    const pk = flight[i];
    if (i % 2000 === 0) tell(0.7 + (i / flight.length) * 0.2);
    try {
      const aircraft = readFlightPacket(pk.data);
      if (aircraft.length) read.push({ time: pk.time, aircraft });
    } catch {
      // a flight packet laid out differently: skipped
    }
  }
  if (read.length) {
    // about 19 bytes an aircraft (+ its ammunition when it changes) + 10 a packet
    const total = read.reduce((n, r) => n + r.aircraft.length * 20 + 10, 0);
    const span = Math.max(1, read[read.length - 1].time - read[0].time);
    // seconds between kept samples: as often as they come, or less when all would not fit
    const step = total <= MAX_FLIGHT_BYTES ? 0 : Math.ceil((total / MAX_FLIGHT_BYTES) * (span / read.length) * 20) / 20;
    const sent = new Map();
    let next = -Infinity;
    let used = 0;
    for (const r of read) {
      if (r.time + 1e-6 < next) continue;
      const data = trackData(r.aircraft, sent);
      if ((used += data.length + 10) > MAX_FLIGHT_BYTES) break;
      kept.push({ type: PKT_TRACK3, time: r.time, data });
      next = r.time + step;
    }
  }
  let room = MAX_WEAPON_BYTES;
  for (const [id, w] of [...weapons].sort((a, b) => a[1].pts[0][0] - b[1].pts[0][0])) {
    if (w.pts.length < 2) continue; // seen once: nothing to draw
    const data = weaponData(id, w, madeAs(made, w.pts[0][0]));
    if ((room -= data.length + 10) < 0) break;
    kept.push({ type: PKT_WEAPON2, time: w.pts[0][0], data });
  }
  tell(0.9);
  const looked = cameraOf(camera, read.flatMap((r) => r.aircraft.map((a) => ({ time: r.time, slot: a.slot, euler: a.euler }))));
  for (const c of looked) kept.push({ type: PKT_CAMERA, time: c.views[0][0], data: cameraData(c, Math.floor(MAX_CAMERA_BYTES / looked.length)) });
  return writePackets(kept.sort((a, b) => a.time - b.time));
}

/** The bytes of `b` from `start`, moved `bits` bits to the left. */
function shiftBits(b, start, bits) {
  const out = new Uint8Array(Math.max(0, b.length - start - 1));
  for (let i = 0; i < out.length; i++) out[i] = ((b[start + i] << bits) | (b[start + i + 1] >> (8 - bits))) & 0xff;
  return out;
}

const NAME_CHAR = (c) => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f || (c >= 0x41 && c <= 0x5a);

/** The first length-prefixed identifier ("us_aim_120a") in the bytes, or "". */
function firstName(b, from = 0, to = 12) {
  for (let i = from; i < Math.min(to, b.length); i++) {
    const len = b[i];
    if (len < 2 || len > 64 || i + 1 + len > b.length) continue;
    let ok = true;
    for (let j = i + 1; j <= i + len && ok; j++) ok = NAME_CHAR(b[j]);
    if (ok) return utf8.decode(b.subarray(i + 1, i + 1 + len));
  }
  return '';
}

/** A kill packet → { time, killer, victim (slots, null for none), team, vehicle, weapon } or null. */
function readKill({ time, data }) {
  const d = data;
  if (d.length < 20) return null;
  const v = viewOf(d);
  // the vehicle's name (length + name) is at 14 after a 3-byte compressed id
  // (fe ff 07); older replays (2025, version 101301) have a 2-byte one
  // (fe 3f), so it is one byte earlier there: found by its look
  let at = -1;
  for (const o of [14, 13, 15, 12, 16]) {
    const n = d[o];
    if (n >= 2 && n <= 64 && o + 1 + n + 8 <= d.length && /^[\w-]+$/.test(utf8.decode(d.subarray(o + 1, o + 1 + n)))) {
      at = o;
      break;
    }
  }
  if (at < 0) return null;
  const len = d[at];
  let p = at + 1 + len;
  const vehicle = utf8.decode(d.subarray(at + 1, p));
  const slot = (o) => {
    const s = v.getUint16(o, true);
    return s === 0xffff ? null : s;
  };
  const killer = slot(p);
  const victim = slot(p + 2);
  p += 8;
  let weapon = firstName(shiftBits(d, p, 1));
  for (let bits = 2; !weapon && bits < 8; bits++) weapon = firstName(shiftBits(d, p, bits));
  return { time: Math.round(time * 100) / 100, killer, victim, team: d[at - 4] ? d[at - 4] - 1 : null, vehicle, weapon: weapon || null };
}

/**
 * The kills, hits and flight paths in a (decompressed) stream, or in what
 * `eventPackets` kept of one: { kills: [{ time (s), killer, victim, team,
 * vehicle, weapon }], awards: [{ time, data }], hits: [{ time, victim }],
 * weapons: [{ id, kind, pts: [[t, x, altitude, z]] }] (missiles, rockets,
 * bombs, torpedoes in flight), cameras: [{ slot, own, views }] (see `cameraOf`), flight: [{ time, slot, pos: [x, altitude, z], ammo: [rounds per gun],
 * flaps, airbrake (0–15) }] } with players as slots (see `addKills`).
 */
export function streamEvents(stream) {
  const kills = [];
  const awards = [];
  const hits = [];
  const flight = [];
  const weapons = [];
  const ammo = new Map();
  const views = [];
  const cameras = [];
  const readFlightPacket = flightReader();
  readPackets(stream, (pk) => {
    if (pk.type === PKT_CAMERA) {
      const c = readCameraData(pk.data);
      if (c) cameras.push(c);
      return;
    }
    if (pk.type === PKT_WEAPON || pk.type === PKT_WEAPON2) {
      const w = readWeaponData(pk);
      if (w) weapons.push(w);
      return;
    }
    if (pk.type === PKT_TRACK || pk.type === PKT_TRACK2 || pk.type === PKT_TRACK3) {
      for (const a of readTrack(pk.data, ammo, pk.type === PKT_TRACK2, pk.type === PKT_TRACK3)) flight.push({ time: pk.time, ...a });
      return;
    }
    if (pk.type === PKT_FLIGHT) {
      try {
        for (const a of readFlightPacket(pk.data)) flight.push({ time: pk.time, ...a });
      } catch {
        // a flight packet laid out differently: skipped
      }
      return;
    }
    if (pk.type !== PKT_MPI) return;
    const view = readCamera(pk.data);
    if (view) {
      views.push({ time: pk.time, ...view });
      return;
    }
    const sig = sigOf(pk.data);
    if (sig === SIG_KILL) {
      const k = readKill(pk);
      if (k) kills.push(k);
    } else if (sig === SIG_AWARD) awards.push(pk);
    else {
      const p = hitStart(pk.data);
      if (p >= 0 && p + 6 <= pk.data.length) hits.push({ time: Math.round(pk.time * 100) / 100, victim: pk.data[p + 5] });
    }
  });
  return { kills, awards, hits, flight, weapons, cameras: cameras.length ? cameras : cameraOf(views, flight) };
}

/** Whether `b` holds the u32 `id` at any bit offset. */
function holdsId(b, id) {
  const want = [id & 0xff, (id >>> 8) & 0xff, (id >>> 16) & 0xff, id >>> 24];
  for (let bits = 0; bits < 8; bits++) {
    const s = bits ? shiftBits(b, 0, bits) : b;
    outer: for (let i = 0; i + 4 <= s.length; i++) {
      for (let j = 0; j < 4; j++) if (s[i + j] !== want[j]) continue outer;
      return true;
    }
  }
  return false;
}

/**
 * Puts the kills on a summary: `summary.kills` = [{ time, killer, victim,
 * vehicle, weapon }] with killer / victim as { id, name, team } (null when
 * there was none or the slot could not be named: then { slot, team }),
 * and the flight paths: `summary.tracks` = [{ id, name, team (or slot),
 * points: [[t, x, z, altitude] | null between pieces], attitude: [[t,
 * heading, pitch, bank]], shots, rounds / stores ({ load, left: [[t, n]] }:
 * gun rounds, and missiles / bombs / rockets, left; see `loadsOf`), firing:
 * [[from, to]], controls, hitsTaken, camera ([[t, heading, pitch,
 * bank]] the way their camera looked: the recorder's, or everyone's in a
 * spectator's replay, see `cameraOf`) }], and `summary.weapons` = [{ by
 * (who launched it, as killers are, or null), kind (0 missile / rocket,
 * 1 bomb, 2 torpedo), points }]. Slots are
 * named by the reward packets (the killer's id is in them), then by kill
 * counts. Players without vehicles in the results (custom battles) get the
 * ones they killed with.
 */
export function addKills(summary, events) {
  const players = (summary.teams || []).flatMap((t) => t.players);
  const bySlot = new Map();
  const votes = new Map();
  for (const k of events.kills) {
    if (k.killer == null) continue;
    for (const a of events.awards) {
      if (a.time < k.time - 0.3 || a.time > k.time + AWARD_WINDOW) continue;
      for (const p of players) {
        const id = Number(p.id);
        if (Number.isSafeInteger(id) && id > 0 && id < 2 ** 32 && holdsId(a.data, id)) {
          const key = `${k.killer}:${p.id}`;
          votes.set(key, (votes.get(key) || 0) + 1);
        }
      }
    }
  }
  for (const [key] of [...votes].sort((a, b) => b[1] - a[1])) {
    const [slot, id] = key.split(':');
    if (!bySlot.has(Number(slot)) && ![...bySlot.values()].includes(id)) bySlot.set(Number(slot), id);
  }
  // The rest by kill counts, when only one player has that many.
  const slots = [...new Set(events.kills.flatMap((k) => [k.killer, k.victim]).filter((s) => s != null))];
  for (const slot of slots) {
    if (bySlot.has(slot)) continue;
    const n = events.kills.filter((k) => k.killer === slot).length;
    const free = players.filter((p) => ![...bySlot.values()].includes(p.id));
    const hits = free.filter((p) => p.airKills + p.groundKills + p.navalKills === n);
    if (n > 0 && hits.length === 1) bySlot.set(slot, hits[0].id);
  }
  const left = slots.filter((s) => !bySlot.has(s));
  const idle = players.filter((p) => ![...bySlot.values()].includes(p.id) && (p.deaths > 0 || p.airKills + p.groundKills + p.navalKills > 0));
  if (left.length === 1 && idle.length === 1) bySlot.set(left[0], idle[0].id);

  // A slot's team from its kills, for slots that stay unnamed.
  const slotTeam = new Map();
  for (const k of events.kills) if (k.killer != null && k.team) slotTeam.set(k.killer, k.team);
  const who = (slot) => {
    if (slot == null) return null;
    const p = players.find((x) => x.id === bySlot.get(slot));
    return p ? { id: p.id, name: p.name, team: p.team } : { slot, team: slotTeam.get(slot) ?? null };
  };
  // The flight packets number the aircraft their own way: to the kills' slots by who aimed at whom.
  const authorSlot = [...bySlot].find(([, id]) => id === summary.author?.id)?.[0];
  const toKill = killSlotsOf(events.flight || [], events.kills, events.cameras?.find((c) => c.own)?.slot, authorSlot, events.hits || []);
  const toFlight = new Map([...toKill].map(([f, k]) => [k, f]));
  const kslot = (slot) => (toKill.has(slot) ? toKill.get(slot) : toFlight.has(slot) ? null : slot);
  const flightKills = events.kills.map((k) => ({ ...k, victim: k.victim == null ? null : toFlight.get(k.victim) ?? (toKill.has(k.victim) ? null : k.victim) }));
  const tracks = tracksOf(events.flight || [], flightKills);
  const guns = gunsOf(events.flight || []);
  const shots = shotsOf(events.flight || [], guns);
  const firing = firingOf(events.flight || [], guns);
  const decoys = decoysOf(events.flight || [], guns);
  const loads = loadsOf(events.flight || [], guns);
  const hits = events.hits || [];
  if (tracks.size) {
    summary.tracks = [...tracks].sort((a, b) => a[0] - b[0]).map(([slot, points]) => {
      /** @type {Record<string, any>} */
      const t = { ...(kslot(slot) == null ? { slot } : who(kslot(slot))), points };
      if (shots.get(slot)) t.shots = shots.get(slot);
      if (firing.get(slot)) t.firing = firing.get(slot);
      if (decoys.get(slot)) t.decoys = decoys.get(slot);
      if (loads.get(slot)?.rounds) t.rounds = loads.get(slot).rounds;
      if (loads.get(slot)?.stores) t.stores = loads.get(slot).stores;
      const attitude = attitudesOf(events.flight || [], slot);
      if (attitude) t.attitude = attitude;
      const controls = controlsOf(events.flight || [], slot);
      if (controls) t.controls = controls;
      const camera = events.cameras?.find((c) => c.slot === slot);
      if (camera) t.camera = camera.views;
      if (hits.length) t.hitsTaken = hits.filter((h) => h.victim === kslot(slot)).length;
      return t;
    });
  }
  if (events.weapons?.length) {
    const list = weaponsOf(events.weapons, events.flight || []);
    const names = missileNames(list, flightKills, events.flight || []);
    summary.weapons = list.map(({ slot, kind, points }, i) => {
      /** @type {Record<string, any>} */
      const w = { by: slot == null || kslot(slot) == null ? null : who(kslot(slot)), kind, points };
      if (names[i]) w.name = names[i];
      return w;
    });
  }
  if (!events.kills.length) return summary;
  summary.kills = events.kills.map((k) => ({
    time: k.time,
    killer: who(k.killer),
    victim: who(k.victim),
    team: k.killer != null ? who(k.killer)?.team ?? k.team : k.team,
    vehicle: k.vehicle,
    weapon: k.weapon,
  }));
  for (const p of players) {
    if (p.vehicles.length) continue;
    const used = [...new Set(summary.kills.filter((k) => k.killer?.id === p.id).map((k) => k.vehicle))];
    p.vehicles = used.map((unit) => ({ unit, type: null, main: false }));
  }
  return summary;
}

// ------------------------------------------------------ flight state
//
// A type 2 packet: the aircraft one after another, as a bit stream (bits
// from each byte's top; whole values are bytes in little-endian order,
// starting at any bit). Ported from FMSync (WrplReplayParser, above); only
// the position is kept, the rest is read to get to the next aircraft.

class Bits {
  constructor(b) {
    this.b = b;
    this.o = 0;
    this.n = b.length * 8;
  }
  bit() {
    if (this.o >= this.n) throw new ReplayError('飞行数据不完整');
    const r = (this.b[this.o >> 3] >> (7 - (this.o & 7))) & 1;
    this.o++;
    return r === 1;
  }
  bits(k) {
    let v = 0;
    for (let i = 0; i < k; i++) v = v * 2 + (this.bit() ? 1 : 0);
    return v;
  }
  u8() {
    return this.bits(8);
  }
  bytes(k) {
    const out = new Uint8Array(k);
    for (let i = 0; i < k; i++) out[i] = this.u8();
    return out;
  }
  u16() {
    const b = this.bytes(2);
    return b[0] | (b[1] << 8);
  }
  i16() {
    const v = this.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  u32() {
    return viewOf(this.bytes(4)).getUint32(0, true);
  }
  f32() {
    return viewOf(this.bytes(4)).getFloat32(0, true);
  }
  /** 7 bits a byte, low first, the top bit saying another follows. */
  varint(max = 5) {
    let v = 0;
    for (let i = 0; i < max; i++) {
      const c = this.u8();
      v += (c & 0x7f) * 2 ** (7 * i);
      if (!(c & 0x80)) break;
    }
    return v;
  }
  zigzag() {
    const v = this.varint();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
  skip(bits) {
    this.o += bits;
    if (this.o > this.n) throw new ReplayError('飞行数据不完整');
  }
  align() {
    this.o = (this.o + 7) & ~7;
  }
}

// ------------------------------------------------------ weapons in flight
//
// MPI messages f0db / f11a (WeaponSync in WrplReplayParser, which leaves it
// switched off; the layout below was checked against an F-15J replay: the
// missiles leave from next to their aircraft and end where the kills are).
// After the u16 message id: a varint length in bits, then counts (u8) of
// rockets (missiles too), bombs and torpedoes, each: 2 flags, u32 id, a bit
// for an uncompressed position (3 f32) or else two u32 holding x, altitude
// and z in 22 / 20 / 22 bits across ±15 km; unless the second flag: zigzag,
// 3 f32, 6 u16, a bit (u16 follows), u8 flags (one varint per set bit), and
// unless the first flag: f32, a bit, u16 n and n bits (the seeker).

const MID_WEAPONS = [0xf0db, 0xf11a];
const unit15k = (v) => Math.max(-1, Math.min(1, v)) * 15000;

/** The weapons in flight in an MPI packet: [{ id, kind (0 rocket, 1 bomb, 2 torpedo), pos: [x, altitude, z] }], or null when it is not that message. */
export function readWeapons(data) {
  const d = bytesOf(data);
  if (d.length < 8) return null;
  let o = 1;
  const oid = d[o] | (d[o + 1] << 8);
  o += 2;
  if ((oid & 0x7ff) === 0x7ff && oid !== 0xffff) while (o < d.length && d[o++] & 0x80);
  if (o + 2 > d.length || !MID_WEAPONS.includes(d[o] | (d[o + 1] << 8))) return null;
  const bs = new Bits(d.subarray(o + 2));
  const out = [];
  try {
    const bits = bs.varint();
    const start = bs.o;
    for (let kind = 0; kind < 3; kind++) {
      const n = bs.u8();
      for (let i = 0; i < n; i++) {
        const quick = bs.bit();
        const bare = bs.bit();
        const id = bs.u32();
        let pos;
        if (bs.bit()) pos = [bs.f32(), bs.f32(), bs.f32()];
        else {
          const a = bs.u32();
          const b = bs.u32();
          pos = [unit15k((a >>> 10) * 4.7683727e-7 - 1), unit15k((((a & 0x3ff) << 10) | (b >>> 22)) * 0.0000019073505 - 1), unit15k((b & 0x3fffff) * 4.7683727e-7 - 1)];
        }
        if (!bare) {
          bs.zigzag();
          bs.skip(3 * 32 + 6 * 16);
          if (bs.bit()) bs.skip(16);
          const flags = bs.u8();
          for (let k = 0; k < 4; k++) if (flags & (1 << k)) bs.varint();
          if (!quick) {
            bs.skip(33);
            bs.skip(bs.u16());
          }
        }
        if (pos.every(Number.isFinite)) out.push({ id, kind, pos });
      }
    }
    if (bs.o - start !== bits) return []; // laid out differently: nothing trusted
  } catch {
    return [];
  }
  return out;
}

/** A weapon's samples as a PKT_WEAPON2 packet's data (`entity`: 3 bytes, see `ecsWeapon`). */
function weaponData(id, w, entity = 0) {
  const t0 = w.pts[0][0];
  const pts = w.pts.filter((p) => p[0] - t0 < 655);
  const out = new Uint8Array(10 + pts.length * 14);
  const v = viewOf(out);
  v.setUint32(0, id >>> 0, true);
  out[4] = w.kind;
  out[5] = (entity >>> 16) & 0xff;
  out[6] = (entity >>> 8) & 0xff;
  out[7] = entity & 0xff;
  v.setUint16(8, pts.length, true);
  pts.forEach(([t, x, alt, z], i) => {
    const q = 10 + i * 14;
    v.setUint16(q, Math.round((t - t0) * 100), true);
    v.setFloat32(q + 2, x, true);
    v.setFloat32(q + 6, alt, true);
    v.setFloat32(q + 10, z, true);
  });
  return out;
}

/** A PKT_WEAPON(2) packet → { id, kind, entity (0: not known), pts: [[t, x, altitude, z]] } or null. */
function readWeaponData({ type, time, data }) {
  const head = type === PKT_WEAPON2 ? 10 : 7;
  if (data.length < head) return null;
  const v = viewOf(data);
  const n = v.getUint16(head - 2, true);
  if (data.length < head + n * 14) return null;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const q = head + i * 14;
    pts.push([time + v.getUint16(q, true) / 100, v.getFloat32(q + 2, true), v.getFloat32(q + 6, true), v.getFloat32(q + 10, true)]);
  }
  const entity = type === PKT_WEAPON2 ? (data[5] << 16) | (data[6] << 8) | data[7] : 0;
  return { id: v.getUint32(0, true), kind: data[4], entity, pts };
}

// Type 6 packets are the game's entities being made (net ECS, which
// WrplReplayParser reads with the game's templates; not ported). A missile
// leaving its aircraft is one of 150–400 bytes: 00 24, its id, then two
// bytes for its template, 05 or 06, 00 02 00 and a byte that, in an F-15J
// duel, told the AIM-120A (02) from the AAM-4 (03): the same 3 bytes, the
// same missile. Which name goes with them is learnt from the kills
// (`missileNames`), since the templates are not read.

/** A type 6 packet → a weapon entity's 3 bytes (template and the byte after 00 02 00) as a number, or 0. */
function ecsWeapon(data) {
  const d = bytesOf(data);
  if (d.length < 150 || d.length > 400 || d[0] !== 0 || d[1] !== 0x24) return 0;
  for (let i = 3; i <= 8; i++) {
    if ((d[i + 2] === 5 || d[i + 2] === 6) && d[i + 3] === 0 && d[i + 4] === 2 && d[i + 5] === 0) return (d[i] << 16) | (d[i + 1] << 8) | d[i + 6];
  }
  return 0;
}

/** The entity made just before a weapon was first seen at `t` ([[time, entity]] in order), or 0. */
function madeAs(made, t) {
  let e = 0;
  for (const [time, entity] of made) {
    if (time > t + 0.05) break;
    if (time >= t - 0.3) e = entity;
  }
  return e;
}

function skipSensor(bs) {
  const on = bs.bit();
  const type = bs.u8() >> 4;
  if (type === 1) {
    if (!bs.bit()) return;
    const packed = bs.i16();
    bs.skip(32 + 3 * 16);
    if (packed < 0) bs.skip(8);
    if (bs.bit()) bs.skip(8);
  } else if (type === 2) {
    if (!on) return;
    bs.skip(1 + 16 + 96 + 96 + 32);
  } else if (type === 4) {
    if (bs.bit()) bs.skip(96);
  } else throw new ReplayError(`未知的传感器数据 ${type}`);
  if (bs.bit()) {
    const n = bs.bits(6);
    bs.skip(n * 32 + 6);
  }
}

function skipTarget(bs) {
  bs.skip(16);
  if (bs.bit()) bs.skip(96);
  if (bs.bit()) bs.skip(96 + 48);
  else bs.skip(192);
  bs.skip(32 + 2);
  if (bs.bit()) bs.skip(8);
  bs.skip(1);
  const has14 = bs.bit();
  bs.skip(1);
  if (has14) bs.skip(8);
  if (bs.bit()) bs.skip(32);
}

/**
 * A reader of a stream's flight packets that finds which layout they use
 * (see `readFlight`): the one that last read a packet with aircraft, the
 * others when it cannot. Throws as `readFlight` does when none can.
 */
function flightReader() {
  let layout = 0;
  return (data) => {
    let first;
    try {
      first = readFlight(data, layout);
      if (first.length) return first;
    } catch (e) {
      first = e;
    }
    for (const other of FLIGHT_LAYOUTS) {
      if (other === layout) continue;
      try {
        const got = readFlight(data, other);
        if (got.length) {
          layout = other;
          return got;
        }
      } catch {
        // not this one
      }
    }
    if (first instanceof Error) throw first;
    return first;
  };
}
const FLIGHT_LAYOUTS = [0, 1, 2];

/**
 * The aircraft in a flight state packet's data: [{ slot, pos: [x,
 * altitude, z] }] (metres). Throws for data it cannot follow. `layout`:
 * 0 now; 1 (or true) replays before version 101404 or so (a 2026 Kursk duel
 * at 101374), where each weapon is its rounds alone, without the count of
 * values after it, and there is no countermeasures byte after the sensors;
 * 2 older still (101301, a Sinai duel), without the sensors byte either.
 * @param {Uint8Array} data
 * @param {number | boolean} [layout]
 */
export function readFlight(data, layout = 0) {
  const old = layout === true ? 1 : layout || 0;
  // the packet's first byte belongs to its header (see above)
  const bs = new Bits(bytesOf(data).subarray(1));
  const out = [];
  let slot = 0;
  for (let guard = 0; guard < 4096; guard++) {
    if (bs.bit()) slot = bs.varint(3) & 0x7ff;
    else slot += 1;
    if (slot === 0x7ff) return out;
    if (bs.bit()) continue; // nothing for this one
    const a = bs.bit();
    const b = bs.bit();
    if (a && b) continue;
    bs.skip(1 + 32 + 1);
    if (bs.bit()) {
      bs.skip(3);
      bs.skip(bs.bits(4));
    }
    const weapons = bs.zigzag();
    if (weapons < 0 || weapons > 256) throw new ReplayError('飞行数据损坏（武器）');
    const ammo = [];
    for (let i = 0; i < weapons; i++) {
      ammo.push(bs.zigzag());
      if (old) continue;
      const k = bs.zigzag();
      for (let j = 0; j < k; j++) bs.zigzag();
    }
    const pos = [bs.f32(), bs.f32(), bs.f32()];
    const plane = { slot, pos, ammo, flaps: 0, airbrake: 0, euler: 0 };
    if (pos.every(Number.isFinite) && pos.every((v) => Math.abs(v) < 1e6)) out.push(plane);
    // which way it points (Dagor's netutils::pack_euler, see unpackEuler),
    // then its velocity (pack_velocity: not needed, the positions give it)
    plane.euler = bs.u32();
    bs.skip(32);
    bs.align();
    // 7 bytes of state: the flaps in the first byte's top 4 bits, the
    // airbrake in the third byte's bottom 4 (0–15; found with a replay of
    // known gear / flaps / airbrake moves)
    const state = [];
    for (let i = 0; i < 7; i++) state.push(bs.u8());
    plane.flaps = state[0] >> 4;
    plane.airbrake = state[2] & 15;
    const engines = bs.u8();
    if (engines > 15) throw new ReplayError('飞行数据损坏（发动机）');
    for (let i = 0; i < engines; i++) {
      const more = bs.bit();
      bs.skip(8);
      if (more) bs.skip(16);
      if (bs.bit()) bs.skip(8);
      bs.skip(16);
    }
    const sensors = old >= 2 ? 0 : bs.u8();
    if (sensors > 4) throw new ReplayError('飞行数据损坏（传感器）');
    for (let i = 0; i < sensors; i++) skipSensor(bs);
    if (sensors) bs.skip(8);
    const flares = old ? 0 : bs.u8();
    if (flares > 2) throw new ReplayError('飞行数据损坏（干扰弹）');
    bs.skip(flares * 16 + (flares ? 8 : 0));
    const targets = bs.bits(4);
    if (targets > 8) throw new ReplayError('飞行数据损坏（目标）');
    for (let i = 0; i < targets; i++) skipTarget(bs);
    if (bs.bit()) bs.skip(32);
    if (bs.bit()) bs.skip(bs.u32());
  }
  throw new ReplayError('飞行数据损坏');
}

/**
 * Rounds fired per slot: what each gun's ammunition went down by from one
 * flight sample to the next (a respawn refills it, which is not counted).
 * Only the recording player's ammunition is in a replay; everyone else's
 * stays full, so they come out as 0.
 */
/**
 * A slot's flaps and airbrake over time, only where they change:
 * [[t, flaps, airbrake]] (0–15 each), or null when they never move.
 */
function controlsOf(flight, slot) {
  const out = [];
  const now = [0, 0]; // flaps, airbrake as accepted
  const seen = [null, null]; // a jump: [value, samples in a row, time it began]
  let changed = false;
  for (const f of flight) {
    if (f.slot !== slot || f.flaps == null) continue;
    let moved = false;
    let at = f.time;
    [f.flaps, f.airbrake].forEach((v, k) => {
      if (v === now[k]) return (seen[k] = null);
      // flaps and airbrakes move a few steps a sample; a jump has to hold
      // for three samples (some aircraft flicker 0 ↔ 15 in this field)
      if (Math.abs(v - now[k]) > 4) {
        seen[k] = seen[k] && seen[k][0] === v ? [v, seen[k][1] + 1, seen[k][2]] : [v, 1, f.time];
        if (seen[k][1] < 3) return;
        at = Math.min(at, seen[k][2]); // it moved when the jump began
      }
      now[k] = v;
      seen[k] = null;
      moved = true;
    });
    if (!out.length || moved) {
      const t = Math.max(Math.round(at * 100) / 100, out.length ? out[out.length - 1][0] : -Infinity);
      out.push([t, now[0], now[1]]);
      if (moved) changed = true;
    }
  }
  return changed ? out : null;
}

/**
 * A pack_euler u32 (Dagor's netutils) → [heading, pitch, bank] in degrees:
 * heading 10 bits (bit 31 its sign) × 180°, pitch 9 bits (bit 30) × 90°,
 * bank 10 bits (bit 29) × 180°. The aircraft's nose is +x turned by the bank
 * about x, the pitch about z, then the heading about the vertical (y).
 */
export function unpackEuler(p) {
  const v = [((p >>> 19) & 1023) * (180 / 1023), ((p >>> 10) & 511) * (90 / 511), (p & 1023) * (180 / 1023)];
  if (p >>> 31) v[0] = -v[0];
  if ((p >>> 30) & 1) v[1] = -v[1];
  if ((p >>> 29) & 1) v[2] = -v[2];
  return v.map((x) => Math.round(x * 10) / 10);
}

const ATTITUDE_STEP = 3; // degrees an angle must move before another sample is kept
const ATTITUDE_GAP = 2; // seconds after which a sample is kept anyway

/**
 * Which way a slot's aircraft pointed: [[t, heading, pitch, bank]] (whole
 * degrees, see unpackEuler), a sample where an angle moved ATTITUDE_STEP or
 * more from the last kept one, or null without data.
 */
function attitudesOf(flight, slot) {
  const out = [];
  const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  for (const f of flight) {
    if (f.slot !== slot || !f.euler) continue;
    const s = [Math.round(f.time * 100) / 100, ...unpackEuler(f.euler).map(Math.round)];
    const last = out[out.length - 1];
    if (!last || s[0] - last[0] >= ATTITUDE_GAP || [1, 2, 3].some((k) => diff(s[k], last[k]) >= ATTITUDE_STEP)) out.push(s);
  }
  return out.length > 1 ? out : null;
}

const KILL_REACH = 300; // metres from the victim a missile ends at its kill

/**
 * Which missile each of `list` (weaponsOf's, with `entity`) was, as the
 * game names them in kills ("us_aim_120a_default"), or null: a missile
 * that ends within 1.5 s and KILL_REACH metres of a kill is the weapon the
 * kill names, and others made as the same entity (see `ecsWeapon`) are
 * the same missile (unless kills disagree on it). `kills` with victims as
 * flight slots.
 */
function missileNames(list, kills, flight) {
  const names = list.map(() => null);
  const byEntity = new Map();
  for (const k of kills) {
    if (!k.weapon || k.victim == null) continue;
    let best = null;
    list.forEach((w, i) => {
      const end = w.points[w.points.length - 1];
      const dt = Math.abs(end[0] - k.time);
      if (dt > 1.5) return;
      let near = Infinity;
      for (const f of flight) {
        if (f.slot !== k.victim || Math.abs(f.time - end[0]) > 0.5) continue;
        near = Math.min(near, Math.hypot(f.pos[0] - end[1], f.pos[2] - end[2], f.pos[1] - end[3]));
      }
      // a kill nobody is credited with (the victim crashed fleeing it): further off
      if (near <= (k.killer == null ? KILL_REACH * 5 : KILL_REACH) && (!best || dt < best[1])) best = [i, dt];
    });
    if (!best) continue;
    names[best[0]] = k.weapon;
    const e = list[best[0]].entity;
    if (e) byEntity.set(e, byEntity.has(e) && byEntity.get(e) !== k.weapon ? '' : k.weapon);
  }
  return names.map((n, i) => n || byEntity.get(list[i].entity) || null);
}

const GUN_ROUNDS = 20; // more rounds than this at some point: a gun, not missiles or bombs

/** Per slot, the most of each weapon it had: Map slot → [rounds]. */
function ammoMost(flight) {
  const most = new Map();
  for (const f of flight) {
    if (!f.ammo) continue;
    const m = most.get(f.slot) || [];
    f.ammo.forEach((n, i) => (m[i] = Math.max(m[i] || 0, n)));
    most.set(f.slot, m);
  }
  return most;
}

/**
 * Per slot, which of its weapons are guns (Set of indexes). The game lists
 * an aircraft's weapons by kind, guns first, then missiles, bombs and
 * rockets, then countermeasure launchers (an F-15J: 940 rounds, 8 missiles
 * of 1, flares and chaff 60, 60, 30, 30), so the guns are the run of
 * weapons with many rounds at the start; many rounds later on are decoys.
 */
function gunsOf(flight) {
  const out = new Map();
  for (const [slot, m] of ammoMost(flight)) {
    const guns = new Set();
    for (let i = 0; i < m.length && (m[i] || 0) > GUN_ROUNDS; i++) guns.add(i);
    out.set(slot, guns);
  }
  return out;
}

/**
 * Decoys (flares, chaff) per slot: the weapons with many rounds after the
 * guns. Map slot → { load: [rounds per launcher], drops: [[t, released]] },
 * releases summed per sample (a launcher's count that comes back up by one,
 * as they sometimes do, is not a release).
 */
function decoysOf(flight, guns = gunsOf(flight)) {
  const most = ammoMost(flight);
  const which = new Map();
  for (const [slot, m] of most) {
    const list = m.flatMap((n, i) => (n > GUN_ROUNDS && !guns.get(slot)?.has(i) ? [i] : []));
    if (list.length) which.set(slot, list);
  }
  const low = new Map(); // slot → lowest count seen per launcher
  const out = new Map();
  for (const f of flight) {
    const list = which.get(f.slot);
    if (!list || !f.ammo) continue;
    let seen = low.get(f.slot);
    if (!seen || seen.length !== f.ammo.length) {
      seen = [...f.ammo];
      low.set(f.slot, seen);
      if (!out.has(f.slot)) out.set(f.slot, { load: list.map((i) => most.get(f.slot)[i]), drops: [] });
      continue;
    }
    let n = 0;
    for (const i of list) {
      if (f.ammo[i] < seen[i]) (n += seen[i] - f.ammo[i]), (seen[i] = f.ammo[i]);
      // back to full: a respawn
      else if (f.ammo[i] === most.get(f.slot)[i] && seen[i] < f.ammo[i] - 1) seen[i] = f.ammo[i];
    }
    if (n) out.get(f.slot).drops.push([Math.round(f.time * 100) / 100, n]);
  }
  for (const [slot, d] of out) if (!d.drops.length) out.delete(slot);
  return out;
}

/**
 * What each slot had left, per sample where it changed: Map slot →
 * { rounds: { load, left: [[t, n]] } (its guns' rounds, all together),
 * stores: { load, left: [[t, n]] } (missiles, bombs and rockets: the
 * weapons of a few rounds after the guns, one per pylon) }, either missing
 * when it had none. Going back up is a respawn (or a rearm).
 */
function loadsOf(flight, guns = gunsOf(flight)) {
  const most = ammoMost(flight);
  const out = new Map();
  const kinds = new Map();
  for (const [slot, m] of most) {
    const g = guns.get(slot) || new Set();
    const store = m.flatMap((n, i) => (!g.has(i) && n > 0 && n <= GUN_ROUNDS ? [i] : []));
    kinds.set(slot, { gun: [...g], store });
    const o = {};
    if (g.size) o.rounds = { load: [...g].reduce((a, i) => a + m[i], 0), left: [] };
    if (store.length) o.stores = { load: store.reduce((a, i) => a + m[i], 0), left: [] };
    out.set(slot, o);
  }
  for (const f of flight) {
    const k = kinds.get(f.slot);
    if (!k || !f.ammo?.length) continue;
    const o = out.get(f.slot);
    const t = Math.round(f.time * 100) / 100;
    for (const [key, list] of [['rounds', k.gun], ['stores', k.store]]) {
      if (!o[key]) continue;
      const n = list.reduce((a, i) => a + (f.ammo[i] || 0), 0);
      const left = o[key].left;
      if (!left.length || left[left.length - 1][1] !== n) left.push([t, n]);
    }
  }
  return out;
}

/**
 * When each slot fired its guns: Map slot → [[from, to]] (seconds), the
 * stretches between samples its ammunition went down in, joined when
 * less than a second apart.
 */
function firingOf(flight, guns = gunsOf(flight)) {
  const last = new Map();
  const out = new Map();
  for (const f of flight) {
    const prev = last.get(f.slot);
    const gun = guns.get(f.slot);
    if (prev && f.ammo && prev.ammo.length === f.ammo.length && f.ammo.some((n, i) => n < prev.ammo[i] && gun?.has(i))) {
      const list = out.get(f.slot) || [];
      out.set(f.slot, list);
      const from = Math.round(prev.time * 100) / 100;
      const to = Math.round(f.time * 100) / 100;
      const end = list[list.length - 1];
      if (end && from <= end[1] + 1) end[1] = to;
      else list.push([from, to]);
    }
    if (f.ammo) last.set(f.slot, { time: f.time, ammo: f.ammo });
  }
  return out;
}

const WEAPON_TOLERANCE = 6; // metres, as TRACK_TOLERANCE (they fly fast and are drawn thin)
const WEAPON_FROM = 300; // metres from an aircraft a weapon can first be seen and still be its

/**
 * Weapons in flight with who launched them: [{ slot (null when no aircraft
 * was near where it was first seen), kind, points: [[t, x, z, altitude]] }].
 */
function weaponsOf(weapons, flight) {
  const times = flight.map((f) => f.time);
  return weapons.map((w) => {
    const [t, x, alt, z] = w.pts[0];
    let slot = null;
    let best = WEAPON_FROM;
    // the first flight sample at t - 0.6 s, then on to t + 0.6 s
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < t - 0.6) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < flight.length && flight[i].time <= t + 0.6; i++) {
      const p = flight[i].pos;
      const d = Math.hypot(p[0] - x, p[1] - alt, p[2] - z);
      if (d < best) [best, slot] = [d, flight[i].slot];
    }
    const points = simplify(w.pts.map((q) => [Math.round(q[0] * 100) / 100, Math.round(q[1]), Math.round(q[3]), Math.round(q[2])]), WEAPON_TOLERANCE);
    return { slot, kind: w.kind, entity: w.entity || 0, points };
  });
}

function shotsOf(flight, guns = gunsOf(flight)) {
  const last = new Map();
  const shots = new Map();
  for (const f of flight) {
    const prev = last.get(f.slot);
    const gun = guns.get(f.slot);
    if (prev && f.ammo && prev.length === f.ammo.length) {
      let n = 0;
      for (let i = 0; i < prev.length; i++) if (f.ammo[i] < prev[i] && gun?.has(i)) n += prev[i] - f.ammo[i];
      if (n) shots.set(f.slot, (shots.get(f.slot) || 0) + n);
    }
    if (f.ammo) last.set(f.slot, f.ammo);
  }
  return shots;
}

const TRACK_JUMP = 3000; // metres between samples that start a new piece (a respawn)
const TRACK_TOLERANCE = 2; // metres a dropped sample may be off its neighbours' line
const TRACK_GAP = 4; // seconds without samples that start a new piece (shot down, then respawned)
const TRACK_FAST = 1200; // metres a second no aircraft flies: a respawn

/**
 * Flight paths per slot from `streamEvents(...).flight`: Map slot →
 * [[t (s), x, z, altitude]] rounded to whole metres / tenths of seconds,
 * with null between pieces (respawns, gaps).
 */
const AIM_COS = 0.95; // the killer's nose this close to the victim's direction (about 18°)
const AIM_RANGE = 1500; // metres

/**
 * The flight packets' slots → the kill packets' slots (Map), which are not
 * always the same numbers (in a 1v1 they came swapped): a kill votes for
 * the aircraft whose nose pointed at another half a second before it as
 * the killer and that other as the victim; so does each hit (`hits`, f0e9,
 * numbered as the kills) for the aircraft another one's nose pointed at
 * then as the one hit (a duel has many more hits than kills: in a real
 * 1v1 spectator replay the 5 kills voted 2 : 2, its 117 hits 117 : 57 for
 * the swap, which the victim's crash after the last kill bore out); the
 * recording player's camera (`cameraSlot`, a flight slot) votes for the
 * author's kill slot. Slots without votes are left out (taken as the same
 * number).
 */
function killSlotsOf(flight, kills, cameraSlot, authorSlot, hits = []) {
  const bySlot = new Map();
  for (const f of flight) {
    if (f.euler == null) continue;
    const list = bySlot.get(f.slot) || [];
    bySlot.set(f.slot, list);
    list.push(f);
  }
  const near = (list, t) => {
    let lo = 0;
    let hi = list.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (list[mid].time <= t) lo = mid;
      else hi = mid;
    }
    const f = Math.abs(list[hi].time - t) < Math.abs(list[lo].time - t) ? list[hi] : list[lo];
    return Math.abs(f.time - t) <= 0.5 ? f : null;
  };
  const votes = new Map();
  const vote = (f, k, n = 1) => votes.set(`${f}:${k}`, (votes.get(`${f}:${k}`) || 0) + n);
  /** Each aircraft whose nose pointed at another at `t`: fn(that one, the other). */
  const aiming = (t, fn) => {
    const at = [...bySlot].map(([slot, list]) => [slot, near(list, t)]).filter(([, f]) => f);
    for (const [a, fa] of at) {
      const [nose] = bodyAxes(unpackEuler(fa.euler));
      for (const [b, fb] of at) {
        if (a === b) continue;
        const d = [0, 1, 2].map((i) => fb.pos[i] - fa.pos[i]);
        const n = Math.hypot(...d);
        if (n > AIM_RANGE || n < 1 || (nose[0] * d[0] + nose[1] * d[1] + nose[2] * d[2]) / n < AIM_COS) continue;
        fn(a, b);
      }
    }
  };
  for (const k of kills) {
    if (k.killer == null || k.victim == null || k.killer === k.victim) continue;
    aiming(k.time - 0.5, (a, b) => {
      vote(a, k.killer);
      vote(b, k.victim);
    });
  }
  for (const h of hits) if (h.victim != null) aiming(h.time, (_, b) => vote(b, h.victim));
  if (cameraSlot != null && authorSlot != null) vote(cameraSlot, authorSlot, 5);
  const out = new Map();
  const taken = new Set();
  for (const [key, n] of [...votes].sort((a, b) => b[1] - a[1])) {
    if (n < 2) break;
    const [f, k] = key.split(':').map(Number);
    if (out.has(f) || taken.has(k)) continue;
    out.set(f, k);
    taken.add(k);
  }
  // One aircraft and one kill slot left (the other one of a 1v1): each other's.
  const freeFlight = [...bySlot.keys()].filter((f) => !out.has(f));
  const freeKill = [...new Set([...kills.flatMap((k) => [k.killer, k.victim]), ...hits.map((h) => h.victim)])].filter((k) => k != null && !taken.has(k));
  if (out.size && freeFlight.length === 1 && freeKill.length === 1) out.set(freeFlight[0], freeKill[0]);
  return out;
}

function tracksOf(flight, kills = []) {
  const bySlot = new Map();
  const deaths = new Map(); // slot → times it was shot down
  for (const k of kills) if (k.victim != null) deaths.set(k.victim, [...(deaths.get(k.victim) || []), k.time]);
  const seen = new Map(); // slot → its last sample [t, x, z, alt], kept or not
  const wreck = new Set(); // slots shot down and not yet back
  for (const f of flight) {
    const list = bySlot.get(f.slot) || [];
    bySlot.set(f.slot, list);
    const [x, alt, z] = f.pos;
    const point = [Math.round(f.time * 100) / 100, Math.round(x), Math.round(z), Math.round(alt)];
    const prev = seen.get(f.slot);
    seen.set(f.slot, point);
    const dt = prev ? f.time - prev[0] : 0;
    const far = prev ? Math.hypot(x - prev[1], z - prev[2], alt - prev[3]) : 0;
    const jumped = !!prev && (dt > TRACK_GAP || far > TRACK_JUMP || (far > 500 && far / Math.max(dt, 0.01) > TRACK_FAST));
    if (wreck.has(f.slot)) {
      // what falls after a kill is left out, up to the respawn
      if (!jumped) continue;
      wreck.delete(f.slot);
    } else if (prev && (deaths.get(f.slot) || []).some((t) => t > prev[0] - 0.5 && t <= f.time)) {
      wreck.add(f.slot);
      continue;
    }
    if (list.length && list[list.length - 1] && (jumped || prev !== list[list.length - 1])) list.push(null);
    list.push(point);
  }
  for (const [slot, list] of bySlot) {
    const out = [];
    let piece = [];
    for (const p of [...list, null]) {
      if (p) {
        piece.push(p);
        continue;
      }
      if (piece.length < 2) {
        piece = []; // a lone sample (a respawn's first jitter): left out
        continue;
      }
      if (out.length) out.push(null);
      out.push(...simplify(piece));
      piece = [];
    }
    bySlot.set(slot, out);
  }
  return bySlot;
}

/**
 * The samples of a piece without the ones its neighbours already give (where
 * the aircraft would be, moving straight and evenly between the kept ones,
 * is within TRACK_TOLERANCE metres of where it was): straight flight keeps
 * few points, turns keep them all.
 */
function simplify(pts, tolerance = TRACK_TOLERANCE) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const a = pts[i];
    const b = pts[j];
    let worst = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k];
      const f = b[0] > a[0] ? (p[0] - a[0]) / (b[0] - a[0]) : 0;
      const d = Math.hypot(a[1] + (b[1] - a[1]) * f - p[1], a[2] + (b[2] - a[2]) * f - p[2], a[3] + (b[3] - a[3]) * f - p[3]);
      if (d > worst) [worst, at] = [d, k];
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

// ------------------------------------------------------------ camera
//
// MPI message d043 (ReplayCameraParams in WrplReplayParser's names), about
// 20 a second, only from the recording player: after the u16 message id 4
// bytes (3f 00 fe 01), then f32s: the camera's turn as a quaternion (x, y,
// z, w; it looks along its z axis, y up), where it is from the aircraft it
// follows (x, altitude, z), a zoom (1 unless zoomed in), the same place in
// that aircraft's own axes (nose, up, side: about -17, 4, 0 behind it), and
// the way the player aims (a unit vector, about the camera's z). Worked out
// from a calibration replay and two battles: the place in the aircraft's
// axes matches the recorder's aircraft (see `unpackEuler`) to centimetres.
// Far from the aircraft (more than CAMERA_NEAR metres) it is a kill camera
// or the like, not the player's look, and is left out.
// MPI message f0cc (UnitCameraAngles) is the same for every player, about
// 10 a second each, in replays recorded by a spectator: the object is the
// player's aircraft (a compressed id, new at each respawn), and after the
// 4 bytes come the quaternion, the place (world axes) and the aim, then
// bytes not yet read; no place in the aircraft's axes, so whose it is
// comes from the aim, which the nose follows (mouse aim).

const MID_CAMERA = 0xd043;
const MID_UNIT_CAMERA = 0xf0cc;
const CAMERA_NEAR = 100;
// Not in replays: what `eventPackets` keeps of the cameras, a packet each:
// u16 flight slot of the aircraft it follows (top bit: the recording
// player's own), then per sample f32 time and i16 heading,
// pitch and bank in tenths of a degree (as `unpackEuler`).
const PKT_CAMERA = 0x64;
const MAX_CAMERA_BYTES = 256 * 1024;
const CAMERA_STEP = 3; // degrees an angle must move before another sample is kept
const CAMERA_GAP = 1; // seconds after which a sample is kept anyway

/**
 * A camera message → { q: [x, y, z, w], off: [x, altitude, z], aim, local:
 * [nose, up, side] (the recorder's own camera) or unit (a player's, by
 * their aircraft's id) }, or null when it is not one.
 */
export function readCamera(data) {
  const d = bytesOf(data);
  let o = 1;
  if (d.length < 8) return null;
  const oid = d[o] | (d[o + 1] << 8);
  o += 2;
  const from = o;
  if ((oid & 0x7ff) === 0x7ff && oid !== 0xffff) while (o < d.length && d[o++] & 0x80);
  const mid = d[o] | (d[o + 1] << 8);
  const own = mid === MID_CAMERA;
  if (!own && mid !== MID_UNIT_CAMERA) return null;
  if (o + 2 + (own ? 60 : 44) > d.length) return null;
  const v = new DataView(d.buffer, d.byteOffset + o + 2, d.length - o - 2);
  const f = (k) => v.getFloat32(4 + k * 4, true);
  const q = [f(0), f(1), f(2), f(3)];
  if (!(Math.abs(Math.hypot(...q) - 1) < 0.01)) return null;
  const out = own
    ? { q, off: [f(4), f(5), f(6)], aim: [f(11), f(12), f(13)], local: [f(8), f(9), f(10)] }
    : { q, off: [f(4), f(5), f(6)], aim: [f(7), f(8), f(9)], unit: [...d.subarray(from, o)].map((x) => x.toString(16).padStart(2, '0')).join('') };
  return [...out.off, ...out.aim, ...(out.local || [])].every(Number.isFinite) ? out : null;
}

/** A quaternion's heading, pitch and bank (degrees, as `unpackEuler`) for a camera looking along its z axis. */
export function cameraEuler([x, y, z, w]) {
  const turn = (v) => {
    const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
    return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
  };
  const f = turn([0, 0, 1]);
  const u = turn([0, 1, 0]);
  const h = Math.atan2(-f[2], f[0]);
  const p = Math.asin(Math.max(-1, Math.min(1, f[1])));
  const u0 = [-Math.sin(p) * Math.cos(h), Math.cos(p), Math.sin(p) * Math.sin(h)];
  const w0 = [Math.sin(h), 0, Math.cos(h)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const b = Math.atan2(dot(u, w0), dot(u, u0));
  return [h, p, b].map((r) => Math.round(((r * 180) / Math.PI) * 10) / 10);
}

/** The aircraft's own axes (nose, up, side) for `unpackEuler` angles, as the replay page turns them. */
function bodyAxes(angles) {
  const [heading, pitch, bank] = angles;
  const [h, p, b] = [heading, pitch, bank].map((d) => (d * Math.PI) / 180);
  const turn = (v) => {
    let [x, y, z] = v;
    [y, z] = [y * Math.cos(b) - z * Math.sin(b), y * Math.sin(b) + z * Math.cos(b)];
    [x, y] = [x * Math.cos(p) - y * Math.sin(p), x * Math.sin(p) + y * Math.cos(p)];
    [x, z] = [x * Math.cos(h) + z * Math.sin(h), -x * Math.sin(h) + z * Math.cos(h)];
    return [x, y, z];
  };
  return [turn([1, 0, 0]), turn([0, 1, 0]), turn([0, 0, 1])];
}

/**
 * Which way players looked: [{ slot (the flight slot of the aircraft the
 * camera followed), own (the recording player's camera), views: [[t,
 * heading, pitch, bank]] }] (whole degrees, a sample where an angle moved
 * CAMERA_STEP or more or after CAMERA_GAP seconds). `camera` is [{ time,
 * ...readCamera }]; `flight` the aircraft with `euler`. The recorder's
 * camera goes to the slot whose axes turn `off` into `local` (samples away
 * from it are left out); a player's to the slot whose nose its aim is
 * closest to on average.
 */
function cameraOf(camera, flight) {
  if (!camera.length) return [];
  const bySlot = new Map();
  for (const f of flight) {
    if (f.euler == null) continue;
    const list = bySlot.get(f.slot) || [];
    bySlot.set(f.slot, list);
    list.push(f);
  }
  const near = (list, t) => {
    let lo = 0;
    let hi = list.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (list[mid].time <= t) lo = mid;
      else hi = mid;
    }
    const f = Math.abs(list[hi].time - t) < Math.abs(list[lo].time - t) ? list[hi] : list[lo];
    return Math.abs(f.time - t) <= 0.5 ? f : null;
  };
  const fits = (c, f) => {
    if (!f) return false;
    const axes = bodyAxes(unpackEuler(f.euler));
    const l = axes.map((a) => a[0] * c.off[0] + a[1] * c.off[1] + a[2] * c.off[2]);
    return Math.hypot(l[0] - c.local[0], l[1] - c.local[1], l[2] - c.local[2]) < 3;
  };
  const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const viewsOf = (list, keep) => {
    const views = [];
    for (const c of list) {
      if (!keep(c)) continue;
      const s = [Math.round(c.time * 100) / 100, ...cameraEuler(c.q).map((x) => Math.round(x) || 0)];
      const last = views[views.length - 1];
      if (!last || s[0] - last[0] >= CAMERA_GAP || [1, 2, 3].some((k) => diff(s[k], last[k]) >= CAMERA_STEP)) views.push(s);
    }
    return views;
  };
  const close = camera.filter((c) => Math.hypot(...c.off) < CAMERA_NEAR);
  const out = [];
  // the recorder's own
  const own = close.filter((c) => c.local);
  const votes = new Map();
  for (let i = 0; i < own.length; i += 10) {
    for (const [slot, list] of bySlot) if (fits(own[i], near(list, own[i].time))) votes.set(slot, (votes.get(slot) || 0) + 1);
  }
  const best = [...votes].sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] >= 3) {
    const views = viewsOf(own, (c) => fits(c, near(bySlot.get(best[0]), c.time)));
    if (views.length > 1) out.push({ slot: best[0], own: true, views });
  }
  // the players' (spectator replays): each aircraft's camera to the slot its aim leads
  const units = new Map();
  for (const c of close) {
    if (c.unit == null) continue;
    const list = units.get(c.unit) || [];
    units.set(c.unit, list);
    list.push(c);
  }
  const bySlotViews = new Map();
  for (const list of units.values()) {
    const score = [];
    for (const [slot, fl] of bySlot) {
      let sum = 0;
      let n = 0;
      for (let i = 0; i < list.length; i += 5) {
        const f = near(fl, list[i].time);
        if (!f) continue;
        const [nose] = bodyAxes(unpackEuler(f.euler));
        sum += nose[0] * list[i].aim[0] + nose[1] * list[i].aim[1] + nose[2] * list[i].aim[2];
        n++;
      }
      if (n >= 5) score.push([slot, sum / n]);
    }
    score.sort((a, b) => b[1] - a[1]);
    if (!score.length || score[0][1] < 0.3 || (score[1] && score[0][1] - score[1][1] < 0.3)) continue;
    const views = bySlotViews.get(score[0][0]) || [];
    bySlotViews.set(score[0][0], views);
    views.push(...list);
  }
  for (const [slot, list] of bySlotViews) {
    if (out.some((c) => c.slot === slot)) continue;
    const views = viewsOf(list.sort((a, b) => a.time - b.time), () => true);
    if (views.length > 1) out.push({ slot, own: false, views });
  }
  return out;
}

/** `cameraOf`'s result as a PKT_CAMERA packet's data (the first samples that fit in `room` bytes). */
function cameraData({ slot, own, views }, room = MAX_CAMERA_BYTES) {
  const n = Math.min(views.length, Math.floor((room - 2) / 10));
  const out = new Uint8Array(2 + n * 10);
  const v = viewOf(out);
  v.setUint16(0, (slot & 0x7fff) | (own ? 0x8000 : 0), true);
  for (let i = 0; i < n; i++) {
    const [t, h, p, b] = views[i];
    v.setFloat32(2 + i * 10, t, true);
    v.setInt16(6 + i * 10, Math.round(h * 10), true);
    v.setInt16(8 + i * 10, Math.round(p * 10), true);
    v.setInt16(10 + i * 10, Math.round(b * 10), true);
  }
  return out;
}

/** A PKT_CAMERA packet → { slot, own, views } or null. */
function readCameraData(data) {
  if (data.length < 12) return null;
  const v = viewOf(data);
  const views = [];
  for (let p = 2; p + 10 <= data.length; p += 10) {
    views.push([Math.round(v.getFloat32(p, true) * 100) / 100, v.getInt16(p + 4, true) / 10, v.getInt16(p + 6, true) / 10, v.getInt16(p + 8, true) / 10]);
  }
  const head = v.getUint16(0, true);
  return { slot: head & 0x7fff, own: !!(head & 0x8000), views };
}
