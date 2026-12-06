// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { assessAdmissions } from "../src/report/admissions.ts";
import type { AttestedStatement } from "../src/report/attestation.ts";
import {
  ed25519Verifier,
  reviewPayload,
  statementPayload,
  statementSha256,
  subjectSha256,
} from "../src/report/attestation.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const SIGNED_RECORD = CORE_RECORDS.find(
  (r) => r.role === "client" && r.level === "must" && r.evidenceMethod === "signed-statement"
);
const EXEC_RECORD = CORE_RECORDS.find(
  (r) => r.role === "client" && r.level === "must" && r.evidenceMethod === "exchange"
);
assert.ok(SIGNED_RECORD && EXEC_RECORD);
const required = { caseId: "executed", requirement: EXEC_RECORD };
const reported = (withStatement: boolean, withExecution: boolean) => {
  const records = withStatement ? [required.requirement, SIGNED_RECORD] : [required.requirement];
  const plan = buildAssessmentPlan({ roles: ["client"], cases: [required], records });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: withExecution
      ? [{ caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] }]
      : [],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  return { report, plan };
};
const intake = {
  roles: ["client"] as const,
  specificationVersion: SPEC_SOURCE.revision,
  completeForm: true,
  accountabilityConfirmed: true,
  reportSubjectId: "app",
  reportSubjectVersion: "1",
  dco: true,
  reproductionVerified: true,
  suiteRevision: "a".repeat(40),
  corporateIdentityAttached: true,
  accessorLegalAttestationAttached: true,
};

test("complete evidence admits; an omitted required executable cites Appendix A 6a and its requirement", () => {
  const good = reported(false, true);
  const yes = assessAdmissions(good.report, intake, { plan: good.plan });
  assert.equal(yes.roles[0]?.registered.eligible, true);
  assert.equal(yes.roles[0]?.verified.eligible, true);
  const bad = reported(false, false);
  const no = assessAdmissions(bad.report, intake, { plan: bad.plan });
  assert.equal(no.roles[0]?.registered.eligible, false);
  assert.ok(
    no.roles[0]?.registered.blockers.some(
      (item) => item.item === "6a" && item.requirementIds.includes(required.requirement.id)
    )
  );
});

test("only freshly screened, independently reviewed residual evidence can close Registered", () => {
  const packet = reported(true, true);
  const signer = generateKeyPairSync("ed25519"),
    reviewer = generateKeyPairSync("ed25519");
  const pins = { party: { id: "app" }, artifactSha256: ["b".repeat(64)], configSha256: "c".repeat(64) };
  const submitted = { ...intake, reportSubjectSha256: subjectSha256(pins) };
  assert.ok(SIGNED_RECORD);
  const fields = {
    signer: "app",
    reviewer: "committee",
    kind: "reviewed" as const,
    statement: "Exact residual duty.",
    requirementIds: [SIGNED_RECORD.id],
    subjectSha256: subjectSha256(pins),
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2026-12-20T00:00:00Z",
  };
  const statement: AttestedStatement = {
    ...fields,
    signature: sign(null, Buffer.from(statementPayload(fields)), signer.privateKey).toString("base64"),
    reviewSignature: sign(null, Buffer.from(reviewPayload(fields)), reviewer.privateKey).toString("base64"),
  };
  const options = {
    plan: packet.plan,
    statements: [statement],
    context: {
      now: new Date("2026-12-01T00:00:00Z"),
      revokedStatementSha256: new Set<string>(),
      subject: pins,
      verifier: ed25519Verifier(
        { app: signer.publicKey.export({ type: "spki", format: "pem" }).toString() },
        { committee: reviewer.publicKey.export({ type: "spki", format: "pem" }).toString() }
      ),
    },
  };
  assert.equal(assessAdmissions(packet.report, submitted, options).roles[0]?.registered.eligible, false);
  assert.equal(
    assessAdmissions(packet.report, submitted, { ...options, allowReviewedResidualForRegistered: true }).roles[0]
      ?.registered.eligible,
    true
  );
  assert.equal(
    assessAdmissions(packet.report, submitted, { ...options, allowReviewedResidualForRegistered: false }).roles[0]
      ?.registered.eligible,
    false
  );
  const revoked = {
    ...options,
    context: { ...options.context, revokedStatementSha256: new Set([statementSha256(fields)]) },
  };
  assert.equal(assessAdmissions(packet.report, submitted, revoked).roles[0]?.registered.eligible, false);
  assert.equal(assessAdmissions(packet.report, intake, options).roles[0]?.registered.eligible, false);
  const wrongScope = { ...fields, requirementIds: [required.requirement.id] };
  const wrongScopePacket: AttestedStatement = {
    ...wrongScope,
    signature: sign(null, Buffer.from(statementPayload(wrongScope)), signer.privateKey).toString("base64"),
    reviewSignature: sign(null, Buffer.from(reviewPayload(wrongScope)), reviewer.privateKey).toString("base64"),
  };
  assert.equal(
    assessAdmissions(packet.report, submitted, { ...options, statements: [wrongScopePacket] }).roles[0]?.registered
      .eligible,
    false
  );
  assert.equal(
    assessAdmissions(packet.report, submitted, { ...options, statements: [{ ...statement, signature: "" }] }).roles[0]
      ?.registered.eligible,
    false
  );
});

test("unexpected required rows and an intake subject mismatch cannot admit a clean report", () => {
  const good = reported(false, true);
  const extra = {
    ...good.report,
    required: [
      ...good.report.required,
      {
        caseId: "not-in-plan",
        requirement: required.requirement,
        outcome: "fail" as const,
        detail: "decoded fixture failure",
        evidence: [{ source: "fixture", observation: "refused" }] as const,
      },
    ],
  };
  const a = assessAdmissions(extra, intake, { plan: good.plan }).roles[0]?.registered;
  assert.equal(a?.eligible, false);
  assert.ok(
    a.blockers.some(({ item, requirementIds }) => item === "6a" && requirementIds.includes(required.requirement.id))
  );
  const b = assessAdmissions(good.report, { ...intake, reportSubjectVersion: "other" }, { plan: good.plan }).roles[0]
    ?.registered;
  assert.equal(b?.eligible, false);
  assert.ok(b.blockers.some(({ item }) => item === "3"));
});

test("malformed evidence and unrecognized roles return cited blockers instead of an eligible role", () => {
  const good = reported(false, true);
  const wrongShape = { ...good.report, spec: undefined } as unknown as typeof good.report;
  const malformed = assessAdmissions(wrongShape, intake, { plan: good.plan });
  assert.deepEqual(malformed.roles, []);
  assert.equal(malformed.inputBlockers.at(0)?.item, "6a");
  const badRoles = { ...intake, roles: ["client", "client"] as const };
  assert.equal(assessAdmissions(good.report, badRoles).inputBlockers.at(0)?.item, "1");
});
