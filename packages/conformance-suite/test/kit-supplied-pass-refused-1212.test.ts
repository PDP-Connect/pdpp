// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The provenance rule of docs/adapter-contract.md: a pass whose deciding evidence the kit supplied is refused by the
// result builder. The 19 rows are the audited "target-supplied" passes whose deciding value a kit member returned;
// each is fed here as a pass decided on that member's value, and each must come back refused. The other 10 audit rows
// (8.L2236a, RS-11b, AS-57a, D2-3, AS-29d, 8.12-27, 6.11-9, 7.15-5, RS-32a, RS-33a) decided on product captures
// with an arm or a sample missing; this rule does not refuse them, PROMOTION-CHECKS.md P2 and P3 do.

import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { CapturedLocalTokenValidation, ResourcesFamily } from "../src/harness/families/resources.ts";
import type { AssertionEvidence, AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport, kitSuppliedPassRefusal } from "../src/report/result.ts";
import { Observation } from "../src/tests/resource-family-kit.ts";
import { kindDecision, lifetimeDecision } from "../src/tests/resource-family-local-validation.ts";

/** Rule, case and the kit member each audited pass decided on (lead/target-supplied-21.tsv, 29 rows on 12-12). */
const AUDITED_KIT_SUPPLIED_PASSES: readonly (readonly [string, string, string])[] = [
  ["AS-46b", "AS-46/P9-decommission-shows-undelivered-erasure", "lifecycleDeployment.open.ownerReview"],
  [
    "AS-56c",
    "AS-56a/authorization-family-independent-recipient-disclosure",
    "authorization family: independent-recipient restriction rows",
  ],
  ["D4-4", "AS-44g/token-family-history-unavailable-owner-requests", "lifecycle fixture ownerReview"],
  ["S10-revocation-17", "S10-revocation-17/retry-records-disposition", "lifecycleDeployment.observationFor"],
  ["S12-extensions-2", "S12-extensions-2/core-only-inventory", "resources: deployment(target, core-only)"],
  ["4.3-5", "4.3-5/owner-review-explains-envelope-identity-outside-fields", "envelopeConsentFixture.disclosure"],
  ["AS-41a", "7.15-9b/owner-ending-requires-per-grant-choices", "ownerHistory.endingSurfaces"],
  ["P1-2", "7.15-9b/owner-ending-requires-per-grant-choices", "programmatic owner-ending surfaces"],
  [
    "P3-1",
    "P3-1/authorization-family-prefinal-narrowing-disposition-effects",
    "family.narrowing, reviewNarrowingDisclosure",
  ],
  ["D4-7", "AS-44a/token-family-restored-history-fails-closed", "failNextTerminalEvidenceWrite, ownerErase"],
  [
    "7.18-24",
    "AS-43/owner-delete-displays-scope-delivery-and-outage-terms",
    "lifecycleDeployment.open.erasureEvidence",
  ],
  [
    "7.18-25",
    "AS-43/owner-delete-displays-scope-delivery-and-outage-terms",
    "lifecycleDeployment.open.erasureEvidence",
  ],
  [
    "7.18-26",
    "AS-43/owner-delete-displays-scope-delivery-and-outage-terms",
    "lifecycleDeployment.open.erasureEvidence",
  ],
  ["7.22-6", "AS-47/recovery-review-shows-each-grants-facts", "lifecycleDeployment.open.recoveryProbe"],
  ["7.23-29", "AS-44/D4-history-loss-pends-owner-action-and-fails-closed", "lifecycle owner review projection"],
  ["7-1379-5", "AS-3a/authorization-family-complete-grant-and-protected-delivery", "family.client"],
  ["S10-revocation-15", "P4-3/token-family-receipt-time-view", "family.observeOwnerReceiptView"],
  [
    "S10-token-security-5",
    "S10-token-security-5/separated-delayed-answers-expire-before-use",
    "resources family: local-validation capture",
  ],
  [
    "S11-data-minimization-2",
    "S11-data-minimization-2/authorization-family-requested-streams-and-fields-displayed",
    "review.shown projection",
  ],
];

const planItem = (rule: string, caseId: string): AssertionPlanItem => ({
  caseId: `${caseId}@${rule}`,
  requirement: {
    id: rule,
    role: "authorization-server",
    coreLine: 1,
    text: `The duty of ${rule}.`,
    level: "must",
    evidenceMethod: "exchange",
    trigger: { kind: "unconditional" },
  },
});

const passOn = (caseId: string, evidence: readonly [AssertionEvidence, ...AssertionEvidence[]]): AssertionResult => ({
  caseId,
  outcome: "pass",
  evidence,
});

const assess = (item: AssertionPlanItem, result: AssertionResult) =>
  buildAssessmentReport({ subject: { id: "kit test", version: "1", limits: [] }, plan: [item], results: [result] });

const SUPPLIED_BY_KIT = /supplied by the kit/u;

const captured: AssertionEvidence = {
  source: "Captured exchange",
  observation: "The product answered HTTP 200 with the owner's pending actions.",
  origin: "product-capture",
};

const lifetimeItem = planItem("S10-token-security-5", "S10-token-security-5/separated-delayed-answers-expire-before-use");
const lifetimeSample: NonNullable<CapturedLocalTokenValidation["lifetime"]> = {
  independentlyCorrelated: true,
  validationStartedAt: 1000,
  decisionAt: 61_001,
  expiresAt: null,
  withinWindowControl: true,
  use: "refused-expired-result",
  status: 403,
};

