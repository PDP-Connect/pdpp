// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that measured an absent path (the AS's discovery offers no such path and the AS refused a request on it) decides
// nothing for its record; the record's other cases decide it (result.ts recordFromReading). Admissions reads the same
// rule: such a case neither blocks a record its other cases passed nor passes a record alone.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

// Core 1817: no issuance from restored history. Device-code issuance is one of its paths; a deployment may offer none.
const RECORD = requirementRecord("7.23-5");
const subject = { id: "as", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const pass = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "pass",
  evidence: [{ source: "fixture", observation: "Refused issuance from restored history." }],
});
const absent = (caseId: string, refusal = "POST /device_authorization answered 404."): AssertionResult => ({
  caseId,
  outcome: "not-applicable",
  condition: { coreLine: 2560, condition: "device-code issuance is a deployed issuance or assessment path" },
  evidence: [{ source: "fixture", observation: "No device-code path." }],
  absentPath: {
    path: "device-code issuance",
    discovery: {
      source: "/.well-known/oauth-authorization-server",
      observation: "Names no device_authorization_endpoint.",
    },
    refusal: { source: "POST /device_authorization", observation: refusal },
    gap: "A deployed device-code path.",
  },
});

const programme = generateKeyPairSync("ed25519");
const intake = {
  roles: ["authorization-server"] as const,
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
};

function admitted(results: readonly AssertionResult[]) {
  const cases = [...new Set(results.map(({ caseId }) => caseId))].map((caseId) => ({ caseId, requirement: RECORD }));
  const plan = buildAssessmentPlan({ roles: ["authorization-server"], cases, records: [RECORD] });
  const report = assessPlan({ subject, plan, results: [...results], suite });
  const facts: IntakeFacts = {
    ...intake,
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

test("a passed record with a measured absent path among its cases is admitted", () => {
  const { row, eligible } = admitted([pass("restored-code"), absent("restored-device-code")]);
  assert.ok(row?.state === "selected" && row.verdict === "pass", JSON.stringify(row));
  assert.equal(eligible, true);
});

test("measured absent paths alone decide nothing and are not admitted", () => {
  const { row, eligible } = admitted([absent("restored-device-code")]);
  assert.ok(row?.state === "selected" && row.verdict === "not-run", JSON.stringify(row));
  assert.equal(eligible, false);
});

test("an absent path with no refusal observation is not admitted", () => {
  const { eligible } = admitted([pass("restored-code"), absent("restored-device-code", " ")]);
  assert.equal(eligible, false);
});
