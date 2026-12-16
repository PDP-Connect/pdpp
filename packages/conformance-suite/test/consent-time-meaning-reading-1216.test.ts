// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// 5.R879-1: the consent time field is rendered with its declared meaning. The exact declared
// sentence in the field's context passes; a paraphrase leaves a reading slot a signed statement
// naming its digest can close, mirroring AS-28c/d, instead of ending not run with no slot.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { ed25519Verifier, screenAttestations, statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import type { AttestedStatement } from "../src/report/attestation.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import type { SubjectPins } from "../src/report/subject.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("/authorization-family-consent-time-meaning-rendered"));
assert.ok(found);
const consentTimeCase = found;

function showing(html: string): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(...args) {
      const observed = await review(...args);
      return observed && { ...observed, renderedHtml: html };
    },
  };
}

async function resultFor(html: string) {
  const results = await runFamilyAssertions(consentTimeCase, { families: { authorization: showing(html) } });
  const result = results.find(({ caseId }) => caseId.endsWith("@5.R879-1")) ?? results[0];
  assert.ok(result);
  return result;
}

test("5.R879-1 passes when the rendered review states the declared meaning with the time field", async () => {
  const result = await resultFor("<section><p>statement_day: The statement's posted day.</p></section>");
  assert.equal(result.outcome, "pass");
});

test("5.R879-1 passes when the review names the time field in words beside its declared meaning", async () => {
  // The wording Vana's Account shows on its final review (run next-12161928): the field's name as words, the meaning after it.
  const result = await resultFor(
    "<section><p>Time range From April 1, 2026 (included) Up to May 1, 2026 (not included) Based on Statement day ( The statement's posted day. )</p></section>"
  );
  assert.equal(result.outcome, "pass");
});

test("5.R879-1 still does not credit the declared meaning away from the time field", async () => {
  const result = await resultFor("<section><p>Statement day is listed. Notes: The statement's posted day.</p></section>");
  assert.notEqual(result.outcome, "pass");
});

test("5.R879-1 leaves a reading slot for a paraphrase of the declared meaning", async () => {
  const result = await resultFor(
    "<section><p>The statement_day is when each statement was posted.</p><p>Unrelated wording.</p></section>"
  );
  assert.equal(result.outcome, "not-run");
  assert.ok("readings" in result && result.readings);
  assert.equal(result.readings.length, 1);
  const [reading] = result.readings;
  assert.ok(reading);
  assert.equal(reading.kind, "owner review, consent-time meaning");
  assert.match(reading.text, /statement_day is when each statement was posted/u);
  assert.match(reading.asks, /statement_day/u);
  assert.match(reading.asks, /The statement's posted day\./u);
  assert.ok("observedPass" in result && result.observedPass === true);
});

test("a signed statement naming the consent-time reading digest closes 5.R879-1 in the assessment", async () => {
  const result = await resultFor("<section><p>The statement_day is when each statement was posted.</p></section>");
  assert.ok("readings" in result && result.readings?.[0]);
  const digest = result.readings[0].sha256;
  const requirement = CORE_RECORDS.find((record) => record.id === "5.R879-1");
  assert.ok(requirement);
  const report = buildAssessmentReport({
    subject: { id: "operator-app", version: "1", limits: [] },
    plan: [{ caseId: result.caseId, requirement }],
    results: [result],
  });
  const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
  const subject: SubjectPins = {
    party: { id: "operator-app" },
    artifactSha256: [hex("image")],
    configSha256: hex("config"),
  };
  const signer = generateKeyPairSync("ed25519");
  const body = {
    signer: "Operator Inc",
    requirementIds: ["5.R879-1"],
    statement: "We read the captured consent-time wording and it conveys the declared meaning.",
    subjectSha256: subjectSha256(subject),
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2027-11-01T00:00:00Z",
    readings: [digest],
    kind: "self-signed" as const,
  };
  const statement: AttestedStatement = {
    ...body,
    signature: sign(null, Buffer.from(statementPayload(body)), signer.privateKey).toString("base64"),
  };
  const screened = screenAttestations(report, [statement], {
    now: new Date("2026-12-01T00:00:00Z"),
    subject,
    verifier: ed25519Verifier(
      { "Operator Inc": signer.publicKey.export({ type: "spki", format: "pem" }).toString() },
      undefined,
      { "Operator Inc": subject.party.id }
    ),
    revokedStatementSha256: new Set(),
  });
  assert.deepEqual(screened.accepted.map(({ closes }) => closes), [["5.R879-1"]]);
  assert.deepEqual(screened.slots.map(({ requirementId }) => requirementId), ["5.R879-1"]);
});
