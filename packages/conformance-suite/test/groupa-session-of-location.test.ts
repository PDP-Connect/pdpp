import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionFromParts } from "../src/harness/journey/session-of-location.ts";

const before = "http://app.example/api/review/";
const after = "/review";

test("the session is read with a query, fragment or trailing slash the page fetched", () => {
  assert.equal(sessionFromParts(before, after, `${before}sess-1${after}`), "sess-1");
  assert.equal(sessionFromParts(before, after, `${before}sess-1${after}?lang=en`), "sess-1");
  assert.equal(sessionFromParts(before, after, `${before}sess-1${after}/`), "sess-1");
  assert.equal(sessionFromParts(before, after, `${before}sess-1${after}#top`), "sess-1");
});

test("another address names no session", () => {
  assert.equal(sessionFromParts(before, after, "http://app.example/api/other/sess-1/review"), undefined);
  assert.equal(sessionFromParts(before, after, `${before}sess-1${after}/extra`), undefined);
  assert.equal(sessionFromParts(before, after, `${before}${after}`), undefined);
});
