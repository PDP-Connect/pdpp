// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { assessPairwiseGrantorPresence } from "../src/tests/authorization-family-grants.ts";

test("grants the subject approved that omit grantors satisfy Core 1390", () => {
  const result = assessPairwiseGrantorPresence([{}, {}, {}]);
  assert.equal(result.outcome, "pass");
  assert.match(JSON.stringify(result), /Each of the 3 grants the subject approved omits grantors/u);
});

test("grantors on any subject-approved grant is a failure", () => {
  for (const malformedOrdinary of [{ grantors: [] }, { grantors: null }, { grantors: [{ id: "synthetic-grantor" }] }]) {
    assert.equal(assessPairwiseGrantorPresence([{}, malformedOrdinary]).outcome, "fail");
  }
});

test("no observed grant decides nothing", () => {
  const result = assessPairwiseGrantorPresence([]);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.outcome === "not-run" && result.reason.code, "fixture:issued-grant-observation");
});
