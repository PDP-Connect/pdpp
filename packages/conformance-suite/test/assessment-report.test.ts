// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyAssertionResults } from "../src/report/plan.ts";
import type {
  AssertionPlanItem,
  AssertionResult,
  CaseObservation,
  CaseResult,
  CaseVerdictForRecord,
} from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import type { CoreCondition } from "../src/requirements/catalog.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyRecord } from "./legacy-record-kit.ts";

test("an unconditional Core duty cannot be assessed as not applicable", () => {
  const item: AssertionPlanItem = {
    caseId: "AS-47/recovery-required",
    requirement: {
      id: "AS-47",
      role: "authorization-server",
      coreLine: 1804,
      text: "An authorization request MAY carry one `authorization_details` element of type `https://pdpp.dev/grant-lifecycle`, with `grant_ids` containing a non-empty array of distinct, non-empty grant identifier strings. Every AS MUST support this type and advertise it in `authorization_details_types_supported`. A recovery request MUST contain no other authorization detail and MUST NOT request read or processing authority. The AS MUST reject a malformed or mixed request with `invalid_authorization_details`.",
      level: "must",
      evidenceMethod: "exchange",
      trigger: { kind: "unconditional" },
    },
  };
  const result: AssertionResult = {
    caseId: item.caseId,
    outcome: "not-applicable",
    condition: item.requirement.trigger as CoreCondition,
    evidence: [{ source: "Adapter declaration", observation: "The deployment has no lifecycle recovery." }],
  };
  const report = buildAssessmentReport({
    subject: { id: "test AS", version: "1", limits: [] },
    plan: [item],
    results: [result],
  });
  assert.equal(legacyOutcomeName(legacyRecord(report.records[0]).outcome), "not-verified");
  assert.ok(legacyRecord(report.records[0]).missingInputs.some((input) => input.includes(item.caseId)));
});

const NAMES_EVIDENCE = /evidence/iu;
const conditional: AssertionPlanItem = {
  caseId: "AS-9/par-required",
  requirement: {
    id: "AS-9",
    role: "authorization-server",
    coreLine: 100,
    text: "When the AS supports PAR, it MUST require it.",
    level: "must",
    evidenceMethod: "exchange",
    trigger: { kind: "core-condition", condition: "the AS supports PAR", coreLine: 99 },
  },
};
const notApplicableWith = (evidence: readonly { observation: string; source: string }[]): AssertionResult => {
  const [first, ...rest] = evidence;
  return {
    caseId: conditional.caseId,
    outcome: "not-applicable",
    condition: { condition: "the AS supports PAR", coreLine: 99 },
    evidence: [first as { observation: string; source: string }, ...rest],
  };
};
const assessConditional = (result: AssertionResult) =>
  buildAssessmentReport({ subject: { id: "as", version: "1", limits: [] }, plan: [conditional], results: [result] });

test("not-applicable needs a sourced, nonblank observation; blank evidence leaves the requirement not verified", () => {
  for (const evidence of [
    [{ source: "", observation: "The PAR endpoint is absent." }],
    [{ source: "metadata", observation: "   " }],
  ]) {
    const [record] = assessConditional(notApplicableWith(evidence)).records;
    assert.equal(legacyOutcomeName(legacyRecord(record).outcome), "not-verified", JSON.stringify(evidence));
    assert.match(legacyRecord(record).missingInputs.join(" ") ?? "", NAMES_EVIDENCE);
  }
  const accepted = assessConditional(
    notApplicableWith([{ source: "metadata", observation: "No pushed_authorization_request_endpoint is advertised." }])
  );
  assert.equal(legacyRecord(accepted.records.at(0)).outcome, "not-applicable");
});

const ordinary: AssertionPlanItem = {
  caseId: "AS-9/par-always",
  requirement: {
    id: "AS-9",
    role: "authorization-server",
    coreLine: 100,
    text: "The AS MUST do the thing.",
    level: "must",
    evidenceMethod: "exchange",
    trigger: { kind: "unconditional" },
  },
};
type Evidence = readonly [{ source: string; observation: string }, ...{ source: string; observation: string }[]];
const judged = (outcome: "pass" | "fail", evidence: Evidence): AssertionResult =>
  outcome === "pass"
    ? { caseId: ordinary.caseId, outcome, evidence }
    : { caseId: ordinary.caseId, outcome, detail: "The AS did not.", evidence };
const assessOrdinary = (result: AssertionResult) =>
  buildAssessmentReport({ subject: { id: "as", version: "1", limits: [] }, plan: [ordinary], results: [result] });

function assessLegacyObservation(observation?: CaseObservation, byRecord?: CaseResult["byRecord"]) {
  const item = {
    ...ordinary,
    legacy: { caseId: "AS-9/par-always", ...(byRecord && { perRecord: true }) },
  } satisfies AssertionPlanItem;
  const cases = [item];
  const legacy: CaseResult = {
    caseId: item.legacy.caseId,
    clauseId: "6.1-1",
    assertion: "The fixture returned an error.",
    outcome: "fail",
    ...(observation && { observation }),
    ...(byRecord && { byRecord }),
  };
  return buildAssessmentReport({
    subject: { id: "as", version: "1", limits: [] },
    plan: cases,
    results: legacyAssertionResults({ cases, entries: [], outOfScope: [] }, [legacy]),
  });
}

