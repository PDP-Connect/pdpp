// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { caseTimeLeftMs, nextSweepPointFits, startCaseTimeLimit } from "../src/harness/case-time-limit.ts";

test("a sweep point that cannot finish in the case's remaining time is not taken", () => {
  assert.equal(nextSweepPointFits(400_000, 60_000), true);
  assert.equal(nextSweepPointFits(80_000, 60_000), false);
  assert.equal(nextSweepPointFits(85_001, 60_000), true);
  assert.equal(nextSweepPointFits(undefined, 60_000), true);
  assert.equal(nextSweepPointFits(1_000, undefined), true);
});

test("caseTimeLeftMs reads the running case's deadline", async () => {
  assert.equal(caseTimeLeftMs(), undefined);
  const limit = startCaseTimeLimit("unit", 60_000);
  try {
    await limit.within(async () => {
      const left = caseTimeLeftMs();
      assert.ok(left !== undefined && left > 50_000 && left <= 60_000);
    });
  } finally {
    limit.end();
  }
});
