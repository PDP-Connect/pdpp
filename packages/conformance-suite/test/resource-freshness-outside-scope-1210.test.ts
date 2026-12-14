// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { compareObservedSuccessTimes } from "../src/tests/resource-family-freshness.ts";

test("outside-scope stability needs a reported value in both responses", () => {
  const missing = [{ instance_id: "i" }];
  const statedNull = [{ instance_id: "i", last_success_at: null }];
  const reported = [{ instance_id: "i", last_success_at: "2026-12-10T01:00:00Z" }];
  assert.equal(compareObservedSuccessTimes([], []), undefined);
  assert.equal(compareObservedSuccessTimes(missing, missing), undefined);
  assert.equal(compareObservedSuccessTimes(missing, reported), undefined);
  assert.equal(compareObservedSuccessTimes(statedNull, statedNull), true);
  assert.equal(compareObservedSuccessTimes(statedNull, reported), false);
});
