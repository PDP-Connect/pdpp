// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import { validateRequest, validateResponse } from "../src/index.ts";

const OPERATION = "refExploreRecordBuckets";

const response = (timeZone: string) => ({
  buckets: [{ count: 1, end: "2026-12-05T08:00:00.000Z", start: "2026-12-04T08:00:00.000Z" }],
  extent: { count: 1, end: "2026-12-05T07:30:00.000Z", start: "2026-12-05T07:30:00.000Z" },
  granularity: "day",
  object: "explore_record_buckets",
  time_zone: timeZone,
});

test("the bucket request takes an IANA time zone, and still takes none", () => {
  assert.deepEqual(validateRequest(OPERATION, { query: {} }), { ok: true });
  assert.deepEqual(validateRequest(OPERATION, { query: { granularity: "day", time_zone: "UTC" } }), { ok: true });
  assert.deepEqual(validateRequest(OPERATION, { query: { granularity: "day", time_zone: "America/Los_Angeles" } }), {
    ok: true,
  });
});

test("the bucket response names the zone the buckets were cut in", () => {
  assert.deepEqual(validateResponse(OPERATION, { body: response("UTC"), status: 200 }), { ok: true, skipped: false });
  assert.deepEqual(validateResponse(OPERATION, { body: response("America/Los_Angeles"), status: 200 }), {
    ok: true,
    skipped: false,
  });
});

test("the bucket response still has to name a zone", () => {
  const { time_zone: _omitted, ...withoutZone } = response("UTC");
  const result = validateResponse(OPERATION, { body: withoutZone, status: 200 });
  assert.equal(result.ok, false);
});
