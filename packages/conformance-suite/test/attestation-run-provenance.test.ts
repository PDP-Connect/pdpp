// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AttestationContext } from "../src/report/attestation.ts";
import { subjectSha256 } from "../src/report/attestation.ts";
import { screenAssessment, withoutStoredScreening } from "../src/report/publish.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import type { SubjectPins } from "../src/report/subject.ts";
import { handleMapsToFixtureInstance } from "../src/tests/selection-resolution.ts";

const pins: SubjectPins = {
  party: { id: "fictional-operator" },
  artifactSha256: ["a".repeat(64)],
  configSha256: "b".repeat(64),
};
const report = buildAssessmentReport({
  subject: { id: "fictional-operator", version: "1", limits: [] },
  plan: [],
  results: [],
});
const context: AttestationContext = {
  now: new Date("2026-12-01T00:00:00Z"),
  subject: pins,
  revokedStatementSha256: new Set(),
  verifier: {
    identify: () => undefined,
    verify: () => { throw new Error("No statement in this test may reach the signature verifier"); },
  },
};

test("screening requires matching recorded run pins, even with no statements", () => {
  assert.equal(screenAssessment(report, [], context).slots, undefined);
  assert.equal(screenAssessment({
    ...report, subjectPinDigest: subjectSha256({ ...pins, configSha256: "c".repeat(64) }),
  }, [], context).slots, undefined);
  assert.deepEqual(screenAssessment({ ...report, subjectPinDigest: subjectSha256(pins) }, [], context).slots, []);
});

test("reports a malformed entry by position without verifying it or changing the assessment", () => {
  const screened = screenAssessment({ ...report, subjectPinDigest: subjectSha256(pins) }, [null], context);
  assert.deepEqual(screened.slots, []);
  assert.equal(screened.refused?.[0]?.statement.signer, "Statement 1");
  assert.equal(screened.refused?.[0]?.refusals[0]?.reason, "malformed");
  assert.equal(screened.exitCode, report.exitCode);
});

test("a stored screening annotation is not fresh verification", () => {
  const unscreened = withoutStoredScreening({
    ...report, attestationScreenedAt: "2026-11-30T00:00:00Z",
    slots: [{ caseId: "case", requirementId: "req", label: "Attested, not reviewed" }],
    refused: [],
  });
  assert.equal(unscreened.attestationScreenedAt, undefined);
  assert.equal(unscreened.slots, undefined);
  assert.equal(unscreened.refused, undefined);
  assert.equal(unscreened.exitCode, report.exitCode);
});

test("a handle without an independently observed binding is undecided", () => {
  const grant = { grant_id: "grant", streams: [{ name: "stream", instance_ids: ["opaque"] }] };
  const fixture = { clientId: "client", instanceId: "instance" } as Parameters<typeof handleMapsToFixtureInstance>[1];
  assert.equal(handleMapsToFixtureInstance(grant, fixture, undefined, "stream"), undefined);
});
