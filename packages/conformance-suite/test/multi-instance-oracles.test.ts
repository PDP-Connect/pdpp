// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { multiInstanceNonDecision, observeListFreshness } from "../src/tests/multi-instance.ts";

for (const subject of [
  "The owner detail read without an instance selector",
  "The client detail read without an instance selector",
  "The uncovered-instance detail read",
  "A page of the multi-instance changes_since walk",
]) {
  test(`${subject}: interruptions are inconclusive, protocol replies remain for the case to judge`, () => {
    for (const status of [0, 302, 408, 429, 502, 503, 504]) {
      assert.equal(multiInstanceNonDecision(status, subject, [])?.outcome, "inconclusive");
    }
    for (const status of [200, 400, 404, 410]) {
      assert.equal(multiInstanceNonDecision(status, subject, []), undefined);
    }
  });
}

test("only a decoded list can establish that freshness is absent", () => {
  assert.deepEqual(observeListFreshness({ object: "list", data: [] }), { kind: "absent" });
  for (const malformed of [undefined, null, "garbled", {}, { object: "record", data: [] }, { object: "list" }]) {
    assert.deepEqual(observeListFreshness(malformed), { kind: "unreadable" });
  }
  assert.deepEqual(observeListFreshness({ object: "list", data: [], freshness: null }), {
    kind: "present",
    value: null,
  });
});
