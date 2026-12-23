// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { sameRetainedEnd } from "../src/tests/lifecycle-retention-reports.ts";

test("an owner can see the same retained date-time in a valid alternate form", () => {
  assert.equal(sameRetainedEnd("2026-12-22T03:04:05-06:00", "2026-12-22T09:04:05.000Z"), true);
  assert.equal(sameRetainedEnd("2026-12-22T09:04:05Z", "2026-12-22T09:04:05.000Z"), true);
});

test("the retained end cannot change its instant, reported event, or form", () => {
  assert.equal(sameRetainedEnd("2026-12-22T09:04:05.000001Z", "2026-12-22T09:04:05Z"), false);
  assert.equal(sameRetainedEnd("2026-12-22T09:04:05", "2026-12-22T09:04:05Z"), false);
  assert.equal(sameRetainedEnd("event: audit closes", "event: audit closes"), true);
  assert.equal(sameRetainedEnd("event: audit starts", "event: audit closes"), false);
  assert.equal(sameRetainedEnd("event:audit closes", "event: audit closes"), true);
  assert.equal(sameRetainedEnd("event:audit starts", "event: audit closes"), false);
  assert.equal(sameRetainedEnd("audit closes", "event: audit closes"), false);
  assert.equal(sameRetainedEnd("event:", "event: audit closes"), false);
  assert.equal(sameRetainedEnd("event: unknown", "unknown"), false);
  assert.equal(sameRetainedEnd("unknown", "unknown"), true);
});
