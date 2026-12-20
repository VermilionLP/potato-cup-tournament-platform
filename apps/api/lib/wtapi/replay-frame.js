// The replay WTApi sends to the lobby socket after each battle of a lobby
// the bot opened: a binary frame, zstd(Envelope), Envelope and the replay
// as protobuf (schema https://wtapi.dev/schemas/v3/replay.proto). Only the
// header (LightReplay: who won, the scoreboard) and the kills of a full
// Replay are read here; the heavy sections (tracks, hits, chat) are skipped,
// but the whole frame is kept with the match's replays (lobby-replay.js).
//
// A small protobuf reader instead of a library: the header is a few flat
// messages, and the field numbers below are frozen for schema 3 (each
// schema version keeps its own numbers, so another version is not read).

import zlib from 'node:zlib';

export const SCHEMA = 3;

export class ReplayFrameError extends Error {}

/** Reads every field of one message: Map fieldNumber → [values] (varints as BigInt, length-delimited as bytes). */
export function protoFields(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const out = new Map();
  let p = 0;
  const varint = () => {
    let v = 0n;
    let shift = 0n;
    for (;;) {
      if (p >= b.length) throw new ReplayFrameError('protobuf 数据不完整');
      const byte = b[p++];
      v |= BigInt(byte & 0x7f) << shift;
      if (!(byte & 0x80)) return v;
      shift += 7n;
      if (shift > 70n) throw new ReplayFrameError('protobuf 数据有误');
    }
  };
  while (p < b.length) {
    const key = Number(varint());
    const field = key >>> 3;
    const wire = key & 7;
    let value;
    if (wire === 0) value = varint();
    else if (wire === 2) {
      const len = Number(varint());
      if (p + len > b.length) throw new ReplayFrameError('protobuf 数据不完整');
      value = b.subarray(p, p + len);
      p += len;
    } else if (wire === 5) {
      value = b.subarray(p, p + 4);
      p += 4;
    } else if (wire === 1) {
      value = b.subarray(p, p + 8);
      p += 8;
    } else throw new ReplayFrameError(`protobuf 字段类型 ${wire} 不支持`);
    if (!out.has(field)) out.set(field, []);
    out.get(field).push(value);
  }
  return out;
}

const utf8 = new TextDecoder();
const last = (f, n) => f.get(n)?.at(-1);
const str = (f, n) => {
  const v = last(f, n);
  return v instanceof Uint8Array ? utf8.decode(v) : '';
};
const num = (f, n) => {
  const v = last(f, n);
  return typeof v === 'bigint' ? Number(BigInt.asUintN(32, v)) : 0;
};
const bool = (f, n) => num(f, n) !== 0;
const messages = (f, n) => (f.get(n) || []).filter((v) => v instanceof Uint8Array).map(protoFields);

function unitOf(f) {
  return { used: bool(f, 1), unit_id: str(f, 2), unit_name: str(f, 3), unit_type: str(f, 4) };
}

function playerOf(f) {
  return {
    uid: str(f, 2),
    name: str(f, 3),
    tag: str(f, 4),
    team: num(f, 5),
    country: str(f, 6),
    air_kills: num(f, 7),
    ground_kills: num(f, 8),
    assists: num(f, 9),
    deaths: num(f, 10),
    captures: num(f, 11),
    score: num(f, 12),
    team_kills: num(f, 15),
    units: messages(f, 16).map(unitOf),
  };
}

/** LightReplay (schema 3) → the fields we keep. */
export function lightReplay(fields) {
  const f = fields instanceof Map ? fields : protoFields(fields);
  return {
    session_id: str(f, 1),
    type: str(f, 2),
    mission_mode: str(f, 3),
    mission_name: str(f, 4),
    start_ts: num(f, 5) || null,
    end_ts: num(f, 6) || null,
    duration: num(f, 7) || null,
    level_path: str(f, 8),
    mission_path: str(f, 9),
    difficulty: str(f, 10),
    draw: bool(f, 12),
    winner_team: num(f, 13) || null,
    loser_team: num(f, 14) || null,
    status: str(f, 18),
    players: messages(f, 23).map(playerOf),
  };
}

/** Replay.kills (field 6) of a full replay: who killed whom, when (ms of battle time), with what. */
export function replayKills(body) {
  return messages(protoFields(body), 6).map((f) => ({
    offender_uid: str(f, 1) === '0' ? null : str(f, 1) || null,
    offender_unit_id: str(f, 2),
    weapon_id: str(f, 5),
    weapon_name: str(f, 6),
    offended_uid: str(f, 7) || null,
    offended_unit_id: str(f, 8),
    crashed: bool(f, 11),
    time_ms: num(f, 12),
  }));
}

/**
 * A binary frame from the lobby socket → { schema, kind, light } (light
 * null when the frame is of another schema version). Throws
 * ReplayFrameError when it cannot be read.
 */
export function decodeReplayFrame(data, { zstd = zlib.zstdDecompressSync } = {}) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (typeof zstd !== 'function') throw new ReplayFrameError('这个 Node 版本不能解压 zstd');
  let bytes;
  try {
    bytes = new Uint8Array(zstd(raw));
  } catch (err) {
    throw new ReplayFrameError(`录像数据解压失败：${err.message}`);
  }
  const env = protoFields(bytes);
  const schema = num(env, 1);
  const kind = str(env, 2);
  const body = last(env, 3);
  if (!(body instanceof Uint8Array)) throw new ReplayFrameError('录像数据里没有内容');
  if (schema !== SCHEMA) return { schema, kind, light: null };
  // A full Replay carries the header as field 1.
  const header = kind === 'light' ? body : last(protoFields(body), 1);
  if (!(header instanceof Uint8Array)) throw new ReplayFrameError('录像数据里没有结算信息');
  let kills = [];
  if (kind === 'full') {
    try {
      kills = replayKills(body);
    } catch {
      // kills that cannot be read are left out; the header still counts
    }
  }
  return { schema, kind, light: lightReplay(header), kills };
}

/** What one battle's result looks like in match_lobbies.results[].result. */
export function battleResult(light) {
  return {
    winner_team: light.draw ? 0 : light.winner_team,
    draw: light.draw,
    mission: light.mission_name || light.mission_path || '',
    duration: light.duration,
    start_ts: light.start_ts,
    end_ts: light.end_ts,
    status: light.status || null,
    players: light.players.map((p) => ({
      uid: p.uid,
      name: p.name,
      team: p.team,
      air_kills: p.air_kills,
      ground_kills: p.ground_kills,
      assists: p.assists,
      deaths: p.deaths,
      score: p.score,
      units: p.units.filter((u) => u.used).map((u) => u.unit_name || u.unit_id),
    })),
  };
}
