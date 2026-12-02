// War Thunder replays (.wrpl): the match a replay file holds, without
// playing it back. Used by the website's replay preview (/replay, reads the
// file in the browser) and the API (replays attached to matches, server
// replays read from Gaijin's CDN).
//
// A .wrpl file is
//   - a fixed 1224-byte header: level, mission, weather, start time, limits,
//     the session id, and two sizes / offsets (below);
//   - 2 unknown bytes, then the mission settings as a binary BLK
//     (`settingsSize` bytes; 0 in server replay parts);
//   - the zlib packet stream (positions, shots, chat...), not read here;
//   - from `resultsOffset` to the end, the results as a binary BLK: every
//     player's name, squadron, team, kills, deaths, score and the vehicles
//     they brought (client replays) or flew / drove (server replays). Only
//     the last part of a server replay has it (`resultsOffset` 0 in others).
// So a preview needs the header, the settings and the tail of the file:
// `replayRanges(header)` says which bytes, and the browser sends only those.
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
const SETTINGS_GAP = 2;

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
 * settings (when the file has them) and the results (to the file's end,
 * `fileSize`). A server replay part without results gives none for them.
 */
export function replayRanges(header, fileSize) {
  const out = { header: [0, HEADER_SIZE], settings: null, results: null };
  if (header.settingsSize > 0) {
    const start = HEADER_SIZE + SETTINGS_GAP;
    out.settings = [start, start + header.settingsSize];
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
export function summaryFromParts(header, { settings = null, results = null } = {}, opts = {}) {
  let settingsBlk = null;
  if (settings?.length) {
    try {
      settingsBlk = decodeBlk(settings, opts);
    } catch {
      settingsBlk = null;
    }
  }
  const resultsBlk = results?.length ? decodeBlk(results, opts) : null;
  return replaySummary(header, settingsBlk, resultsBlk);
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
