// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { durabilityWordingWithoutProse } from "../src/tests/durability-wording-evidence.ts";

test("normalized durability-notice is not enough to affirm the owner wording", () => {
  assert.equal(durabilityWordingWithoutProse(true, "durability-notice", "Mismatch").outcome, "not-run");
  assert.equal(durabilityWordingWithoutProse(false, "durability-notice", "Mismatch").outcome, "fail");
});
