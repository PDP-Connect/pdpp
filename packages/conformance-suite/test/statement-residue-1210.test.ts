// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a signed statement upgrades or hides a measured verdict. For a record decided by an exchange whose
// case observed and passed the part it can see, the statement-scoped rest may be attested. The observed part keeps its
// outcome and evidence, the statement part is listed apart as attested, and a record with any other undecided case or
// a failed case is not touched. Keys here are generated in the test; no real key appears anywhere.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";
import { assessmentView } from "../src/report/assessment-view.ts";
import type { AttestationContext, AttestedStatement } from "../src/report/attestation.ts";
import { ed25519Verifier, screenAttestations, statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import type { AssessmentPlan } from "../src/report/plan.ts";
import { assessPlan } from "../src/report/plan.ts";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const key = generateKeyPairSync("ed25519");
const SUBJECT = {
  party: { id: "Example Foundation" },
  artifactSha256: [hex("ps"), hex("account")],
  configSha256: hex("cfg"),
};
const found = CORE_RECORDS.find(({ id }) => id === "4.11-2");
assert.ok(found);
const record = found;
assert.notEqual(record.evidenceMethod, "signed-statement");

const item = (caseId: string): AssertionPlanItem => ({ caseId, requirement: record });
const residue = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "not-run",
  reason: reason.input("statement-list", "The cases exercise only part of this clause."),
  evidence: [{ source: "case/a", observation: "The server answered as the clause requires." }],
  observedPass: true,
});
const report = (cases: readonly string[], results: readonly AssertionResult[]) =>
  buildAssessmentReport({
    subject: { id: "Example Foundation", version: "1", limits: [] },
    plan: cases.map(item),
    results,
  });

const context: AttestationContext = {
  now: new Date("2026-12-11T00:00:00Z"),
  subject: SUBJECT,
  verifier: ed25519Verifier(
    {
      "Jane Doe, Head of Engineering, Example Foundation": key.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
    },
    undefined,
    { "Jane Doe, Head of Engineering, Example Foundation": SUBJECT.party.id }
  ),
  revokedStatementSha256: new Set(),
};
function statement(): AttestedStatement {
  const body = {
    kind: "self-signed" as const,
    requirementIds: [record.id],
    signer: "Jane Doe, Head of Engineering, Example Foundation",
    statement: "The statement part of this clause holds.",
    issuedAt: "2026-12-10T00:00:00Z",
    expiresAt: "2027-03-10T00:00:00Z",
    subjectSha256: subjectSha256(SUBJECT),
  };
  return { ...body, signature: sign(null, Buffer.from(statementPayload(body)), key.privateKey).toString("base64") };
}

describe("a statement for the statement-scoped rest of an observed pass", () => {
  it("is attested apart and leaves the observed outcome, its evidence and the verdict as measured", () => {
    const base = report(["a"], [residue("a")]);
    const screened = screenAttestations(base, [statement()], context);
    assert.deepEqual(screened.slots, [{ requirementId: record.id, caseId: "a", label: "Attested, not reviewed" }]);
    const kept = screened.report.required.find(({ caseId }) => caseId === "a");
    assert.equal(kept?.outcome, "not-run");
    assert.ok(kept && "observedPass" in kept && kept.observedPass);
    assert.equal(screened.report.exitCode, base.exitCode);
    assert.deepEqual(
      screened.report.records.map(({ state, record: { id } }) => `${id}:${state}`),
      base.records.map(({ state, record: { id } }) => `${id}:${state}`)
    );
    const view = assessmentView({ ...screened.report, slots: screened.slots });
    const row = JSON.stringify(view).includes("Attested, not reviewed");
    assert.ok(row, "the view lists the attestation");
    assert.ok(
      JSON.stringify(view).includes("The server answered as the clause requires."),
      "observed evidence stays visible"
    );
  });

  it("does not close a record that has another undecided case", () => {
    const other: AssertionResult = {
      caseId: "b",
      outcome: "not-run",
      reason: reason.control("owner-review", "No owner review."),
    };
    const screened = screenAttestations(report(["a", "b"], [residue("a"), other]), [statement()], context);
    assert.equal(screened.slots.length, 0);
    assert.deepEqual(
      screened.refused.flatMap((entry) => entry.refusals.map(({ reason: r }) => r)),
      ["executable-observation-required"]
    );
  });

  it("does not close a case that merely lacks a statement-list input, with no observed pass", () => {
    const bare: AssertionResult = {
      caseId: "a",
      outcome: "not-run",
      reason: reason.input("statement-list", "needs a list"),
    };
    const screened = screenAttestations(report(["a"], [bare]), [statement()], context);
    assert.equal(screened.slots.length, 0);
  });

  it("never turns a failed case into anything: the failure stands next to a closed residue", () => {
    const failed: AssertionResult = {
      caseId: "b",
      outcome: "fail",
      detail: "The server answered 500.",
      evidence: [{ source: "case/b", observation: "500" }],
    };
    const screened = screenAttestations(report(["a", "b"], [residue("a"), failed]), [statement()], context);
    assert.equal(screened.report.required.find(({ caseId }) => caseId === "b")?.outcome, "fail");
    assert.equal(screened.report.exitCode, 1);
  });
});

describe("the plan keeps the observed pass when a clause's rest is statement-scoped", () => {
  it("turns a passing case under a statement-scoped clause into a residue that carries the pass", () => {
    const planItem: AssertionPlanItem = {
      caseId: "a@4.11-2",
      requirement: record,
      legacy: { caseId: "a", partial: { scope: "statement", reason: "State the owner-scope path." } },
    };
    const passed: AssertionResult = {
      caseId: "a@4.11-2",
      outcome: "pass",
      evidence: [{ source: "case/a", observation: "Answered inside scope." }],
    };
    const assessed = assessPlan({
      subject: { id: "Example Foundation", version: "1", limits: [] },
      plan: { cases: [planItem] } as unknown as AssessmentPlan,
      results: [passed],
    });
    const [kept] = assessed.required;
    assert.equal(kept?.outcome, "not-run");
    assert.ok(kept && "observedPass" in kept && kept.observedPass);
    assert.ok(kept && "evidence" in kept && kept.evidence?.[0]?.observation === "Answered inside scope.");
  });
});
