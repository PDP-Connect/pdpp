// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type {
  AsDecision,
  CredentialControl,
  LifecycleForm,
  LifecycleWireTrace,
  WireClaims,
  WireFinding,
} from "../src/harness/lifecycle-wire-trace.ts";
import { claimsDigest, evaluateWire } from "../src/harness/lifecycle-wire-trace.ts";

const ENDPOINT = "https://example.invalid/lifecycle";
const ISSUER = "https://example.invalid";
const DISABLED_AT = 2000;

// Inert sanitized metadata only: digests and labels, no network and no
// actual credentials.
function control(overrides: Partial<CredentialControl> = {}): CredentialControl {
  return {
    clientId: "client-1",
    clientType: "public",
    grantIds: ["grant-1"],
    id: "credential-disabled",
    issuedAt: 1000,
    kind: "access",
    tokenSha256: "0".repeat(64),
    ...overrides,
  };
}

const disabledControl = () => control({ disabledAt: DISABLED_AT });

const activeControl = (overrides: Partial<CredentialControl> = {}): CredentialControl =>
  control({ id: "credential-active", tokenSha256: "1".repeat(64), ...overrides });

function decision(args: {
  clientId?: string;
  credentialId: string;
  error?: string;
  form?: LifecycleForm;
  receivedAt: number;
  status: number;
  transactionId: string;
}): AsDecision {
  const claims: WireClaims = {
    ...(args.form ? { form: args.form } : {}),
    method: "POST",
    operation: "query",
    url: ENDPOINT,
  };
  return {
    claims,
    claimsSha256: claimsDigest(claims),
    clientId: args.clientId ?? "client-1",
    credentialId: args.credentialId,
    ...(args.error ? { error: args.error } : {}),
    origin: "ordinary-request",
    receivedAt: args.receivedAt,
    status: args.status,
    transactionId: args.transactionId,
  };
}

const disabledRefusal = (form?: LifecycleForm): AsDecision =>
  decision({
    credentialId: "credential-disabled",
    error: "invalid_token",
    ...(form ? { form } : {}),
    receivedAt: DISABLED_AT + 1000,
    status: 401,
    transactionId: "tx-disabled-refusal",
  });

const acceptedControl = (overrides: Partial<Parameters<typeof decision>[0]> = {}): AsDecision =>
  decision({
    credentialId: "credential-active",
    receivedAt: DISABLED_AT + 500,
    status: 200,
    transactionId: "tx-accepted-control",
    ...overrides,
  });

// One unrelated form defect: an unknown token type hint value.
const unrelatedDefectForm: LifecycleForm = {
  contentType: "application/x-www-form-urlencoded",
  grantIdCount: 1,
  instructionIdPresent: false,
  tokenTypeHint: "not-a-hint",
};

function evaluate(controls: readonly CredentialControl[], decisions: readonly AsDecision[]): WireFinding {
  const trace: LifecycleWireTrace = {
    approvals: [],
    controls,
    decisions,
    egress: decisions.map((row) => ({
      claims: row.claims,
      claimsSha256: row.claimsSha256,
      clientId: row.clientId,
      credentialId: row.credentialId,
      sentAt: row.receivedAt,
      transactionId: row.transactionId,
    })),
    instructions: [],
    proofWindowMs: 60_000,
    provenance: { captureId: "capture-1", origin: "operator-ordinary-traffic" },
    retries: [],
    revocations: [],
  };
  const expected = { endpoint: ENDPOINT, issuer: ISSUER, proofWindowMs: 60_000 };
  const evaluation = evaluateWire(trace, expected, "disabled-token");
  assert.deepEqual(evaluation.problems, []);
  assert.equal(evaluation.findings.length, 1);
  const [finding] = evaluation.findings;
  assert.ok(finding);
  assert.equal(finding.facet, "disabled-never-presented-token-is-refused");
  return finding;
}

test("a disabled credential refused with an unrelated defect stays unobserved", () => {
  const finding = evaluate(
    [disabledControl(), activeControl()],
    [disabledRefusal(unrelatedDefectForm), acceptedControl()]
  );
  assert.equal(finding.state, "unobserved");
  assert.ok(finding.detail.includes("unrelated proof or form defect"));
});

test("a clean disabled refusal without a positive control stays unobserved", () => {
  const finding = evaluate([disabledControl()], [disabledRefusal()]);
  assert.equal(finding.state, "unobserved");
  assert.ok(finding.detail.includes("no accepted defect-free request"));
});

test("a positive control for another client or credential kind does not verify", () => {
  const otherClient = evaluate(
    [disabledControl(), activeControl({ clientId: "client-2" })],
    [disabledRefusal(), acceptedControl({ clientId: "client-2" })]
  );
  assert.equal(otherClient.state, "unobserved");

  const otherKind = evaluate(
    [disabledControl(), activeControl({ kind: "refresh" })],
    [disabledRefusal(), acceptedControl()]
  );
  assert.equal(otherKind.state, "unobserved");
});

test("a clean disabled refusal beside a matching positive control verifies", () => {
  const finding = evaluate([disabledControl(), activeControl()], [disabledRefusal(), acceptedControl()]);
  assert.equal(finding.state, "verified");
});

test("an accepted disabled credential remains a violation", () => {
  const finding = evaluate(
    [disabledControl(), activeControl()],
    [
      decision({
        credentialId: "credential-disabled",
        receivedAt: DISABLED_AT + 1000,
        status: 200,
        transactionId: "tx-disabled-accepted",
      }),
      acceptedControl(),
    ]
  );
  assert.equal(finding.state, "violated");
});
