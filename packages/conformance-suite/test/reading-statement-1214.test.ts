// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a reading of product text passes as if it were an observation, or a signature outlives the words it was
// made for. A case that captured text it cannot judge leaves the record waiting for a statement (`statement pending`).
// A statement closes that slot (`attested`) only when it names the digest of every exact text the run captured; a changed
// text, a missing digest or an unsigned digest closes nothing. Keys are generated here; no real key appears.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";
import type { AttestationContext, AttestedStatement } from "../src/report/attestation.ts";
import { ed25519Verifier, screenAttestations, statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import { readingOf, readingSha256 } from "../src/report/readings.ts";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const key = generateKeyPairSync("ed25519");
const SIGNER = "Jane Doe, Head of Engineering, Example Foundation";
const SUBJECT = { party: { id: "Example Foundation" }, artifactSha256: [hex("ps"), hex("account")], configSha256: hex("cfg") };
const record = requirementRecord("6.R1069-2");
assert.notEqual(record.evidenceMethod, "signed-statement");

const SECTION = readingOf("data-container", "data: Your server will share these streams.", "Is the data category kept apart?");
const OTHER = readingOf("claim-register", "client-claims: The app says it is careful.", "Are the claims shown apart?");

const waiting = (caseId: string, ...readings: ReturnType<typeof readingOf>[]): AssertionResult => ({
  caseId,
  outcome: "not-run",
  reason: reason.input("statement-list", "A reading of the captured text."),
  evidence: [{ source: "final review capture", observation: "The final review was captured." }],
  observedPass: true,
  readings,
});
const item = (caseId: string): AssertionPlanItem => ({ caseId, requirement: record });
const report = (...results: AssertionResult[]) =>
  buildAssessmentReport({
    subject: { id: "Example Foundation", version: "1", limits: [] },
    plan: results.map(({ caseId }) => item(caseId)),
    results,
  });
const context: AttestationContext = {
  now: new Date("2026-12-11T00:00:00Z"),
  subject: SUBJECT,
  verifier: ed25519Verifier({ [SIGNER]: key.publicKey.export({ type: "spki", format: "pem" }).toString() }, undefined, {
    [SIGNER]: SUBJECT.party.id,
  }),
  revokedStatementSha256: new Set(),
};
function statement(readings: readonly string[] | undefined): AttestedStatement {
  const body = {
    kind: "self-signed" as const,
    requirementIds: [record.id],
    signer: SIGNER,
    statement: "I read the captured text and it keeps the data category apart.",
    issuedAt: "2026-12-10T00:00:00Z",
    expiresAt: "2027-03-10T00:00:00Z",
    subjectSha256: subjectSha256(SUBJECT),
    ...(readings === undefined ? {} : { readings }),
  };
  return { ...body, signature: sign(null, Buffer.from(statementPayload(body)), key.privateKey).toString("base64") };
}
const reasons = (screened: ReturnType<typeof screenAttestations>) =>
  screened.refused.flatMap((entry) => entry.refusals.map(({ reason: why }) => why));

describe("a statement about captured product text", () => {
  it("leaves the record pending, with the observed capture kept, until a statement names the text", () => {
    const base = report(waiting("a", SECTION));
    const row = base.required.find(({ caseId }) => caseId === "a");
    assert.equal(row?.outcome, "not-run");
    const slot = base.records.find(({ record: planned }) => planned.id === record.id);
    assert.ok(slot && slot.state === "selected");
    assert.equal(slot.evidenceMode, "attested", "unsigned it is a statement pending, never observed");
    assert.equal(slot.verdict, "not-run");
  });

  it("closes the slot as attested when the statement names the digest of the captured text", () => {
    const screened = screenAttestations(report(waiting("a", SECTION)), [statement([SECTION.sha256])], context);
    assert.deepEqual(screened.slots, [{ requirementId: record.id, caseId: "a", label: "Attested, not reviewed" }]);
    assert.deepEqual(reasons(screened), []);
  });

  it("closes nothing for a statement that names no text, so a generic statement cannot cover a reading", () => {
    const screened = screenAttestations(report(waiting("a", SECTION)), [statement(undefined)], context);
    assert.equal(screened.slots.length, 0);
    assert.deepEqual(reasons(screened), ["text-changed"]);
  });

  it("closes nothing when the product now serves other words: the old digest is void", () => {
    const changed = readingOf("data-container", "data: Your server will share MORE streams.", "Is the data category kept apart?");
    assert.notEqual(changed.sha256, SECTION.sha256);
    const screened = screenAttestations(report(waiting("a", changed)), [statement([SECTION.sha256])], context);
    assert.equal(screened.slots.length, 0);
    assert.deepEqual(reasons(screened), ["text-changed"]);
  });

  it("binds the digest to the kind as well as the words", () => {
    assert.notEqual(readingSha256("data-container", "same words"), readingSha256("claim-register", "same words"));
  });

  it("closes a record that read two texts only when statements together name both", () => {
    const base = report(waiting("a", SECTION, OTHER));
    const one = screenAttestations(base, [statement([SECTION.sha256])], context);
    assert.equal(one.slots.length, 0);
    assert.deepEqual(reasons(one), ["reading-incomplete"]);
    const both = screenAttestations(base, [statement([SECTION.sha256]), statement([OTHER.sha256])], context);
    assert.equal(both.slots.length, 1);
    assert.deepEqual(reasons(both), []);
  });

  it("voids the signature when the named digests are edited after signing", () => {
    const signed = statement([SECTION.sha256]);
    const screened = screenAttestations(report(waiting("a", OTHER)), [{ ...signed, readings: [OTHER.sha256] }], context);
    assert.equal(screened.slots.length, 0);
    assert.deepEqual(reasons(screened), ["bad-signature"]);
  });

  it("leaves a statement that carries no digests valid for a record that waits for no reading", () => {
    const plain: AssertionResult = {
      caseId: "a",
      outcome: "not-run",
      reason: reason.input("statement-list", "Only the implementer can state the rest."),
      evidence: [{ source: "case", observation: "The server answered as required." }],
      observedPass: true,
    };
    const screened = screenAttestations(report(plain), [statement(undefined)], context);
    assert.equal(screened.slots.length, 1);
  });
});
