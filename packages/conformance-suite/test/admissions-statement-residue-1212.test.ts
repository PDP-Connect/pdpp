// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: admissions and the statement screen disagree. A record whose cases observed and passed the part they
// can see, undecided only for the statement-scoped rest, is closed by the screen (attestation.ts isStatementResidueOnly)
// when a signed statement covers it. Admissions closes it for exactly that screened statement and for nothing less: no
// statement, an unsigned or a wrong-subject statement, or an observed fail leaves it missing. Keys are generated here.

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
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

// Core 4.11-2 (resource server): an executable record (not signed-statement) whose cases see only part of the clause.
const RECORD = requirementRecord("4.11-2");
assert.notEqual(RECORD.evidenceMethod, "signed-statement");
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const PARTY = "Example Foundation";
const SIGNER = "Jane Doe, Head of Engineering, Example Foundation";
const PINS = { party: { id: PARTY }, artifactSha256: [hex("ps")], configSha256: hex("cfg") };
const subject = { id: PARTY, version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const signerKey = generateKeyPairSync("ed25519");
const otherKey = generateKeyPairSync("ed25519");
const programme = generateKeyPairSync("ed25519");
const pem = (key: { readonly publicKey: KeyObject }) =>
  key.publicKey.export({ type: "spki", format: "pem" }).toString();
const context: AttestationContext = {
  now: new Date("2026-12-11T00:00:00Z"),
  subject: PINS,
  verifier: ed25519Verifier({ [SIGNER]: pem(signerKey) }, undefined, { [SIGNER]: PARTY }),
  revokedStatementSha256: new Set(),
};

const residue = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "not-run",
  reason: reason.input("statement-list", "The cases exercise only part of this clause."),
  evidence: [{ source: "case/a", observation: "The server answered as the clause requires." }],
  observedPass: true,
});
const pass = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "pass",
  evidence: [{ source: "case/b", observation: "Exact pass." }],
});
const fail = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "fail",
  detail: "The server answered 500.",
  evidence: [{ source: "case/b", observation: "500" }],
});
const otherInput = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "not-run",
  reason: reason.input("statement-list", "Not observed."),
});

function statement(
  overrides: { readonly signature?: string } = {},
  key = signerKey,
  subjectDigest = subjectSha256(PINS)
): AttestedStatement {
  const body = {
    kind: "self-signed" as const,
    requirementIds: [RECORD.id],
    signer: SIGNER,
    statement: "The statement part of this clause holds.",
    issuedAt: "2026-12-10T00:00:00Z",
    expiresAt: "2027-03-10T00:00:00Z",
    subjectSha256: subjectDigest,
  };
  return {
    ...body,
    signature: sign(null, Buffer.from(statementPayload(body)), key.privateKey).toString("base64"),
    ...overrides,
  };
}

/** The record's admission standing for these results, with these statements attached and screened as the CLI does. */
function blockersFor(
  results: readonly AssertionResult[],
  statements: readonly AttestedStatement[] = [],
  recorded?: string | null
) {
  const cases = results.map(({ caseId }) => ({ caseId, requirement: RECORD }));
  const plan = buildAssessmentPlan({ roles: ["resource-server"], cases, records: [RECORD] });
  const assessed = assessPlan({ subject, plan, results: [...results], suite });
  // The digest the run records of the subject its adapter states (suite.ts); `recorded` overrides it.
  const measured = recorded === null ? assessed : { ...assessed, subjectPinDigest: recorded ?? subjectSha256(PINS) };
  const screened = screenAttestations(measured, statements, { ...context, maxAgeDays: 365 });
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
  const blockers = decision.roles[0]?.registered.blockers ?? [];
  const naming = blockers.filter(({ requirementIds }) => requirementIds.includes(RECORD.id));
  return { naming, accepted: screened.accepted.length };
}

const missing = (naming: { reason: string }[]) =>
  naming.some(({ reason: why }) => why.startsWith("Required executable"));

test("a screened statement closes the statement-scoped rest of an observed pass, as the screen does", () => {
  const { naming, accepted } = blockersFor([residue("a"), pass("b")], [statement()]);
  assert.equal(accepted, 1);
  assert.deepEqual(naming, []);
});

test("the same residue with no statement stays missing", () => {
  const { naming } = blockersFor([residue("a"), pass("b")]);
  assert.ok(missing(naming), JSON.stringify(naming));
});

test("an unsigned statement closes nothing", () => {
  const { naming, accepted } = blockersFor([residue("a")], [statement({ signature: "" })]);
  assert.equal(accepted, 0);
  assert.ok(missing(naming), JSON.stringify(naming));
});

test("a statement signed by a key the trust root does not name closes nothing", () => {
  const { naming, accepted } = blockersFor([residue("a")], [statement({}, otherKey)]);
  assert.equal(accepted, 0);
  assert.ok(missing(naming), JSON.stringify(naming));
});

test("a statement signed for another subject (void) closes nothing", () => {
  const { naming, accepted } = blockersFor([residue("a")], [statement({}, signerKey, hex("another build"))]);
  assert.equal(accepted, 0);
  assert.ok(missing(naming), JSON.stringify(naming));
});

test("a statement never closes a record with an observed fail", () => {
  const { naming } = blockersFor([residue("a"), fail("b")], [statement()]);
  assert.ok(missing(naming), JSON.stringify(naming));
});

test("a statement never closes a record with an undecided case for another reason", () => {
  const { naming } = blockersFor([residue("a"), otherInput("b")], [statement()]);
  assert.ok(missing(naming), JSON.stringify(naming));
});

test("a run that recorded no subject digest takes no statement, as the in-run screen refuses it", () => {
  const { naming } = blockersFor([residue("a"), pass("b")], [statement()], null);
  assert.ok(missing(naming), JSON.stringify(naming));
});

test("a run that recorded another subject's digest takes no statement", () => {
  const { naming } = blockersFor([residue("a"), pass("b")], [statement()], hex("another build"));
  assert.ok(missing(naming), JSON.stringify(naming));
});
