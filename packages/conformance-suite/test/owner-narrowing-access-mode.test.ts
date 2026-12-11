// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { retainsAccessModeAfterNarrowing } from "../src/tests/selection-resolution.ts";

test("an issued narrowing preserves the requested access mode", () => {
  assert.equal(retainsAccessModeAfterNarrowing("continuous", "continuous"), true);
  assert.equal(retainsAccessModeAfterNarrowing("single_use", "single_use"), true);
  assert.equal(retainsAccessModeAfterNarrowing("single_use", "continuous"), false);
  assert.equal(retainsAccessModeAfterNarrowing(undefined, "continuous"), false);
  assert.equal(retainsAccessModeAfterNarrowing(undefined, undefined), false);
});
