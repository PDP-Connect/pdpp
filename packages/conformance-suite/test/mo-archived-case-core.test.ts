// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  judgeClientScope,
  judgeErasureProcessingApplicability,
  judgeExpansion,
  judgeFilters,
  judgeIneligibleOptionalStream,
  judgeInvalidTimeBounds,
  judgeNarrowedGrant,
  judgeOwnerNarrowing,
  judgePublicBindingFailure,
  judgePurposePresentation,
  judgeTimePresentation,
} from "../src/tests/mo-archived-case-core.ts";

const reviewed = <T,>(observation: T) => ({ binding: "reviewed" as const, observation });
const list = (...keys: string[]) => ({ complete: true, keys });

test("8.12-34 independently judges exact and range lists", () => {
  const baseline = list("a", "b", "c");
  const exact = { expected: list("a"), support: "declared", response: { status: 200, list: list("a") } } as const;
  const range = { expected: list("b"), support: "declared", response: { status: 200, list: list("b") } } as const;
  assert.deepEqual(judgeFilters(reviewed({ baseline, exact, range })), { exact: "pass", range: "pass" });
  assert.deepEqual(judgeFilters(reviewed({ baseline, exact, range: { ...range, response: { status: 200, list: baseline } } })),
    { exact: "pass", range: "fail" });
  assert.deepEqual(judgeFilters(reviewed({
    baseline, exact: { ...exact, support: "absent", response: { status: 400, error: "invalid_request" } }, range,
  })), { exact: "not-applicable", range: "pass" });
  assert.deepEqual(judgeFilters({ binding: "unverified", observation: { baseline, exact, range } }),
    { exact: "not-run", range: "not-run" });
});

test("8.12-35 requires a same-instance list that matches the independently expected limit", () => {
  const capture = { support: "declared", parentMatched: true, status: 200,
    expected: list("child-a"), observed: list("child-a"), requestedLimit: 1,
    otherInstanceWitness: true, allChildrenInParentInstance: true } as const;
  assert.equal(judgeExpansion(reviewed(capture)), "pass");
  assert.equal(judgeExpansion(reviewed({ ...capture, observed: list("child-b"), allChildrenInParentInstance: false })), "fail");
  assert.equal(judgeExpansion(reviewed({ ...capture, observed: list("child-a", "child-b") })), "fail");
  assert.equal(judgeExpansion(reviewed({ ...capture, otherInstanceWitness: false })), "not-run");
});

test("P3-5 does not require reacquisition once the old data is gone", () => {
  const capture = { oldLifecycle: "erase", ownerReviewBound: true, separateNarrowGrant: true,
    oldCopiesExisted: true, oldCopiesRemain: false, acquisitionLogComplete: true, newAcquisitions: [] } as const;
  assert.equal(judgeNarrowedGrant(reviewed(capture)), "pass");
  assert.equal(judgeNarrowedGrant(reviewed({ ...capture, oldCopiesRemain: true })), "fail");
  assert.equal(judgeNarrowedGrant(reviewed({ ...capture, newAcquisitions: ["relabelled-old"] })), "fail");
  assert.equal(judgeNarrowedGrant(reviewed({ ...capture, acquisitionLogComplete: false })), "not-run");
});

test("S12 owner filtering does not change a separately held client grant", () => {
  const capture = { ownerFilter: "narrowed", sameGrant: true, completeGrantComparison: true, unchangedConstraints: true,
    expected: list("a", "b"), actual: list("a", "b") } as const;
  assert.equal(judgeClientScope(reviewed(capture)), "pass");
  assert.equal(judgeClientScope(reviewed({ ...capture, actual: list("a") })), "fail");
  assert.equal(judgeClientScope(reviewed({ ...capture, unchangedConstraints: false })), "fail");
  assert.equal(judgeClientScope(reviewed({ ...capture, ownerFilter: "unsupported" })), "not-run");
});

test("5.R879-2 accepts meaning, not a fixed sentence", () => {
  const capture = { selectedStream: "playlists", meaning: "created", bound: "2026-01-01T00:00:00Z",
    inclusiveLowerBound: true };
  assert.equal(judgeTimePresentation(reviewed(capture)), "pass");
  assert.equal(judgeTimePresentation(reviewed({ ...capture, inclusiveLowerBound: false })), "fail");
  assert.equal(judgeTimePresentation(), "not-run");
});

test("6.R1091-3 accepts either permitted omission branch and checks explicit text separately", () => {
  const capture = { withoutDescription: "appendix-a-description", withDescription: "supplied-description" } as const;
  assert.equal(judgePurposePresentation(reviewed(capture)), "pass");
  assert.equal(judgePurposePresentation(reviewed({ ...capture, withoutDescription: "not-shown" })), "pass");
  assert.equal(judgePurposePresentation(reviewed({ ...capture, withDescription: "wrong" })), "fail");
});

test("6.R1202-4 requires the public binding error, not an optional description", () => {
  const capture = { ownerIndependent: true, wrongOrder: "binding-error", wrongType: "binding-error" } as const;
  assert.equal(judgeInvalidTimeBounds(reviewed(capture)), "pass");
  assert.equal(judgeInvalidTimeBounds(reviewed({ ...capture, wrongType: "changed-bound" })), "fail");
  assert.equal(judgeInvalidTimeBounds(reviewed({ ...capture, ownerIndependent: false })), "not-run");
});

test("6.R1218-1 preserves the binding error without imposing a login ordering", () => {
  const capture = { controlValid: true, failure: "binding-required", redirectedToInvalidDestination: false } as const;
  assert.equal(judgePublicBindingFailure(reviewed(capture)), "pass");
  assert.equal(judgePublicBindingFailure(reviewed({ ...capture, redirectedToInvalidDestination: true })), "fail");
  assert.equal(judgePublicBindingFailure(reviewed({ ...capture, failure: "unobserved" })), "not-run");
});

test("Core R1226 optional selection checks mandatory control separately", () => {
  const capture = { eligibilityEstablished: true, optional: "omitted-with-other-approved-streams",
    whenRequired: "refused" } as const;
  assert.equal(judgeIneligibleOptionalStream(reviewed(capture)), "pass");
  assert.equal(judgeIneligibleOptionalStream(reviewed({ ...capture, optional: "refused" })), "pass");
  assert.equal(judgeIneligibleOptionalStream(reviewed({ ...capture, whenRequired: "issued" })), "fail");
});

test("6.R1250-2 requires the field floor but not optional narrowing controls", () => {
  const capture = { branch: "owner-controls", mandatoryRetained: true, floorsObserved: true,
    approvedChoicesReflected: true, violatesFloor: false } as const;
  assert.equal(judgeOwnerNarrowing(reviewed(capture)), "pass");
  assert.equal(judgeOwnerNarrowing(reviewed({ ...capture, violatesFloor: true })), "fail");
  assert.equal(judgeOwnerNarrowing(reviewed({ ...capture, branch: "fixed-resolved" })), "not-applicable");
});

test("7-1650-0 cannot pass a behavioral claim using metadata alone", () => {
  const capture = { lockedCoreMetadataObserved: true, permissions: "none" } as const;
  assert.equal(judgeErasureProcessingApplicability(reviewed(capture)), "not-applicable");
  assert.equal(judgeErasureProcessingApplicability(reviewed({ ...capture, permissions: "advertised" })), "not-run");
  assert.equal(judgeErasureProcessingApplicability(), "not-run");
});
