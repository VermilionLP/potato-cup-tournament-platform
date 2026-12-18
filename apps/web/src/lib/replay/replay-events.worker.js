// Reads a replay's packet stream off the main thread (see replay-stream.js):
// gets the raw bytes, posts { stage, f } as it goes and then { events }
// (Uint8Array or null).

import { eventsOf } from "./replay-stream.js";

const scope = /** @type {any} */ (self);

scope.onmessage = async (e) => {
  let events = null;
  try {
    events = await eventsOf(e.data, (stage, f) => scope.postMessage({ stage, f }));
  } catch {
    events = null;
  }
  scope.postMessage({ events }, events ? [events.buffer] : []);
};
