// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { reason } from "../src/report/verdict.ts";
import { retainedDisplayBinding } from "../src/tests/authorization-family-review.ts";

test("a retained approval contradiction survives an independently missing display capture", () => {
  const unavailable = { outcome: "not-run" as const, reason: reason.fixture("rendered-owner-review", "A rendered review.") };
  assert.equal(retainedDisplayBinding(unavailable, true, true).outcome, "fail");
  assert.deepEqual(retainedDisplayBinding(unavailable, false, true), unavailable);
});
