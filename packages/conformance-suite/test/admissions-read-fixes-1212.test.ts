// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risks found by the second read of the admissions changes (rulings/n-controls2-read.md):
// a Not applicable declaration with no evidence excuses a duty (the type asks for one item, a declaration read at run time
// is not checked by it); a statement residue's observed-pass evidence is published with its private sources; and a
// declaration settles a record although one of its cases observed a result (8.L2000b: declared, but its case errored).

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { publicAssessmentReport } from "../src/report/publish.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { inapplicabilityProblem } from "../src/requirements/declared-outcomes.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

const subject = { id: "app", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const programme = generateKeyPairSync("ed25519");

/** The record's report row and admission eligibility for one case result under these declarations. */
function admitted(recordId: string, caseId: string, result: AssertionResult, declarations?: object) {
  const record = requirementRecord(recordId);
  const plan = buildAssessmentPlan({
    roles: [record.role],
    cases: [{ caseId, requirement: record }],
    records: [record],
    ...(declarations && { declarations }),
  } as Parameters<typeof buildAssessmentPlan>[0]);
  const report = assessPlan({ subject, plan, results: [result], suite });
  const facts = {
    roles: [record.role],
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
  const row = report.records.find(({ record: planned }) => planned.id === recordId);
  const registered = assessAdmissions(report, facts, { plan, programmeIntake }).roles[0]?.registered;
  return { report, row, eligible: registered?.eligible, blockers: registered?.blockers ?? [] };
}

const EVIDENCE_MISSING = /evidence/u;
const BLOB_RANGE = requirementRecord("8.L2370a");
const BLOB_TRIGGER = BLOB_RANGE.trigger;
assert.ok(BLOB_TRIGGER.kind === "core-condition");
const declared = (evidence: readonly { source: string; observation: string }[]) => ({
  inapplicable: [
    {
      recordId: BLOB_RANGE.id,
      condition: { coreLine: BLOB_TRIGGER.coreLine, condition: BLOB_TRIGGER.condition },
      evidence,
    },
  ],
});
const NOT_RUN: AssertionResult = {
  caseId: "RS-1/blob-range-support-is-advertised",
  outcome: "not-run",
  reason: reason.input("statement-list", "Not observed."),
};

test("a Not applicable declaration with no evidence excuses nothing", () => {
  const empty = declared([]).inapplicable[0] as never;
  assert.match(inapplicabilityProblem(BLOB_RANGE, empty) ?? "", EVIDENCE_MISSING);
  const { row, eligible } = admitted(BLOB_RANGE.id, NOT_RUN.caseId, NOT_RUN, declared([]));
  assert.notEqual(row?.state, "not-applicable", JSON.stringify(row));
  assert.equal(eligible, false);
});

test("the same declaration with sourced evidence makes the not-run record Not applicable", () => {
  const { row, eligible } = admitted(
    BLOB_RANGE.id,
    NOT_RUN.caseId,
    NOT_RUN,
    declared([{ source: "signed declaration", observation: "No range requests on this deployment." }])
  );
  assert.equal(row?.state, "not-applicable");
  assert.equal(eligible, true);
});

const NON_EXPIRING = requirementRecord("8.L2000b");
assert.deepEqual(NON_EXPIRING.trigger, {
  kind: "optional-capability",
  coreLine: 2000,
  condition: "when the token has no expiration",
  capability: "non-expiring-tokens",
});
const nonExpiringDeclared = {
  inapplicable: [
    {
      recordId: NON_EXPIRING.id,
      condition: { coreLine: 2000, condition: "when the token has no expiration" },
      evidence: [{ source: "signed declaration", observation: "Every token this server issues expires." }],
    },
  ],
};
const AS35 = "AS-35/expires-in-omitted@8.L2000b";

for (const [name, observed] of [
  [
    "failed",
    {
      caseId: AS35,
      outcome: "fail",
      detail: "expires_in present on a token with no expiration.",
      evidence: [{ source: "case", observation: "expires_in: 0" }],
    },
  ],
  ["errored", { caseId: AS35, outcome: "error", reason: reason.suiteError("The token request did not complete.") }],
] as const) {
  test(`a declaration never settles a record whose own case ${name}: the record is missing, the case named`, () => {
    const { row, eligible, blockers } = admitted(
      NON_EXPIRING.id,
      AS35,
      observed as AssertionResult,
      nonExpiringDeclared
    );
    assert.equal(eligible, false, JSON.stringify(row));
    const named = blockers.filter(({ requirementIds }) => requirementIds.includes(NON_EXPIRING.id));
    assert.ok(
      named.some(({ requirementIds }) => requirementIds.length > 0),
      JSON.stringify(blockers)
    );
    assert.ok(
      blockers.some(({ reason: text }) => text.includes(AS35) && text.includes(observed.outcome)),
      JSON.stringify(blockers)
    );
  });
}

test("the declaration still settles the record when its case did not run", () => {
  const { row, eligible } = admitted(
    NON_EXPIRING.id,
    AS35,
    { caseId: AS35, outcome: "not-run", reason: reason.input("statement-list", "Not observed.") },
    nonExpiringDeclared
  );
  assert.equal(row?.state, "not-applicable");
  assert.equal(eligible, true);
});

test("a statement residue's observed-pass evidence is published without a source the implementation statement names", () => {
  const PRIVATE = "relay module, private tree";
  const { report } = admitted(
    "4.11-2",
    "residue",
    {
      caseId: "residue",
      outcome: "not-run",
      reason: reason.input("statement-list", "The cases exercise only part of this clause."),
      evidence: [{ source: PRIVATE, observation: "The server answered as the clause requires." }],
      observedPass: true,
    },
    {
      implementationStatement: {
        schemaVersion: 1,
        implementation: "fixture",
        revision: "r1",
        facts: { relay: [{ source: PRIVATE, observation: "The relay forwards only granted records." }] },
      },
    }
  );
  assert.ok(JSON.stringify(report.required).includes(PRIVATE), "the private report keeps the source");
  const published = publicAssessmentReport(report);
  assert.ok(!JSON.stringify(published.required).includes(PRIVATE), "the published report withholds it");
  assert.ok(JSON.stringify(published.required).includes("The server answered as the clause requires."));
});
