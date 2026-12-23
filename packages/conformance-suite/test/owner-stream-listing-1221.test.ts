// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { listsInventoryOnce } from "../src/tests/resource-family-sync-retention.ts";

test("the owner's stream listing names each inventoried stream once; a stream written later may be listed, but only once", () => {
  const matches = (listed: readonly string[]) => listsInventoryOnce(listed, ["b", "a"], ["later"]);
  assert.ok(matches(["a", "b"]));
  assert.ok(matches(["a", "later", "b"]));
  assert.ok(!matches(["a", "later", "b", "later"]));
  assert.ok(!matches(["a", "a", "b"]));
  assert.ok(!matches(["a"]));
  assert.ok(!matches(["a", "b", "other"]));
});
