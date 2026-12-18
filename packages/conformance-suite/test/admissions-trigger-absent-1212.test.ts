// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case the clause names in triggerAbsentCaseIds that observed the record's own Core trigger absent decides the record
// does not apply, whatever its other cases did, unless one failed (result.ts triggerMeasuredAbsent). Admissions reads
// the same rule: the observation needs proof and the record's exact trigger, and any failed case still blocks.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

// Core 1819: a resource server MAY authorize a read from a cached introspection result; 7.23-8 binds only one that does.
const RECORD = requirementRecord("7.23-8");
const NAMED = clauseById(RECORD.id)?.triggerAbsentCaseIds?.[0] ?? "";
assert.ok(NAMED && RECORD.trigger.kind !== "unconditional");
const { trigger } = RECORD;
const OTHER = "RS-3/restored-cache-keeps-original-lifetime";
const subject = { id: "rs", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };

const noCache = (
  caseId: string,
  observation = "Every read of the revoked grant was refused; control reads served."
): AssertionResult => ({
  caseId,
  outcome: "not-applicable",
  condition: { coreLine: trigger.coreLine, condition: trigger.condition },
  evidence: [{ source: "reads of the revoked grant beside an unrevoked control", observation }],
});
const errored: AssertionResult = {
  caseId: OTHER,
  outcome: "error",
  reason: reason.suiteError("No deciding observation."),
};
const failed: AssertionResult = {
  caseId: OTHER,
  outcome: "fail",
  detail: "A restored cache extended the original lifetime.",
  evidence: [{ source: "fixture", observation: "Served after the original deadline." }],
};

const programme = generateKeyPairSync("ed25519");
function admitted(results: readonly AssertionResult[]) {
  const cases = [NAMED, OTHER].map((caseId) => ({ caseId, requirement: RECORD }));
  const plan = buildAssessmentPlan({ roles: ["resource-server"], cases, records: [RECORD] });
  const report = assessPlan({ subject, plan, results: [...results], suite });
  const facts = {
    roles: ["resource-server"],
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

test("a named case that measured the trigger absent admits the record, whatever its other cases did", () => {
  const { row, eligible } = admitted([noCache(NAMED), errored]);
  assert.equal(row?.state, "not-applicable", JSON.stringify(row));
  assert.equal(eligible, true);
});

test("a failed case still blocks a record whose trigger was measured absent", () => {
  const { eligible } = admitted([noCache(NAMED), failed]);
  assert.equal(eligible, false);
});

test("the trigger observation needs proof", () => {
  const { eligible } = admitted([noCache(NAMED, " "), errored]);
  assert.equal(eligible, false);
});

test("a case the clause does not name cannot decide the trigger absent", () => {
  const { eligible } = admitted([
    { ...noCache(OTHER) },
    { caseId: NAMED, outcome: "error", reason: reason.suiteError("x") },
  ]);
  assert.equal(eligible, false);
});
