// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import type { FieldLookupCapture } from "../src/harness/field-lookup-trace.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { LookupCategory, LookupOrderCapture, LookupOrderLeg } from "../src/harness/first-resource-lookup.ts";
import { LOOKUP_GROUPS } from "../src/harness/first-resource-lookup.ts";
import type { ResourceReviewReceipts } from "../src/harness/resource-review-receipts.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { selectedRow } from "./legacy-record-kit.ts";

const FIELD = "4.7-15";
const EXPANSION = "8.12-11";
const SELECTOR = "8.13-3";
const FILTER = "8.L2234a";
const FILTER_ALIAS = "RS-9a-lookup-order";
const records = [FIELD, EXPANSION, SELECTOR, FILTER, FILTER_ALIAS];
const fieldCase = "4.7-15/captured-field-denial-before-lookups";
const ordinaryCase = "8.12-11/captured-first-lookup-order";
const wireCaseByRecord = new Map([
  [FILTER, "RS-5b/client-request-predicates-rejected"],
  [FILTER_ALIAS, "RS-9a/filter-rejected-before-declaration"],
]);
const frame = {
  buildAlias: "synthetic-build",
  fixtureAlias: "synthetic-fixture",
  scopeAlias: "synthetic-scope",
} as const;
const provenance = "independent-authorized-capture";
const prerequisite = ["syntax", "active-grant", "stream-authorized", "field-comparison"] as const;

function field(): FieldLookupCapture {
  return {
    ...frame,
    provenance,
    refusal: { requestAlias: "synthetic-field-refusal", status: 403, code: "field_not_granted" },
    trace: {
      ...frame,
      requestAlias: "synthetic-field-refusal",
      completeThroughDecision: true,
      events: prerequisite,
    },
    control: {
      ...frame,
      requestAlias: "synthetic-field-control",
      status: 200,
      events: [...prerequisite, "source-schema", "record-data"],
    },
  };
}

function ordinary(): LookupOrderCapture {
  const legs = Object.values(LOOKUP_GROUPS)
    .flat()
    .map((category): LookupOrderLeg => {
      const selector = category.endsWith("missing-instance");
      const phase = selector ? "record" : "metadata";
      const refusal = "synthetic-refusal-" + category;
      return {
        category,
        scopeAlias: frame.scopeAlias,
        refusal: {
          requestAlias: refusal,
          actor: category === "owner-detail-missing-instance" ? "owner" : "client",
          status: 400,
          code: "invalid_request",
          ...(selector ? { eligibleInstanceCount: 2 } : {}),
        },
        trace: {
          ...frame,
          requestAlias: refusal,
          phase,
          completeThroughDecision: true,
          refusalSequence: 10,
          firstLookupSequence: null,
        },
        control: {
          ...frame,
          requestAlias: "synthetic-control-" + category,
          phase,
          status: 200,
          observedLookup: true,
        },
      };
    });
  return { ...frame, provenance, legs };
}

async function verdicts(reviewReceipts: ResourceReviewReceipts) {
  // This object has a receipt and no product, endpoint, coordinates, credentials or transport.
  const forbidden = () => assert.fail("a passive lookup receipt must not arrange or run a target");
  const family = { kind: "resources", reviewReceipts, beforeCase: forbidden } as unknown as ResourcesFamily;
  const registered = registeredFamilyCaseList();
  const selected = registered.filter(({ caseId }) => caseId === fieldCase || caseId === ordinaryCase);
  assert.equal(selected.length, 2, "canonical resource receipt cases are registered");
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const results = (
    await Promise.all(
      selected.map((testCase) =>
        runFamilyAssertions(testCase, {
          families: { resources: family },
          disposableTarget: { matches: forbidden, open: forbidden },
        })
      )
    )
  ).flat();
  assert.equal(results.length, records.length);
  const report = assessPlan({ subject: { id: "synthetic", version: "0", limits: [] }, plan, results });
  return new Map(
    records.map((id) => {
      const testCase = selected.find(({ requirements }) => requirements.some((duty) => duty.id === id));
      assert.ok(testCase, id);
      const record = testCase.requirements.find((duty) => duty.id === id);
      assert.ok(record, id);
      const assignment = plan.entries.find((entry) => entry.record.id === id);
      assert.ok(assignment?.kind === "cases", id);
      const assigned = assertionId(testCase, record);
      const wire = registered.find(({ caseId }) => caseId === wireCaseByRecord.get(id));
      const planned = assignment.cases.map(({ caseId }) => caseId);
      if (wire) {
        assert.ok(wire.unjudged?.[id], id);
        assert.deepEqual(wire.statementResidue, [id]);
        assert.deepEqual(planned, [assertionId(wire, record), assigned], id);
      } else {
        assert.equal(wireCaseByRecord.has(id), false, id);
        assert.deepEqual(planned, [assigned], id);
      }
      const result = results.find(({ caseId }) => caseId === assigned);
      assert.ok(result, id);
      const row = selectedRow(report.records.find((entry) => entry.record.id === id));
      if (wire && result.outcome !== "fail") {
        assert.notEqual(row.verdict, "pass", "a capture-only fixture is not a complete assessment of the wire case");
      } else {
        assert.equal(row.verdict, result.outcome, id);
      }
      return [id, result] as const;
    })
  );
}

