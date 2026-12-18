// Unpacking a replay's packet stream and picking out what the page needs
// (`eventPackets`), shared by the page and its worker
// (replay-events.worker.js), which does it off the main thread so a
// progress bar can move while it works.

import { eventPackets, streamCompression } from "@potato-cup/shared/wrpl.js";

/**
 * The raw stream bytes → what `eventPackets` keeps, or null when they
 * cannot be unpacked. `onProgress(stage, fraction)`: "unpack" (no
 * fraction until done), then "packets" from 0 to 1.
 * @param {any} raw
 * @param {(stage: string, f: number) => void} [onProgress]
 */
export async function eventsOf(raw, onProgress = () => {}) {
  const kind = streamCompression(raw);
  onProgress("unpack", 0);
  let stream;
  if (kind === "zstd") {
    const { decompress } = await import("fzstd");
    stream = decompress(raw);
  } else if (kind === "zlib") {
    stream = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
  } else return null;
  onProgress("unpack", 1);
  onProgress("packets", 0);
  const events = eventPackets(stream, (f) => onProgress("packets", f));
  onProgress("packets", 1);
  return events;
}
