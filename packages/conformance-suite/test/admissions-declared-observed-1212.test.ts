// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A declaration never decides an observed verdict (declared-outcomes.ts): when a declared record's own case observed
// its Core condition absent, the report shows Not applicable by observation. Admissions judges that observation as for
// an undeclared record; the declaration does not turn it into a missing record, and a failed case still blocks.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

const RECORD = requirementRecord("7.21-7");
const { trigger } = RECORD;
assert.ok(trigger.kind === "core-condition");
const CASE = "conditional";
const subject = { id: "app", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const declarations = {
  inapplicable: [
    {
      recordId: RECORD.id,
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
      evidence: [{ source: "the maker's declaration", observation: "The target never takes the action." }] as const,
    },
  ],
};
const observedAbsent = (observation: string): AssertionResult => ({
  caseId: CASE,
  outcome: "not-applicable",
  condition: { coreLine: trigger.coreLine, condition: trigger.condition },
  evidence: [{ source: "requests on the path the condition names", observation }],
});

const programme = generateKeyPairSync("ed25519");
function admitted(result: AssertionResult) {
  const plan = buildAssessmentPlan({
    roles: [RECORD.role],
    cases: [{ caseId: CASE, requirement: RECORD }],
    records: [RECORD],
    declarations,
  });
  const report = assessPlan({ subject, plan, results: [result], suite });
  const facts = {
    roles: [RECORD.role],
    specificationVersion: SPEC_SOURCE.revision,
    completeForm: true,
    accountabilityConfirmed: true,
    reportSubjectId: subject.id,
    reportSubjectVersion: subject.version,
    dco: true,
    reproductionVerified: true,
    suiteRevision: suite.revision,
    corporateIdentityAttached: true,
    accessorLegalAttestationAttached: true,
    reproducedReportSha256: createHash("sha256").update(JSON.stringify(report)).digest("hex"),
    programmePlanSha256: admissionPlanSha256(plan),
  } as IntakeFacts;
  const programmeIntake = {
    maintainerKey: programme.publicKey.export({ type: "spki", format: "pem" }).toString(),
    signature: sign(null, admissionIntakePayload(facts), programme.privateKey).toString("base64"),
  };
  const row = report.records.find(({ record }) => record.id === RECORD.id);
  return { row, eligible: assessAdmissions(report, facts, { plan, programmeIntake }).roles[0]?.registered.eligible };
}

test("a declared record its own case observed Not applicable is admitted on that observation", () => {
  const { row, eligible } = admitted(observedAbsent("The target refused every request on the path."));
  assert.ok(
    row?.state === "not-applicable" && "shownBy" in row.basis && row.basis.shownBy === "observation",
    JSON.stringify(row)
  );
  assert.equal(eligible, true);
});

test("a failed case still blocks a declared record", () => {
  const { eligible } = admitted({
    caseId: CASE,
    outcome: "fail",
    detail: "The target took the action.",
    evidence: [{ source: "fixture", observation: "Observed the action." }],
  });
  assert.equal(eligible, false);
});
