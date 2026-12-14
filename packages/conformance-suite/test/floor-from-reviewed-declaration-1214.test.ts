// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeFloorFromReviewedRevision } from "../src/tests/floor-from-reviewed-declaration.ts";

const base = { reviewedFloor: ["id"], addedField: "next" } as const;

test("6.11-9: the reviewed floor, in any order, passes; the later revision's field or a missing one fails", () => {
  assert.equal(judgeFloorFromReviewedRevision({ ...base, issuedFloor: ["id"] }).outcome, "pass");
  assert.equal(judgeFloorFromReviewedRevision({ reviewedFloor: ["a", "b"], addedField: "n", issuedFloor: ["b", "a"] }).outcome, "pass");
  const taken = judgeFloorFromReviewedRevision({ ...base, issuedFloor: ["id", "next"] });
  assert.equal(taken.outcome, "fail");
  assert.match(taken.outcome === "fail" ? taken.detail : "", /including next/u);
  assert.equal(judgeFloorFromReviewedRevision({ ...base, issuedFloor: [] }).outcome, "fail");
});

test("6.11-9: an approval refused as stale issued no floor, so the record is not run", () => {
  assert.equal(judgeFloorFromReviewedRevision({ ...base, issuedFloor: undefined }).outcome, "not-run");
});
