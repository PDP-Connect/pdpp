// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { freshnessVerdictMembers } from "../src/tests/freshness-verdict.ts";

test("verdict members are identified independently of spelling and data type", () => {
  const entry = { staleness: "high", "is-stale": "yes", verdict: "outdated", freshness_status: false };
  assert.deepEqual(freshnessVerdictMembers(entry), Object.keys(entry));
  assert.deepEqual(freshnessVerdictMembers({ stale: "", isStale: 0, staleness_verdict: {} }), [
    "stale",
    "isStale",
    "staleness_verdict",
  ]);
});
test("ordinary observations and null verdicts do not count", () => {
  assert.deepEqual(freshnessVerdictMembers({ last_success_at: null, status: "completed", stale: null, verdict: undefined }), []);
  assert.deepEqual(freshnessVerdictMembers({ status: "STALE" }), ["status"]);
});
