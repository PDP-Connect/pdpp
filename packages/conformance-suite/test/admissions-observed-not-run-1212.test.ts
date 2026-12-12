// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Third read of the admissions changes (rulings/n-controls2-read2.md, H3): a case that stopped Not run can still have
// observed something, a pass of the part it can see (`observedPass`) or a violation it witnessed while it set up. A
// declaration fills only what no case observed, so neither may be dropped under a Not applicable declaration.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

const subject = { id: "app", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const programme = generateKeyPairSync("ed25519");
const RECORD = requirementRecord("8.L2000b");
const CASE = "AS-35/expires-in-omitted@8.L2000b";
const declarations = {
  inapplicable: [
    {
      recordId: RECORD.id,
      condition: { coreLine: 2000, condition: "when the token has no expiration" },
      evidence: [{ source: "signed declaration", observation: "Every token this server issues expires." }],
    },
  ],
};

function admitted(result: AssertionResult) {
  const plan = buildAssessmentPlan({
    roles: [RECORD.role],
    cases: [{ caseId: CASE, requirement: RECORD }],
    records: [RECORD],
    declarations,
  } as unknown as Parameters<typeof buildAssessmentPlan>[0]);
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
  const registered = assessAdmissions(report, facts, { plan, programmeIntake }).roles[0]?.registered;
  return { report, eligible: registered?.eligible, blockers: registered?.blockers ?? [] };
}

const evidence = [{ source: "case", observation: "The server answered the visible part as the clause requires." }] as const;
const OBSERVED: Record<string, AssertionResult> = {
  "an observed partial pass": {
    caseId: CASE,
    outcome: "not-run",
    reason: reason.input("statement-list", "The rest is statement-scoped."),
    evidence: [...evidence],
    observedPass: true,
  },
  "a witnessed violation": {
    caseId: CASE,
    outcome: "not-run",
    reason: reason.blockedBy(RECORD.id, "Set-up witnessed a violation."),
    violation: { recordId: RECORD.id, detail: "expires_in present on a token with no expiration.", evidence: [...evidence] },
  },
};

for (const [name, result] of Object.entries(OBSERVED)) {
  test(`a Not run case with ${name} is kept, and the declaration does not settle its record`, () => {
    const { report, eligible, blockers } = admitted(result);
    assert.ok(
      report.required.some(({ caseId }) => caseId === CASE),
      "the observation is published, not dropped"
    );
    assert.equal(eligible, false);
    assert.ok(
      blockers.some(({ reason: text }) => text.includes(CASE)),
      JSON.stringify(blockers)
    );
  });
}

test("a plain Not run case is still left out, and the declaration settles the record", () => {
  const { report, eligible } = admitted({
    caseId: CASE,
    outcome: "not-run",
    reason: reason.input("statement-list", "Not observed."),
  });
  assert.ok(!report.required.some(({ caseId }) => caseId === CASE));
  assert.equal(eligible, true);
});
