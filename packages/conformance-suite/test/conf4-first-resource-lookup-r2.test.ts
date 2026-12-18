// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ClientFanInRefusal, LookupCategory, LookupOrderCapture, LookupOrderLeg } from "../src/harness/first-resource-lookup.ts";
import { judgeFirstLookupOrder, LOOKUP_GROUPS, reviewFirstLookupOrder } from "../src/harness/first-resource-lookup.ts";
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

const fixtureBuild = "same-fictional-build";
const fixtureAlias = "same-fictional-fixture";
const fanIn: ClientFanInRefusal =
  { buildAlias: fixtureBuild, requestAlias: "fictional-fan-in-refusal", status: 403, code: "fixture_refused" };
function captureLeg(
  category: LookupCategory, alias: string, actor: "client" | "owner", phase: "record" | "metadata",
): LookupOrderLeg {
  const scopeAlias = "fixture-" + alias + "-scope";
  return {
    category, scopeAlias,
    refusal: { requestAlias: alias + "-refusal", actor, status: 400, code: "invalid_request", eligibleInstanceCount: 2 },
    trace: { requestAlias: alias + "-refusal", buildAlias: fixtureBuild, scopeAlias, phase,
      completeThroughDecision: true, refusalSequence: 10, firstLookupSequence: null },
    control: { requestAlias: alias + "-control", buildAlias: fixtureBuild, fixtureAlias, scopeAlias, phase,
      status: 200, observedLookup: true },
  };
}
const ownerSelector = captureLeg("owner-detail-missing-instance", "owner", "owner", "record");
const clientSelector = captureLeg("client-detail-missing-instance", "client", "client", "record");

function capture(legs: readonly LookupOrderLeg[], refusal?: ClientFanInRefusal): LookupOrderCapture {
  return {
    provenance: "independent-authorized-capture", buildAlias: fixtureBuild, fixtureAlias, legs,
    ...(refusal === undefined ? {} : { clientFanInRefusal: refusal }),
  };
}

test("an evidenced fan-in refusal waives the absent client leg, not the owner or other rules", () => {
  const familyLegs = [...LOOKUP_GROUPS.listExpansion, ...LOOKUP_GROUPS.detailExpansion, ...LOOKUP_GROUPS.filterOrder]
    .map((category) => captureLeg(category, category, "client", "metadata"));
  const legs = [ownerSelector, ...familyLegs];
  const ordinary = reviewFirstLookupOrder(capture(legs));
  const waived = reviewFirstLookupOrder(capture(legs, fanIn));
  const owner = waived["8.13-3"];
  assert.ok(owner?.outcome === "pass");
  assert.ok(owner.evidence.some(({ observation }) => /client selector leg does not apply/u.test(observation)));
  assert.equal(ordinary["8.13-3"]?.outcome, "not-run");
  for (const id of ["8.12-11", "8.L2234a", "RS-9a-lookup-order"]) {
    assert.equal(ordinary[id]?.outcome, "pass", id);
    assert.deepEqual(waived[id], ordinary[id], id);
  }
  assert.equal(reviewFirstLookupOrder(capture([], fanIn))["8.13-3"]?.outcome, "not-run");
  const unmatchedControl = { ...ownerSelector, control: { ...ownerSelector.control, fixtureAlias: "unrelated-fixture" } };
  assert.equal(reviewFirstLookupOrder(capture([unmatchedControl], fanIn))["8.13-3"]?.outcome, "not-run");
});

test("invalid or foreign fan-in evidence does not waive the missing client leg", () => {
  for (const edit of [
    { status: 200 }, { status: 503 }, { status: 400.5 },
    { buildAlias: "different-build" }, { code: "" }, { code: " " }, { requestAlias: "" }, { requestAlias: " " },
  ]) {
    const row = reviewFirstLookupOrder(capture([ownerSelector], { ...fanIn, ...edit }))["8.13-3"];
    assert.ok(row?.outcome === "not-run", JSON.stringify(edit));
    assert.equal(row.reason.code, "control:reviewReceipts.firstLookupOrder");
  }
});

test("a valid fan-in refusal cannot hide an adverse owner trace or any supplied client leg", () => {
  const inverted = (leg: LookupOrderLeg): LookupOrderLeg =>
    ({ ...leg, trace: { ...leg.trace, firstLookupSequence: leg.trace.refusalSequence - 1 } });
  const verdict = (...legs: LookupOrderLeg[]) => reviewFirstLookupOrder(capture(legs, fanIn))["8.13-3"]?.outcome;
  assert.equal(verdict(inverted(ownerSelector)), "fail");
  assert.equal(verdict(ownerSelector, clientSelector), "pass");
  assert.equal(verdict(ownerSelector, inverted(clientSelector)), "fail");
  const unmatched = { ...clientSelector, trace: { ...clientSelector.trace, buildAlias: "unrelated-build" } };
  assert.equal(verdict(ownerSelector, unmatched), "not-run", "a present unmatched client leg is not absent");
  const secondClient = captureLeg("client-detail-missing-instance", "duplicate", "client", "record");
  assert.equal(verdict(ownerSelector, clientSelector, secondClient), "not-run", "multiple supplied client legs are not absent");
});

test("a lookup-order capture that is short names the category it lacks", () => {
  const capture = { provenance: "independent-authorized-capture", buildAlias: "b", fixtureAlias: "f", legs: [] } as const satisfies LookupOrderCapture;
  const result = judgeFirstLookupOrder(["client-detail-missing-instance", "owner-detail-missing-instance"], capture);
  assert.equal(result.outcome, "not-run");
  if (result.outcome === "not-run") {
    assert.match(result.reason.text, /Missing a matched leg: client-detail-missing-instance, owner-detail-missing-instance/u);
    assert.equal(result.reason.code, "control:reviewReceipts.firstLookupOrder");
  }
});

test("a client grant that could not be made says why, in the not-run reason", () => {
  const unavailable = { ...capture([ownerSelector]), clientFanInUnavailable: "the consent page answered 500" };
  const result = judgeFirstLookupOrder(["client-detail-missing-instance", "owner-detail-missing-instance"], unavailable);
  assert.equal(result.outcome, "not-run");
  if (result.outcome === "not-run") assert.match(result.reason.text, /two-instance client grant could not be made: the consent page answered 500/u);
});
