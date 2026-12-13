import assert from "node:assert/strict";
import { test } from "node:test";
import { ORGANIZER_QQ_GROUPS, isOrganizer } from "../src/lib/organizer.js";

test("organizer allowlist mirrors the server default", () => {
  assert.deepEqual(ORGANIZER_QQ_GROUPS, ["460309159"]);
});

test("isOrganizer accepts the organizer group only", () => {
  assert.equal(isOrganizer("460309159"), true);
  assert.equal(isOrganizer(460309159), true);
  assert.equal(isOrganizer("  460309159  "), true);
  assert.equal(isOrganizer("1002072430"), false);
});

test("isOrganizer rejects empty and missing values", () => {
  for (const value of [undefined, null, "", "   "]) {
    assert.equal(isOrganizer(value), false, `expected false for ${JSON.stringify(value)}`);
  }
});
