import assert from "node:assert/strict";
import { test } from "node:test";
import {
  claimsDigest, evaluateWire, type LifecycleForm, type LifecycleWireTrace, type WireClaims,
} from "../src/harness/lifecycle-wire-trace.ts";

const expected = { endpoint: "https://fixture.invalid/lifecycle", issuer: "https://fixture.invalid", proofWindowMs: 120_000 };

function evaluate(
  clientType: "public" | "confidential",
  operation: "query" | "write",
  count: number | undefined,
  status = 200,
  observedForm: Partial<LifecycleForm> = {},
  group: "invalid-request" | "assertion" = "invalid-request"
) {
  const form = {
    contentType: "application/x-www-form-urlencoded",
    instructionIdPresent: false,
    ...(count !== undefined ? { grantIdCount: count } : {}),
    ...observedForm,
  } as LifecycleForm;
  const claims: WireClaims = {
    form, method: "POST", operation, url: expected.endpoint,
    ...(group === "assertion" ? { assertion: { aud: expected.issuer, jti: "synthetic-id", exp: 60_000 } } : {}),
  };
  const record = {
    transactionId: "fixture-request", clientId: "fixture-client", credentialId: "fixture-control",
    claims, claimsSha256: claimsDigest(claims),
  };
  // Inert records drive the ordinary-traffic evaluator branch; no network or deployment proof.
  const trace: LifecycleWireTrace = {
    provenance: { captureId: "synthetic-unit-only", origin: "operator-ordinary-traffic" },
    proofWindowMs: expected.proofWindowMs, approvals: [], instructions: [], retries: [], revocations: [],
    controls: [{ id: record.credentialId, clientId: record.clientId, clientType, grantIds: ["grant-a", "grant-b"], issuedAt: 1, kind: group === "assertion" ? "client-assertion" : "access" }],
    egress: [{ ...record, sentAt: 2 }],
    decisions: [{ ...record, receivedAt: 3, origin: "ordinary-request", status, ...(status === 400 ? { error: "invalid_request" } : {}) }],
  };
  const result = evaluateWire(trace, expected, group);
  assert.deepEqual(result.problems, []);
  return new Map(result.findings.map((finding) => [finding.facet, finding.state]));
}

test("an accepted public query or any write with several grants is not a valid AS decision", () => {
  for (const [client, operation] of [["public", "query"], ["public", "write"], ["confidential", "write"]] as const) {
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
  assert.notEqual(evaluate("public", "query", 2, 400).get("as-rejects-with-invalid-request:form-malformed"), "violated");
});

test("recorded report or disposition is a write even if the capture labels it query", () => {
  const observed = [
    { disposition: "delete" },
    { report: "retained", instructionIdPresent: true, reportedAt: "2026-01-01T00:00:00Z", retainedUntil: "2026-01-02T00:00:00Z" },
  ];
  for (const form of observed) {
    const invalid = evaluate("confidential", "query", 2, 200, form);
    assert.equal(invalid.get("as-rejects-with-invalid-request:form-malformed"), "violated");
    assert.equal(invalid.get("as-accepts-valid:form"), "unobserved");
    assert.equal(evaluate("confidential", "query", 1, 200, form).get("as-accepts-valid:form"), "verified");
  }
});

test("an invalid form does not become an accepted assertion control", () => {
  assert.equal(evaluate("confidential", "query", 2, 200, { disposition: "delete" }, "assertion")
    .get("as-accepts-valid:assertion"), "unobserved");
  assert.equal(evaluate("confidential", "query", 1, 200, { disposition: "delete" }, "assertion")
    .get("as-accepts-valid:assertion"), "verified");
  assert.equal(evaluate("confidential", "query", 2, 200, {}, "assertion")
    .get("as-accepts-valid:assertion"), "verified");
});
