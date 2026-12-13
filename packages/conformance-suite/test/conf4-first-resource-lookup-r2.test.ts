// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import type { LookupOrderCapture, LookupOrderLeg } from "../src/harness/first-resource-lookup.ts";
import { judgeFirstLookupOrder, reviewFirstLookupOrder } from "../src/harness/first-resource-lookup.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

test("first-lookup receipts do not change the stock owner-query matrix or borrow its outward refusals", () => {
  const existing = FAMILY_CASES.resources?.filter((entry) => entry.caseId.includes("filter-rejected-before-declaration"));
  assert.equal(existing?.length, 1);
  assert.deepEqual(
    Object.values(reviewFirstLookupOrder(undefined)).map(({ outcome }) => legacyOutcomeName(outcome)),
    ["not-verified", "not-verified", "not-verified", "not-verified"]
  );
});

test("lookup-order readback accepts only matched traces and distinguishes a lookup before refusal", () => {
  const category = "client-detail-missing-instance";
  const leg = {
    category,
    scopeAlias: "fixture-scope",
    refusal: { requestAlias: "refusal", actor: "client", status: 400, code: "invalid_request", eligibleInstanceCount: 2 },
    trace: {
      requestAlias: "refusal", buildAlias: "fixture-build", scopeAlias: "fixture-scope", phase: "record",
      completeThroughDecision: true, refusalSequence: 10, firstLookupSequence: null,
    },
    control: {
      requestAlias: "control", buildAlias: "fixture-build", fixtureAlias: "fixture", scopeAlias: "fixture-scope",
      phase: "record", status: 200, observedLookup: true,
    },
  } as const satisfies LookupOrderLeg;
  const capture = {
    provenance: "independent-authorized-capture", buildAlias: "fixture-build", fixtureAlias: "fixture", legs: [leg],
  } as const satisfies LookupOrderCapture;
  assert.equal(judgeFirstLookupOrder([category], capture).outcome, "pass");
  assert.equal(judgeFirstLookupOrder(["owner-detail-missing-instance"], capture).outcome, "not-run");
  assert.equal(reviewFirstLookupOrder(capture)["8.13-3"]?.outcome, "not-run");
  assert.equal(
    judgeFirstLookupOrder([category], { ...capture, legs: [{ ...leg, trace: { ...leg.trace, requestAlias: "other" } }] }).outcome,
    "not-run"
  );
  assert.equal(
    judgeFirstLookupOrder([category], { ...capture, legs: [{ ...leg, trace: { ...leg.trace, firstLookupSequence: 9 } }] }).outcome,
    "fail"
  );
  assert.equal(
    judgeFirstLookupOrder([category], { ...capture, legs: [{ ...leg, trace: { ...leg.trace, firstLookupSequence: 11 } }] }).outcome,
    "pass"
  );
  for (const unavailable of [
    { ...leg, refusal: { ...leg.refusal, eligibleInstanceCount: 1 } },
    { ...leg, trace: { ...leg.trace, completeThroughDecision: false } },
    { ...leg, control: { ...leg.control, buildAlias: "foreign-build" } },
  ]) {
    assert.equal(judgeFirstLookupOrder([category], { ...capture, legs: [unavailable] }).outcome, "not-run");
  }
  assert.equal(judgeFirstLookupOrder([category], { ...capture, legs: [leg, leg] }).outcome, "not-run");
});
