// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a signed statement stands in for a rule it does not name. A statement row binds to its rule id: the
// report row for a signed-statement record reads Not run whatever is attached (result.ts statementSlot), and admissions
// counts it only for a screened statement that names that rule id and this subject (attestation.ts closedSlots,
// admissions.ts screenedSlots). No statement, a statement for another rule id, or an unbound statement (signed for
// another subject, or unsigned) leaves the record pending. The same holds for the statement-scoped rest of an observed
// pass. Keys are generated here.

import assert from "node:assert/strict";
import type { KeyObject } from "node:crypto";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import type { AttestationContext, AttestedStatement } from "../src/report/attestation.ts";
import { ed25519Verifier, screenAttestations, statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult, AssessmentReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

// Core 6.9-6-rs: a signed-statement record. Core 4.11-2: an executable record whose cases see only part of its clause.
const SLOT = requirementRecord("6.9-6-rs");
const RESIDUE = requirementRecord("4.11-2");
assert.equal(SLOT.evidenceMethod, "signed-statement");
assert.notEqual(RESIDUE.evidenceMethod, "signed-statement");
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const PARTY = "Example Foundation";
const SIGNER = "Jane Doe, Head of Engineering, Example Foundation";
const PINS = { party: { id: PARTY }, artifactSha256: [hex("ps")], configSha256: hex("cfg") };
const subject = { id: PARTY, version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const signerKey = generateKeyPairSync("ed25519");
const programme = generateKeyPairSync("ed25519");
const pem = (key: { readonly publicKey: KeyObject }) =>
  key.publicKey.export({ type: "spki", format: "pem" }).toString();
const context: AttestationContext = {
  now: new Date("2026-12-11T00:00:00Z"),
  subject: PINS,
  verifier: ed25519Verifier({ [SIGNER]: pem(signerKey) }, undefined, { [SIGNER]: PARTY }),
  revokedStatementSha256: new Set(),
};

function statement(
  requirementIds: readonly string[],
  { subjectDigest = subjectSha256(PINS), signed = true } = {}
): AttestedStatement {
  const body = {
    kind: "self-signed" as const,
    requirementIds: [...requirementIds],
    signer: SIGNER,
    statement: "The statement part of this clause holds.",
    issuedAt: "2026-12-10T00:00:00Z",
    expiresAt: "2027-03-10T00:00:00Z",
    subjectSha256: subjectDigest,
  };
  const signature = signed
    ? sign(null, Buffer.from(statementPayload(body)), signerKey.privateKey).toString("base64")
    : "";
  return { ...body, signature };
}

const residue: AssertionResult = {
  caseId: "a",
  outcome: "not-run",
  reason: reason.input("statement-list", "The cases exercise only part of this clause."),
  evidence: [{ source: "case/a", observation: "The server answered as the clause requires." }],
  observedPass: true,
};

/** The record's report row and admission blockers, with these statements screened as the CLI does. */
function assessed(record: RequirementRecord, statements: readonly AttestedStatement[]) {
  const results = record === RESIDUE ? [residue] : [];
  const cases = results.map(({ caseId }) => ({ caseId, requirement: record }));
  const plan = buildAssessmentPlan({ roles: ["resource-server"], cases, records: [record] });
  const run = { ...assessPlan({ subject, plan, results, suite }), subjectPinDigest: subjectSha256(PINS) };
  const screened = screenAttestations(run, statements, { ...context, maxAgeDays: 365 });
  const report: AssessmentReport = screened.report;
  const facts = {
    roles: ["resource-server"] as const,
    specificationVersion: SPEC_SOURCE.revision,
    completeForm: true,
    accountabilityConfirmed: true,
    reportSubjectId: subject.id,
    reportSubjectVersion: subject.version,
    reportSubjectSha256: subjectSha256(PINS),
    dco: true,
    reproductionVerified: true,
    suiteRevision: suite.revision,
    reproducedReportSha256: createHash("sha256").update(JSON.stringify(report)).digest("hex"),
    programmePlanSha256: admissionPlanSha256(plan),
  } as unknown as IntakeFacts;
  const programmeIntake = {
    maintainerKey: pem(programme),
    signature: sign(null, admissionIntakePayload(facts), programme.privateKey).toString("base64"),
  };
  const decision = assessAdmissions(report, facts, { plan, programmeIntake, statements, context });
  const row = report.records.find((item) => item.record.id === record.id);
  const blockers = (decision.roles[0]?.registered.blockers ?? []).filter(({ requirementIds }) =>
    requirementIds.includes(record.id)
  );
  return { row, blockers };
}

const readsNotRun = (row: ReturnType<typeof assessed>["row"]) =>
  row?.state === "selected" && row.verdict === "not-run" && row.evidenceMode !== "observed";

/** Each case names the statements attached for a record `own`, beside another record `other`. */
const UNBOUND = [
  ["no statement", () => []],
  ["a statement for another rule id", (_own: string, other: string) => [statement([other])]],
  [
    "an unbound statement signed for another subject",
    (own: string) => [statement([own], { subjectDigest: hex("another build") })],
  ],
  ["an unbound unsigned statement", (own: string) => [statement([own], { signed: false })]],
] as const satisfies readonly (readonly [string, (own: string, other: string) => AttestedStatement[]])[];

for (const [label, attach] of UNBOUND) {
  test(`a statement row with ${label} reads Not run and is not admitted`, () => {
    const { row, blockers } = assessed(SLOT, attach(SLOT.id, RESIDUE.id));
    assert.ok(readsNotRun(row), JSON.stringify(row));
    assert.notDeepEqual(blockers, [], JSON.stringify(row));
  });
  test(`the statement-scoped rest of an observed pass with ${label} stays open`, () => {
    const { row, blockers } = assessed(RESIDUE, attach(RESIDUE.id, SLOT.id));
    assert.ok(row?.state === "selected" && row.verdict === "not-run", JSON.stringify(row));
    assert.notDeepEqual(blockers, [], JSON.stringify(row));
  });
}

test("a statement row with a bound statement reads as before: Not run, and admitted on the screened statement", () => {
  const { row, blockers } = assessed(SLOT, [statement([SLOT.id])]);
  assert.ok(readsNotRun(row), JSON.stringify(row));
  assert.deepEqual(blockers, []);
});

test("the statement-scoped rest of an observed pass with a bound statement is closed, as before", () => {
  const { blockers } = assessed(RESIDUE, [statement([RESIDUE.id])]);
  assert.deepEqual(blockers, []);
});
