// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { assessPairwiseGrantorPresence } from "../src/tests/authorization-family-grants.ts";

test("a clean ordinary response does not substitute for independently observed representative evidence", () => {
  const result = assessPairwiseGrantorPresence([{}, {}], undefined);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.outcome === "not-run" && result.reason.code, "fixture:representative-grant-presence");
});

test("grantors on any subject-approved grant is a failure even without a representative sample", () => {
  for (const malformedOrdinary of [{ grantors: [] }, { grantors: null }, { grantors: [{ id: "synthetic-grantor" }] }]) {
    assert.equal(assessPairwiseGrantorPresence([{}, malformedOrdinary], undefined).outcome, "fail");
  }
});

test("a positive pair does not erase a contradiction in another observed ordinary grant", () => {
  const representative = { grantors: [{ id: "synthetic-grantor" }] };
  assert.equal(assessPairwiseGrantorPresence([{}], representative).outcome, "pass");
  assert.equal(assessPairwiseGrantorPresence([{ grantors: [] }], representative).outcome, "fail");
  assert.equal(assessPairwiseGrantorPresence([], representative).outcome, "not-run");
});