test("assessment carries supplied assertion kinds and leaves unsupplied kinds absent", () => {
  for (const kind of ["adapter-observed", "protocol-visible"] as const) {
    assert.equal(assessLegacyObservation({ kind }).required[0]?.observation?.kind, kind);
  }
  assert.equal(assessLegacyObservation().required[0]?.observation, undefined);
});

test("assessment lists in-scope review procedures with their pending verdicts", () => {
  const report = assessLegacyObservation();
  assert.equal(report.section9Procedures?.find(({ id }) => id === "C7.each-supported-profile")?.verdict, "not-run");
  assert.ok(!report.section9Procedures?.some(({ id }) => id.startsWith("C8.")));
});

test("assessment carries the deployment supplied for an assertion", () => {
  const deployment = {
    adapterId: "fixture",
    operationSurfaces: ["withdrawal"],
    storageSurfaces: ["grant store"],
    failureDomains: ["process", "disk"],
  };
  assert.deepEqual(
    assessLegacyObservation({ kind: "adapter-observed", deployment }).required[0]?.observation?.deployment,
    deployment
  );
});

test("a record keeps its own observation without borrowing an aggregate kind or deployment", () => {
  const deployment = {
    adapterId: "record-adapter",
    operationSurfaces: ["withdrawal"],
    storageSurfaces: ["grant store"],
    failureDomains: ["disk"],
  };
  const aggregate = { kind: "adapter-observed", deployment: { ...deployment, adapterId: "aggregate-adapter" } } as const;
  const assertObservation = (observation: NonNullable<CaseVerdictForRecord["observation"]>) => {
    const report = assessLegacyObservation(aggregate, { "AS-9": { outcome: "fail", observation } });
    assert.deepEqual(report.required[0]?.observation, observation);
  };
  assertObservation({ deployment });
  assertObservation({ kind: "adapter-observed" });
  assertObservation({ kind: "adapter-observed", deployment });
});

test("a blank pass stays unverified and detail-backed failure stays visible", () => {
  for (const outcome of ["pass", "fail"] as const) {
    const blank: readonly Evidence[] = [
      [{ source: "", observation: "   " }],
      [{ source: "metadata", observation: "  " }],
      [{ source: " ", observation: "Observed." }],
    ];
    for (const evidence of blank) {
      const report = assessOrdinary(judged(outcome, evidence));
      const [record] = report.records;
      assert.equal(legacyRecord(record).outcome, outcome === "pass" ? "not-verified" : "fail");
      if (outcome === "pass") {
        assert.match(legacyRecord(record).missingInputs.join(" ") ?? "", NAMES_EVIDENCE);
      }

      assert.notEqual(report.exitCode, 0);
    }
  }
  const sourced: Evidence = [{ source: "response", observation: "Status 400." }];
  assert.equal(legacyRecord(assessOrdinary(judged("pass", sourced)).records.at(0)).outcome, "pass");
  assert.equal(legacyRecord(assessOrdinary(judged("fail", sourced)).records.at(0)).outcome, "fail");
  // One blank item beside a sourced one is still sourced evidence.
  const mixed: Evidence = [{ source: "", observation: " " }, ...sourced];
  assert.equal(legacyRecord(assessOrdinary(judged("fail", mixed)).records.at(0)).outcome, "fail");
});

test("an empty-evidence pass is downgraded without hiding another case's observed failure", () => {
  const emptyPass = { caseId: ordinary.caseId, outcome: "pass" } as AssertionResult;
  const observedFailure = {
    caseId: "AS-10/other",
    outcome: "fail",
    detail: "bad",
    evidence: [{ source: "wire", observation: "400" }],
  } as AssertionResult;
  const report = buildAssessmentReport({
    subject: { id: "as", version: "1", limits: [] },
    plan: [ordinary, { ...ordinary, caseId: "AS-10/other" }],
    results: [emptyPass, observedFailure],
  });
  assert.equal(
    legacyOutcomeName(report.required.find(({ caseId }) => caseId === ordinary.caseId)?.outcome),
    "not-verified"
  );
  assert.equal(report.required.find(({ caseId }) => caseId === "AS-10/other")?.outcome, "fail");
});

test("detail-backed failures survive while malformed signed and conditional assertions do not abort the report", () => {
  const signed = {
    ...ordinary,
    caseId: "AS-10/malformed-signed-slot",
    requirement: { ...ordinary.requirement, id: "AS-10", evidenceMethod: "signed-statement" as const },
  };
  const report = buildAssessmentReport({
    subject: { id: "fixture", version: "1", limits: [] },
    plan: [ordinary, signed],
    results: [
      { ...judged("fail", [{ source: "", observation: " " }]), caseId: ordinary.caseId },
      { ...judged("fail", [{ source: "fixture", observation: "Unexpected" }]), caseId: signed.caseId },
    ],
  });
  assert.equal(report.required.find(({ caseId }) => caseId === ordinary.caseId)?.outcome, "fail");
  assert.equal(
    legacyOutcomeName(report.required.find(({ caseId }) => caseId === signed.caseId)?.outcome),
    "not-verified"
  );
  assert.equal(report.exitCode, 1);
});
