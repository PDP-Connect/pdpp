// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { bindRetainedOwnerFloor } from "../src/harness/families/retained-owner-floor.ts";

test("retained empty floors must be observed on the exact approved grant", () => {
  const record = (streams: readonly object[], grant_id = "fixture-grant", review_digest = "fixture-review") =>
    ({ grant_id, evidence: { streams, review_digest } });
  const read = (value: ReturnType<typeof record>) => bindRetainedOwnerFloor(value, "fixture-grant", "fixture-review");
  assert.deepEqual(read(record([{ name: "fixture", required_fields: [] }]))?.floor, { stream: "fixture", requiredFields: [] });
  assert.equal(read(record([{ name: "fixture" }]))?.floor, null);
  assert.equal(read(record([{ name: "fixture", required_fields: [] }, { name: "fixture" }]))?.floor, null);
  assert.equal(read(record([{ name: "fixture", required_fields: [] }], "other-grant")), null);
  assert.equal(read(record([{ name: "fixture", required_fields: [] }], "fixture-grant", "other-review")), null);
});
