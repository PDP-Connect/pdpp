// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { durabilityWordingWithoutProse } from "../src/tests/durability-wording-evidence.ts";

test("normalized pending-read-propagation is not enough to affirm the owner wording", () => {
  assert.equal(durabilityWordingWithoutProse(true, "pending-read-propagation", "Mismatch").outcome, "not-run");
  assert.equal(durabilityWordingWithoutProse(false, "pending-read-propagation", "Mismatch").outcome, "fail");
});
