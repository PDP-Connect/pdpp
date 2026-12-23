// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  expansionStaysInParentInstance,
  hasComparableOwnerSortWitness,
  hasOptionalTypedRangeBoundaries,
  hasOtherInstanceWitness,
  matchesOwnerRange,
  ownerRangeWitness,
  refusedMixedOwnerProjection,
} from "../src/tests/resource-family-owner-query.ts";

test("the view/fields conflict requires a 400 with no records, not an error name", () => {
  assert.equal(refusedMixedOwnerProjection(400, 0), true);
  assert.equal(refusedMixedOwnerProjection(400, 1), false);
  for (const status of [200, 403, 429, 503]) {
    assert.equal(refusedMixedOwnerProjection(status, 0), false);
  }
});

test("a baseline supplies the exact date-time bound and instance/key witnesses", () => {
  const earlier = { instance_id: "a", id: "repeated", data: { created_at: "2026-02-01T00:00:00.0001Z" } };
  const atBound = { instance_id: "b", id: "repeated", data: { created_at: "2026-02-01T01:00:00.0002+01:00" } };
  const tied = { instance_id: "a", id: "second", data: { created_at: "2026-02-01T00:00:00.00020Z" } };
  const invalid = { instance_id: "a", id: "missing", data: { created_at: "2026-02-30T00:00:00Z" } };
  const witness = ownerRangeWitness([atBound, tied, earlier, invalid]);
  assert.ok(witness);
  assert.equal(witness.lower, atBound.data.created_at);
  assert.equal(matchesOwnerRange([atBound, tied], witness.identities), true);
  assert.equal(matchesOwnerRange([earlier, tied], witness.identities), false);
  assert.equal(matchesOwnerRange([atBound, tied, invalid], witness.identities), false);
  assert.equal(matchesOwnerRange([], []), false);
  assert.equal(ownerRangeWitness([atBound, tied, invalid]), undefined);
});

test("extra date-only operator comparisons are used only when both operators are declared", () => {
  assert.equal(hasOptionalTypedRangeBoundaries("date", ["gte", "lt"]), false);
  assert.equal(hasOptionalTypedRangeBoundaries("date", ["gte", "lt", "gt"]), false);
  assert.equal(hasOptionalTypedRangeBoundaries("date", ["gte", "lt", "lte"]), false);
  assert.equal(hasOptionalTypedRangeBoundaries("date", ["gte", "lt", "gt", "lte"]), true);
  assert.equal(hasOptionalTypedRangeBoundaries("date-time", ["gte", "lt", "gt", "lte"]), false);
});

test("instance identity distinguishes the same canonical key in two instances", () => {
  const local = { id: "same-key", instance_id: "a" };
  const other = { id: "same-key", instance_id: "b" };
  assert.equal(hasOtherInstanceWitness([local, other], "same-key", "a"), true);
  assert.equal(hasOtherInstanceWitness([local], "same-key", "a"), false);
  assert.equal(expansionStaysInParentInstance("a", [local]), true);
  assert.equal(expansionStaysInParentInstance("a", [local, other]), false);
  assert.equal(expansionStaysInParentInstance("a", []), false);
});

test("empty, singleton and repeated sort IDs do not witness an order", () => {
  assert.equal(hasComparableOwnerSortWitness([]), false);
  assert.equal(hasComparableOwnerSortWitness(["a"]), false);
  assert.equal(hasComparableOwnerSortWitness(["a", "a"]), false);
  assert.equal(hasComparableOwnerSortWitness(["a", "b"]), true);
});
