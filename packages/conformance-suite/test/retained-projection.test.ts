// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { adjudicateRetainedProjection } from "../src/tests/retained-projection.ts";

const expected = { id: "row", instance_id: "instance-a", stream: "items", data: { title: "Ordinary item" } };
test("permits unknown envelope members but checks the granted data exactly", () => {
  assert.equal(adjudicateRetainedProjection([expected], [{ ...expected, added_info: 1 }]), "matched");
  assert.equal(adjudicateRetainedProjection([expected], [{ ...expected, data: {} }]), "mismatch");
  assert.equal(adjudicateRetainedProjection([expected], [{ ...expected, data: { ...expected.data, description: "extra" } }]), "mismatch");
});
test("requires one independently identified row for each witness", () => {
  const other = { ...expected, instance_id: "instance-b" };
  assert.equal(adjudicateRetainedProjection([expected, other], [other, expected]), "matched");
  assert.equal(adjudicateRetainedProjection([expected], [other]), "mismatch");
  assert.equal(adjudicateRetainedProjection([expected, other], [expected, expected]), "mismatch");
  assert.equal(adjudicateRetainedProjection([{ id: "row", instance_id: "instance-a" }], [expected]), "fixture-incomplete");
});
