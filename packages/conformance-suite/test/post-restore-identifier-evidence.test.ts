// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { noPostRestoreAllocation } from "../src/tests/lifecycle-recorded-events.ts";

test("a refusal without an observed new allocation does not pass identifier continuity", () => {
  assert.equal(noPostRestoreAllocation([]).outcome, "not-run");
});
