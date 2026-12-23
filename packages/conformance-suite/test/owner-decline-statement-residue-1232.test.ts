// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the suite asks for a signed statement and then refuses it. A request that only the declaration makes
// invalid, deferred to the owner's review and ended for the client as an owner decline, passed the part the suite can see
// (Core 1222, 1228); a statement covers the entry points it cannot. Any other end must leave the record open.

import assert from "node:assert/strict";
import { test } from "node:test";
import { isStatementResidueOnly } from "../src/report/attestation.ts";
import type { AssertionOutcome, AssessedAssertion } from "../src/report/result.ts";
import { INPUT, reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import type { Deferral } from "../src/tests/authorization-family-support.ts";
import { combineOutcomes, deferralOutcome } from "../src/tests/authorization-family-support.ts";

const requirement = requirementRecord("6.11-14");
const closable = (outcome: AssertionOutcome) =>
  isStatementResidueOnly([{ caseId: "case", requirement, ...outcome } as unknown as AssessedAssertion]);
const deferred = (ended: readonly string[], observed: readonly string[] = ["pushed authorization request"]): Deferral => ({
  outcome: "undecided",
  observed,
  ended,
  undecided: [],
});
const outcomeOf = (...deferrals: readonly Deferral[]) =>
  deferralOutcome(deferrals, "fixture", { scope: "owner", source: "inert fixture" });
const DECLINE = "pushed authorization request: HTTP 302, callback error access_denied";

test("a deferral that ended as an owner decline is not a pass, and a signed statement can cover the rest", () => {
  const outcome = outcomeOf(deferred([DECLINE]), deferred([DECLINE]));
  assert.equal(outcome.outcome, "not-run");
  assert.ok(closable(outcome));
});

test("a deferral that ended another way, or that nobody saw end, stays open to no statement", () => {
  const ends = ["pushed authorization request: HTTP 302, callback error invalid_request", "pushed authorization request: HTTP 200"];
  for (const end of ends) {
    assert.ok(!closable(outcomeOf(deferred([DECLINE]), deferred([end]))), end);
  }
  assert.ok(!closable(outcomeOf(deferred([]))));
  assert.ok(!closable(outcomeOf(deferred([], []))));
});

test("a gap no statement can cover is not hidden by one it can", () => {
  const residue = outcomeOf(deferred([DECLINE]));
  const gap: AssertionOutcome = { outcome: "not-run", reason: reason.input(INPUT.statementList, "another part") };
  assert.ok(!closable(combineOutcomes([residue, gap])));
  assert.ok(!closable(combineOutcomes([gap, residue])));
  assert.ok(closable(combineOutcomes([residue, residue])));
});
