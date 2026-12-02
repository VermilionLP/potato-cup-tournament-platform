// Server replays: every battle's replay is kept on Gaijin's CDN as parts
// <base>/0<session id hex>/0000.wrpl, 0001.wrpl, ... (the links the game's
// "View server replay" and warthunder.com's replay pages lead to). Only the
// last part holds the results, so this finds the last part with HEAD
// requests and reads just its header and its results tail (HTTP Range;
// a server that ignores Range sends the whole part, up to MAX_PART bytes).
// Summaries of finished battles never change: they are cached in memory.
// `WT_REPLAY_CDN` changes the base address.

import zlib from 'node:zlib';
import {
  HEADER_SIZE, ReplayError, readReplayHeader, replayRanges, serverReplayUrl, summaryFromParts,
} from '@potato-cup/shared/wrpl.js';

const DEFAULT_BASE = 'https://wt-replays-cdnnow.cdn.gaijin.net';
const TIMEOUT_MS = 20_000;
const MAX_PARTS = 512;
const MAX_PART = 80 * 1024 * 1024;
const MAX_RESULTS = 4 * 1024 * 1024;
const CACHE_MAX = 200;

export class ServerReplayError extends Error {
  constructor(message, code = 'REPLAY_UNREACHABLE', opts = undefined) {
    super(message, opts);
    this.code = code;
  }
}

/** node:zlib's ZSTD (Node 22.15+), for the rare compressed BLK. */
export const zstdOptions = () => (typeof zlib.zstdDecompressSync === 'function' ? { zstd: (b) => zlib.zstdDecompressSync(b) } : {});

export function createServerReplays({ fetch: fetchImpl = globalThis.fetch, base = process.env.WT_REPLAY_CDN || DEFAULT_BASE } = {}) {
  const cache = new Map();

  async function request(url, init = {}) {
    let res;
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'PotatoCup-ReplayPreview', ...(init.headers || {}) } });
    } catch (err) {
      throw new ServerReplayError('连不上战争雷霆的录像服务器，请稍后再试', 'REPLAY_UNREACHABLE', { cause: err });
    }
    return res;
  }

  async function exists(id, part) {
    const res = await request(serverReplayUrl(id, part, base), { method: 'HEAD' });
    if (res.status === 404 || res.status === 403) return false;
    if (!res.ok) throw new ServerReplayError(`录像服务器返回 ${res.status}`, 'REPLAY_UNREACHABLE');
    return true;
  }

  /** Index of the last part: doubling, then a binary search. */
  async function lastPart(id) {
    if (!(await exists(id, 0))) throw new ServerReplayError('找不到这场的服务器录像（可能已过期或 ID 不对）', 'REPLAY_NOT_FOUND');
    let lo = 0;
    let hi = 1;
    while (hi < MAX_PARTS && (await exists(id, hi))) {
      lo = hi;
      hi *= 2;
    }
    hi = Math.min(hi, MAX_PARTS);
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (await exists(id, mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** Bytes [start, end) of a part; `end` null = to the end of the file. */
  async function range(url, start, end, max) {
    const res = await request(url, { headers: { Range: `bytes=${start}-${end == null ? '' : end - 1}` } });
    if (!res.ok) throw new ServerReplayError(`录像服务器返回 ${res.status}`, 'REPLAY_UNREACHABLE');
    const length = Number(res.headers.get('content-length'));
    const whole = res.status !== 206;
    if (Number.isFinite(length) && length > (whole ? MAX_PART : max)) {
      throw new ServerReplayError('录像文件太大', 'REPLAY_TOO_LARGE');
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return whole ? bytes.subarray(start, end == null ? bytes.length : end) : bytes;
  }

  /** The summary of a server replay by its session id (lower-case hex). */
  async function summary(id) {
    const hit = cache.get(id);
    if (hit) return hit;
    const part = await lastPart(id);
    const url = serverReplayUrl(id, part, base);
    const header = readReplayHeader(await range(url, 0, HEADER_SIZE, HEADER_SIZE));
    const ranges = replayRanges(header);
    if (!ranges.results) {
      throw new ServerReplayError('这场的服务器录像还没有结算数据（比赛可能还没结束）', 'REPLAY_NO_RESULTS');
    }
    const results = await range(url, ranges.results[0], null, MAX_RESULTS);
    const out = { ...summaryFromParts(header, { results }, zstdOptions()), parts: part + 1 };
    cache.set(id, out);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return out;
  }

  return { summary, lastPart };
}

export { ReplayError };
