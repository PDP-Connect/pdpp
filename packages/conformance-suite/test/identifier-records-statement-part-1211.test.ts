// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a statement for the unmeasured part of 7.4-2b, 7-1398-5 and AS-29a hides a measured outcome, or is refused
// although the case kept its pass. The report here is built from the pairwise case's own outcomes on the stand-in (a target
// with no representative sign-in), not from a synthetic plan, and the statements are signed with a key made in this test.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { familyPlanItems, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import type { AttestationContext, AttestedStatement } from "../src/report/attestation.ts";
import { ed25519Verifier, screenAttestations, statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const IDS = ["7.4-2b", "7-1398-5", "AS-29a"] as const;
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const key = generateKeyPairSync("ed25519");
const SIGNER = "Jane Doe, Head of Engineering, Example Foundation";
const SUBJECT = {
  party: { id: "Example Foundation" },
  artifactSha256: [hex("ps"), hex("account")],
  configSha256: hex("cfg"),
};
const context: AttestationContext = {
  now: new Date("2026-12-11T00:00:00Z"),
  subject: SUBJECT,
  verifier: ed25519Verifier({ [SIGNER]: key.publicKey.export({ type: "spki", format: "pem" }).toString() }, undefined, {
    [SIGNER]: SUBJECT.party.id,
  }),
  revokedStatementSha256: new Set(),
};

function statement(requirementIds: readonly string[]): AttestedStatement {
  const body = {
    kind: "self-signed" as const,
    requirementIds,
    signer: SIGNER,
    statement: "The statement part of this clause holds.",
    issuedAt: "2026-12-10T00:00:00Z",
    expiresAt: "2027-03-10T00:00:00Z",
    subjectSha256: subjectSha256(SUBJECT),
  };
  return { ...body, signature: sign(null, Buffer.from(statementPayload(body)), key.privateKey).toString("base64") };
}

async function pairwiseReport() {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-29a/authorization-family-"));
  assert.ok(testCase);
  const { representativeSessions: _none, ...target } = createAuthorizationStandIn();
  const results = await runFamilyAssertions(testCase, { families: { authorization: target } });
  const plan = familyPlanItems(testCase).filter(({ requirement }) =>
    (IDS as readonly string[]).includes(requirement.id)
  );
  const report = buildAssessmentReport({
    subject: { id: "Example Foundation", version: "1", limits: [] },
    plan,
    results: results.filter(({ caseId }) => plan.some((item) => item.caseId === caseId)),
  });
  return report;
}

test("a statement closes the statement part of 7.4-2b, 7-1398-5 and AS-29a and leaves each observed pass as measured", async () => {
  const report = await pairwiseReport();
  const screened = screenAttestations(report, [statement(IDS)], context);
  assert.deepEqual(screened.refused, []);
  assert.deepEqual(
    screened.slots.map(({ requirementId }) => requirementId).sort((a, b) => a.localeCompare(b)),
    [...IDS].sort((a, b) => a.localeCompare(b))
  );
  for (const id of IDS) {
    const kept = screened.report.required.find(({ requirement }) => requirement.id === id);
    assert.equal(kept?.outcome, "not-run", id);
    assert.ok(kept && "observedPass" in kept && kept.observedPass === true, `${id}: the observed pass is kept`);
  }
  assert.equal(screened.report.exitCode, report.exitCode);
});

test("a statement for 7.4-2b is refused when the case did not keep an observed pass", async () => {
  const report = await pairwiseReport();
  const bare = {
    ...report,
    required: report.required.map((item) =>
      item.requirement.id === "7.4-2b" && "observedPass" in item ? { ...item, observedPass: undefined } : item
    ),
  } as typeof report;
  const screened = screenAttestations(bare, [statement(["7.4-2b"])], context);
  assert.deepEqual(screened.slots, []);
  assert.deepEqual(
    screened.refused.flatMap((entry) => entry.refusals.map(({ reason }) => reason)),
    ["executable-observation-required"]
  );
});
