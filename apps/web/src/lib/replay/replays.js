// War Thunder replays on the page (/replay and the replays attached to a
// match): reading a .wrpl file in the browser. The file is never uploaded
// whole: the header, the mission settings, the results and the packets
// with the kills (a few KB of a file of several MB; the packet stream is
// unpacked here to find them) are what the server receives when a replay
// is attached to a match. Parsing is @potato-cup/shared/wrpl.js. What the
// summary means in words is replay-labels.js; flight paths tracks.js;
// aircraft shapes plane-models.js; duel and energy analysis duel.js.

import { HEADER_SIZE, PART_PROBE, ReplayError, joinReplayParts, orderReplayParts, readReplayHeader, replayPart, replayRanges, streamStart, summaryFromParts } from "@potato-cup/shared/wrpl.js";
import { eventsOf } from "#lib/replay/replay-stream.js";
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
