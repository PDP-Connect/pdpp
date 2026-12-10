// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { horizonPeerKeys } from "../src/tests/resource-family-sync-horizons.ts";

test("late writes and the expected peer rows use only a peer covered by fan-in", () => {
  assert.deepEqual(horizonPeerKeys(true, true, "old", "new"), [], "one grant per instance cannot witness peer rows");
  assert.deepEqual(horizonPeerKeys(true, false, "old", "new"), ["old", "new"], "accepted fan-in still stages the same keys");
  assert.deepEqual(horizonPeerKeys(false, false, "old", "new"), [], "one seeded instance has no peer rows");
});