function alter(
  capture: LookupOrderCapture,
  category: LookupCategory,
  edit: (leg: LookupOrderLeg) => LookupOrderLeg
): LookupOrderCapture {
  return { ...capture, legs: capture.legs.map((leg) => (leg.category === category ? edit(leg) : leg)) };
}

test("matched passive captures reach all five canonical rows with one filter observation", async () => {
  const outcomes = await verdicts({ fieldLookupOrder: field(), firstLookupOrder: ordinary() });
  for (const id of records) assert.equal(outcomes.get(id)?.outcome, "pass", id);
  const canonical = outcomes.get(FILTER);
  const alias = outcomes.get(FILTER_ALIAS);
  assert.ok(canonical?.outcome === "pass" && alias?.outcome === "pass");
  assert.deepEqual(canonical.evidence, alias.evidence);
});

test("receipt families cannot substitute for one another, and an absent capture gives no credit", async () => {
  const none = await verdicts({});
  for (const id of records) assert.equal(none.get(id)?.outcome, "not-run", id);
  const onlyField = await verdicts({ fieldLookupOrder: field() });
  assert.equal(onlyField.get(FIELD)?.outcome, "pass");
  for (const id of records.slice(1)) assert.equal(onlyField.get(id)?.outcome, "not-run", id);
  assert.equal((await verdicts({ firstLookupOrder: ordinary() })).get(FIELD)?.outcome, "not-run");
});

test("every expansion quadrant and each selector actor gets its own matched assertion", async () => {
  const capture = ordinary();
  for (const [categories, record] of [
    [[...LOOKUP_GROUPS.listExpansion, ...LOOKUP_GROUPS.detailExpansion], EXPANSION],
    [[...LOOKUP_GROUPS.clientSelector, ...LOOKUP_GROUPS.ownerSelector], SELECTOR],
  ] as const) {
    for (const category of categories) {
      const omitted = { ...capture, legs: capture.legs.filter((leg) => leg.category !== category) };
      assert.equal((await verdicts({ firstLookupOrder: omitted })).get(record)?.outcome, "not-run", category);
    }
  }
});

test("400 wire-only, duplicate, mismatched and incomplete capture cannot score; matched early lookup still fails", async () => {
  const capture = ordinary();
  for (const bad of [
    { ...capture, legs: [] },
    alter(capture, "list-filter", (leg) => ({ ...leg, trace: { ...leg.trace, completeThroughDecision: false } })),
    alter(capture, "list-filter", (leg) => ({ ...leg, trace: { ...leg.trace, buildAlias: "other-build" } })),
    alter(capture, "list-filter", (leg) => ({ ...leg, trace: { ...leg.trace, scopeAlias: "other-scope" } })),
    alter(capture, "list-filter", (leg) => ({
      ...leg,
      control: { ...leg.control, requestAlias: "synthetic-refusal-detail-expand" },
    })),
  ]) {
    const results = await verdicts({ firstLookupOrder: bad });
    assert.equal(results.get(FILTER)?.outcome, "not-run");
    assert.equal(results.get(FILTER_ALIAS)?.outcome, "not-run");
  }
  const early = alter(capture, "list-filter", (leg) => ({
    ...leg,
    trace: { ...leg.trace, firstLookupSequence: 10, completeThroughDecision: false },
    control: { ...leg.control, observedLookup: false },
  }));
  const results = await verdicts({ firstLookupOrder: early });
  assert.equal(results.get(FILTER)?.outcome, "fail");
  assert.equal(results.get(FILTER_ALIAS)?.outcome, "fail");
  assert.equal(results.get(EXPANSION)?.outcome, "pass");
  const unrelatedDuplicate = alter(early, "detail-expand", (leg) => ({
    ...leg,
    control: { ...leg.control, requestAlias: "synthetic-refusal-detail-expand-limit" },
  }));
  assert.equal((await verdicts({ firstLookupOrder: unrelatedDuplicate })).get(FILTER)?.outcome, "fail");
});

test("403 credit needs both observed lookup boundaries and a complete matched denial", async () => {
  const pristine = field();
  const control = pristine.control;
  assert.ok(control);
  for (const bad of [
    { ...pristine, control: { ...control, events: ["source-schema" as const] } },
    { ...pristine, trace: { ...pristine.trace, completeThroughDecision: false } },
    { ...pristine, trace: { ...pristine.trace, buildAlias: "other-build" } },
    { ...pristine, trace: { ...pristine.trace, scopeAlias: "other-scope" } },
    { ...pristine, control: { ...control, requestAlias: pristine.refusal.requestAlias } },
    { ...pristine, refusal: { ...pristine.refusal, status: 400, code: "invalid_request" } },
  ])
    assert.equal((await verdicts({ fieldLookupOrder: bad })).get(FIELD)?.outcome, "not-run");
  const { control: _missing, ...noControl } = pristine;
  for (const step of ["source-schema", "record-data"] as const) {
    const early = {
      ...noControl,
      trace: { ...pristine.trace, completeThroughDecision: false, events: [...prerequisite, step] },
    };
    assert.equal((await verdicts({ fieldLookupOrder: early })).get(FIELD)?.outcome, "fail");
  }
});
