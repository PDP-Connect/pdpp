// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { preservesProjectedRecordIds } from "../src/tests/resource-family-reads.ts";

test("a narrower projection preserves complete record membership", () => {
  const baseline = ["a", "b"];
  assert.equal(preservesProjectedRecordIds(baseline, [{ id: "a" }, { id: "b" }]), true);
  assert.equal(preservesProjectedRecordIds(baseline, [{ id: "a" }]), false);
  assert.equal(preservesProjectedRecordIds(baseline, [{ id: "a" }, { id: "a" }]), false);
});