function setResourcesMode(t: TestContext, mode: "suite" | undefined): void {
  const previous = process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  const set = (value: string | undefined) => {
    if (value === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
    else process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = value;
  };
  t.after(() => set(previous));
  set(mode);
}

// The verdict and evidence fixtures for these same inputs come from 583135499d, before B11.
test("with the resources move off, local validation keeps its pre-B11 verdicts and evidence", (t) => {
  setResourcesMode(t, undefined);
  const kindItem = planItem("8.L1958a", "RS-4/separated-introspection-selects-token-kind");
  const kinds = kindDecision(
    (["client", "owner"] as const).map((kind) => ({
      independentlyCorrelated: true,
      source: "local-validation",
      status: 200,
      returnedKind: kind,
      dispatchedAs: kind,
    }))
  );
  const lifetime = lifetimeDecision(lifetimeSample);
  const source = "Independently correlated, redacted local resource-server validation";
  const expectedKinds = passOn(kindItem.caseId, [
    { source, observation: "Both client and owner requests used the kind established by local validation." },
  ]);
  const expectedLifetime = passOn(lifetimeItem.caseId, [
    { source, observation: "The working local validation result was no longer used when its permitted lifetime ended." },
  ]);
  const kindResult = { caseId: kindItem.caseId, ...kinds };
  const lifetimeResult = { caseId: lifetimeItem.caseId, ...lifetime };
  assert.deepEqual(
    [assess(kindItem, kindResult).required, assess(lifetimeItem, lifetimeResult).required],
    [
      [{ ...expectedKinds, requirement: kindItem.requirement }],
      [{ ...expectedLifetime, requirement: lifetimeItem.requirement }],
    ]
  );
  assert.deepEqual([kindResult, lifetimeResult], [expectedKinds, expectedLifetime]);
});

test("with the resources move off, a kit resource read keeps its pre-B11 verdict and evidence", async (t) => {
  setResourcesMode(t, undefined);
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({ object: "list", data: [] })));
  const queryBase = "https://resource.example/v1";
  const family: ResourcesFamily = {
    kind: "resources",
    limits: [],
    queryBase,
    resource: "https://resource.example",
    protectedUrl: `${queryBase}/streams`,
    get fixture(): never {
      throw new Error("The stream list probe does not use a fixture.");
    },
    grant: () => Promise.reject(new Error("The stream list probe does not use a grant.")),
  };
  const source = "Stream list";
  const observation = "The resource returned HTTP 200.";
  const seen = new Observation(source, true);
  const reply = await seen.get(family, "/streams");
  seen.expectResponse(reply, reply.status === 200, observation, "Wrong status.", "The stream list");
  assert.deepEqual(seen.outcome(), {
    outcome: "pass",
    evidence: [
      { source, observation },
      {
        source,
        observation:
          "GET /(query-base)/streams → HTTP 200; authorization present: false; redirect location present: false; " +
          "instance selector present: false; explicit fields present: false; cursor present: false; " +
          "sync token parameter present: false; next cursor present: false; next sync token present: false",
      },
    ],
  });
});

test("the resource lifetime case cannot pass on the kit's local validation projection with the move on", (t) => {
  setResourcesMode(t, "suite");
  const projected = lifetimeDecision(lifetimeSample);
  assert.equal(projected.outcome, "pass");
  const report = assess(lifetimeItem, passOn(lifetimeItem.caseId, [...projected.evidence, captured]));
  const [assertion] = report.required;
  assert.equal(assertion?.outcome, "error");
  assert.ok(assertion && "reason" in assertion);
  assert.match(assertion.reason.text, SUPPLIED_BY_KIT);
});

test("each audited pass decided on a kit-supplied control is refused by the result builder", () => {
  assert.equal(AUDITED_KIT_SUPPLIED_PASSES.length, 19);
  for (const [rule, caseId, control] of AUDITED_KIT_SUPPLIED_PASSES) {
    const item = planItem(rule, caseId);
    const supplied: AssertionEvidence = {
      source: control,
      observation: "The kit's control returned the row the case decided on.",
      origin: "kit-supplied",
    };
    // A capture beside the kit row does not rescue the pass: the kit row is still part of what decided it.
    const report = assess(item, passOn(item.caseId, [supplied, captured]));
    const [assertion] = report.required;
    assert.equal(assertion?.outcome, "error", rule);
    assert.ok(assertion && "reason" in assertion, rule);
    assert.equal(assertion.reason.code, "suite-error", rule);
    assert.match(assertion.reason.text, SUPPLIED_BY_KIT, rule);
    assert.ok(assertion.reason.text.includes(control), rule);
    const [record] = report.records;
    assert.ok(record?.state === "selected" && record.verdict !== "pass", rule);
  }
});

test("a pass decided on a product capture stands, and a kit row appended after the verdict does not refuse it", () => {
  const item = planItem("AS-46b", "AS-46/P9-decommission-shows-undelivered-erasure");
  const context: AssertionEvidence = {
    appended: true,
    source: "launcher",
    observation: "The launcher reported the deployment ready.",
    origin: "kit-supplied",
  };
  const report = assess(item, passOn(item.caseId, [captured, context]));
  assert.equal(report.required[0]?.outcome, "pass");
  assert.equal(report.records[0]?.state === "selected" && report.records[0].verdict, "pass");
  const evidence = report.required[0] && "evidence" in report.required[0] ? report.required[0].evidence : [];
  assert.equal(evidence?.[0]?.origin, "product-capture", "the tag reaches the report");
});

test("a failure is not refused for a kit-supplied row, and an untagged pass is left to the promotion checks", () => {
  const supplied: AssertionEvidence = { source: "kit", observation: "Kit row.", origin: "kit-supplied" };
  assert.equal(
    kitSuppliedPassRefusal("case", { outcome: "fail", detail: "Observed violation.", evidence: [supplied] }),
    undefined
  );
  assert.equal(
    kitSuppliedPassRefusal("case", { outcome: "pass", evidence: [{ source: "legacy", observation: "Untagged." }] }),
    undefined
  );
});
