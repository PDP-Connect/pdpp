// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { LifecycleForm, LifecycleWireTrace, WireClaims } from "../src/harness/lifecycle-wire-trace.ts";
import { claimsDigest, evaluateWire } from "../src/harness/lifecycle-wire-trace.ts";

const expected = {
  endpoint: "https://fixture.invalid/lifecycle",
  issuer: "https://fixture.invalid",
  proofWindowMs: 120_000,
};

function evaluate(
  clientType: "public" | "confidential",
  operation: "query" | "write",
  count: number | undefined,
  status = 200,
  hasDisposition = operation === "write"
) {
  const clientId = "fixture-client";
  const credentialId = "fixture-control";
  const record = (transactionId: string, grantIdCount: number | undefined, statusCode: number) => {
    const form = {
      contentType: "application/x-www-form-urlencoded",
      instructionIdPresent: false,
      ...(grantIdCount === undefined ? {} : { grantIdCount }),
      ...(hasDisposition ? { disposition: "delete" } : {}),
    } as LifecycleForm;
    const claims: WireClaims = { form, method: "POST", operation, url: expected.endpoint };
    const common = { transactionId, clientId, credentialId, claims, claimsSha256: claimsDigest(claims) };
    return {
      sent: { ...common, sentAt: 2 },
      decision: {
        ...common,
        receivedAt: 3,
        origin: "ordinary-request" as const,
        status: statusCode,
        decoded: statusCode === 200 || statusCode === 400,
        ...(statusCode === 400 ? { error: "invalid_request" } : {}),
      },
    };
  };
  const rows = [record("fixture-request", count, status)];
  if (status === 400) {
    rows.push(record("accepted-control", 1, 200));
  }
  // Inert records drive the ordinary-traffic evaluator branch; no network or deployment proof.
  const trace: LifecycleWireTrace = {
    provenance: { captureId: "synthetic-unit-only", origin: "operator-ordinary-traffic" },
    proofWindowMs: expected.proofWindowMs,
    approvals: [],
    instructions: [],
    retries: [],
    revocations: [],
    controls: [
      { id: credentialId, clientId, clientType, grantIds: ["grant-a", "grant-b"], issuedAt: 1, kind: "access" },
    ],
    egress: rows.map(({ sent }) => sent),
    decisions: rows.map(({ decision }) => decision),
  };
  const result = evaluateWire(trace, expected, "invalid-request");
  assert.deepEqual(result.problems, []);
  return new Map(result.findings.map((finding) => [finding.facet, finding.state]));
}

test("an accepted public query or any write with several grants is not a valid AS decision", () => {
  for (const [client, operation] of [
    ["public", "query"],
    ["public", "write"],
    ["confidential", "write"],
  ] as const) {
    const verdict = evaluate(client, operation, 2);
    assert.equal(verdict.get("as-rejects-with-invalid-request:form-malformed"), "violated");
    assert.equal(verdict.get("as-accepts-valid:form"), "unobserved");
  }
});

test("missing, negative and fractional counts invalidate a recorded accepted form", () => {
  for (const count of [undefined, -1, 1.5]) {
    const verdict = evaluate("confidential", "query", count);
    assert.equal(verdict.get("as-rejects-with-invalid-request:form-malformed"), "violated");
    assert.equal(verdict.get("as-accepts-valid:form"), "unobserved");
  }
});

test("single-grant writes and confidential multi-grant queries remain positive controls", () => {
  assert.equal(evaluate("confidential", "write", 1).get("as-accepts-valid:form"), "verified");
  assert.equal(evaluate("confidential", "query", 2).get("as-accepts-valid:form"), "verified");
});

test("classifies a confidential request from its form, independent of the operation label", () => {
  const mislabeledWrite = evaluate("confidential", "query", 2, 200, true);
  assert.equal(mislabeledWrite.get("as-rejects-with-invalid-request:form-malformed"), "violated");
  assert.equal(mislabeledWrite.get("as-accepts-valid:form"), "unobserved");
  const mislabeledQuery = evaluate("confidential", "write", 2, 200, false);
  assert.equal(mislabeledQuery.get("as-accepts-valid:form"), "verified");
});

test("credits isolated malformed and missing grant counts when paired with an accepted request", () => {
  assert.equal(evaluate("public", "query", 2, 400).get("as-rejects-with-invalid-request:form-malformed"), "verified");
  const zero = evaluate("public", "query", 0, 400);
  assert.equal(zero.get("as-rejects-with-invalid-request:form-missing-parameter"), "verified");
  assert.equal(zero.get("as-rejects-with-invalid-request:form-malformed"), "unobserved");
});
