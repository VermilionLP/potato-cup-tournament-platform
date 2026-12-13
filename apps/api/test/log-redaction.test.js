import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * A guard rather than a runtime test: the logger config lives inline in app.js,
 * and losing the redact block there would be silent until a key showed up in a log
 * file. Reading the source is crude but it fails loudly and costs nothing.
 */
test("the logger still redacts the session key and recorded ips", () => {
  const source = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "app.js"),
    "utf8",
  );
  assert.match(source, /redact:/, "the logger must carry a redact block");
  assert.match(source, /x-player-key/, "the session key must be redacted");
  assert.match(source, /last_ip/, "the recorded ip must be redacted");
});
