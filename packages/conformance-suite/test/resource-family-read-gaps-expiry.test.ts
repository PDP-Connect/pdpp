// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { Observation } from "../src/tests/resource-family-kit.ts";
import { noteExpiredProjectionCheckpoint } from "../src/tests/resource-family-read-gaps.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Reply = Parameters<typeof noteExpiredProjectionCheckpoint>[1];

const expiry = { error: { type: "gone_error", code: "cursor_expired" } };

test("an expired resumed projection is unresolved, not a failed or successful list", () => {
  const seen = new Observation("captured projection responses");
  seen.expect(true, "another projection was already judged", "");
  assert.equal(noteExpiredProjectionCheckpoint(seen, { status: 410, json: expiry } as Reply, "owner fields"), true);
  assert.equal(legacyOutcomeName(seen.outcome().outcome), "not-verified");
});

test("only the exact decoded expiry status and code mark a resumed projection unresolved", () => {
  for (const [status, json] of [
    [200, { object: "list", has_more: false, data: [] }],
    [400, expiry],
    [410, undefined],
    [410, { error: { type: "gone_error", code: "other_error" } }],
  ] as const) {
    const seen = new Observation("captured projection response");
    assert.equal(noteExpiredProjectionCheckpoint(seen, { status, json } as Reply, "owner fields"), false);
  }
});
