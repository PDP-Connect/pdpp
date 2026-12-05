// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { redactCredentials } from "../src/harness/adapter.ts";
import { request } from "../src/harness/http.ts";
import { claimsDigest, evaluateWire, findCredentialMaterial } from "../src/harness/lifecycle-wire-trace.ts";

const INVALID_REQUEST = "invalid_request";

test("rejects raw credential fields in nested archived evidence", () => {
  for (const key of ["Authorization", "client_assertion", "client-assertion", "credential", "apiKey"]) {
    assert.equal(findCredentialMaterial({ nested: { [key]: "inert-value" } }), `trace.nested.${key}`);
  }
});

test("redacts free-text credentials inside JSON while retaining protocol error codes", () => {
  const output = redactCredentials('{"error":{"code":"invalid_request"},"message":"access_token=secret-value"}');
  assert.equal(output.includes("secret-value"), false);
  assert.ok(output.includes(INVALID_REQUEST));
});

test("redacts free-text and named form credentials in the same response", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response("password=first-sentinel&token=other-sentinel")) as typeof fetch;
  try {
    const response = await request("https://example.invalid", "/");
    assert.equal(response.evidence.response.body.includes("first-sentinel"), false);
    assert.equal(response.evidence.response.body.includes("other-sentinel"), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("redacts code and bearer JSON members while preserving an OAuth error code", () => {
  const output = redactCredentials(
    '{"code":"sentinel-code","bearer":"sentinel-bearer","error":{"code":"invalid_request"}}'
  );
  assert.equal(output.includes("sentinel-code"), false);
  assert.equal(output.includes("sentinel-bearer"), false);
  assert.ok(output.includes("invalid_request"));
});

test("redacts diagnostic values after JSON credential-key redaction", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({
      access_token: "opaque",
      message: "access_token=secret-value",
      error: { code: "invalid_request" },
    })) as typeof fetch;
  try {
    const response = await request("https://example.invalid", "/");
    assert.equal(response.evidence.response.body.includes("secret-value"), false);
    assert.ok(response.evidence.response.body.includes(INVALID_REQUEST));
  } finally {
    globalThis.fetch = original;
  }
});

test("rejects embedded compact tokens without echoing a token used as a field name", () => {
  const inertToken = "eyJfixture.claims.signature";
  assert.equal(findCredentialMaterial({ note: `Bearer ${inertToken}` }), "trace.note");
  assert.equal(findCredentialMaterial({ [inertToken]: "label" }), "trace");
});

test("preserves declared authorization facts, proof claims and digests", () => {
  assert.equal(
    findCredentialMaterial({
      authorization: { ownerAlias: "fixture-owner", kind: "owner", active: true, operation: "delete" },
      claims: { assertion: { aud: "https://fixture.example", exp: 100, jti: "fixture-id" } },
      tokenSha256: "a".repeat(64),
    }),
    null
  );
});

test("rejects an opaque token in a URL query or fragment, whatever the parameter case", () => {
  for (const url of [
    "https://example.invalid/query?access_token=opaque123",
    "https://example.invalid/query?a=1&Refresh-Token=opaque123",
    "https://example.invalid/query#id_token=opaque123",
    "/relative?client_secret=opaque123",
  ]) {
    assert.equal(findCredentialMaterial({ claims: { url } }), "trace.claims.url", url);
  }
  assert.equal(findCredentialMaterial({ url: "https://example.invalid/tokens?page=2&limit=5" }), null);
});

test("rejects a credential key whatever punctuation separates its words", () => {
  for (const key of ["access.token", "access token", "refresh.token", "client secret"]) {
    assert.equal(findCredentialMaterial({ nested: { [key]: 7 } }), `trace.nested.${key}`, key);
    assert.equal(findCredentialMaterial({ nested: { [key]: { inner: 1 } } }), `trace.nested.${key}`, key);
  }
  for (const url of [
    "https://example.invalid/query?access.token=opaque123",
    "https://example.invalid/query?refresh%20token=opaque123",
    "/relative?client+secret=opaque123",
  ]) {
    assert.equal(findCredentialMaterial({ claims: { url } }), "trace.claims.url", url);
  }
});

test("rejects credential-named container fields even when the value is nested", () => {
  assert.equal(findCredentialMaterial({ access_token_value: ["opaque"] }), "trace.access_token_value");
  assert.equal(findCredentialMaterial({ api_key_value: { value: "opaque" } }), "trace.api_key_value");
});

test("rejects a Bearer value in any member, not only a JWT-shaped one", () => {
  assert.equal(findCredentialMaterial({ note: "Authorization: Bearer abc123opaqueXYZ" }), "trace.note");
  assert.equal(findCredentialMaterial({ note: "uses the bearer scheme" }), null);
});

const minimalTrace = () => ({
  approvals: [],
  controls: [],
  decisions: [],
  egress: [],
  instructions: [],
  proofWindowMs: 60_000,
  provenance: { captureId: "capture-1", origin: "operator-ordinary-traffic" },
  retries: [],
  revocations: [],
});
const expected = {
  endpoint: "https://example.invalid/lifecycle",
  issuer: "https://example.invalid",
  proofWindowMs: 60_000,
};

test("reports deeply nested lifecycle evidence as a problem instead of overflowing", () => {
  let nested: unknown = "sentinel";
  for (let index = 0; index < 600; index += 1) {
    nested = [nested];
  }
  const result = evaluateWire({ ...minimalTrace(), note: nested }, expected, "revocation-retry");
  assert.ok(result.problems.some((problem) => problem.includes("maximum nesting depth")));
});

test("an extra member holding a Bearer value is refused, though unknown members are otherwise ignored", () => {
  assert.deepEqual(evaluateWire(minimalTrace(), expected, "revocation-retry").problems, []);
  const label = { ...minimalTrace(), note: "extra" };
  assert.deepEqual(evaluateWire(label, expected, "revocation-retry").problems, []);
  const nested = {
    ...minimalTrace(),
    provenance: { captureId: "c", origin: "operator-ordinary-traffic", authz: "Bearer abc123opaqueXYZ" },
  };
  assert.ok(evaluateWire(nested, expected, "revocation-retry").problems.some((p) => p.includes("credential material")));
});

test("an opaque token in a trace URL is refused before the trace is evaluated", () => {
  const claims = {
    method: "POST",
    operation: "query",
    url: "https://example.invalid/lifecycle?access_token=opaque123",
  };
  const trace = {
    ...minimalTrace(),
    decisions: [
      {
        claims,
        claimsSha256: claimsDigest(claims as never),
        clientId: "c",
        credentialId: "x",
        origin: "ordinary-request",
        receivedAt: 1,
        status: 200,
        transactionId: "t",
      },
    ],
  };
  const { problems } = evaluateWire(trace, expected, "revocation-retry");
  assert.ok(
    problems.some((p) => p.includes("credential material")),
    problems.join("|")
  );
});

test("rejects an opaque credential under a field whose name only contains a credential name", () => {
  for (const key of [
    "access_token_value",
    "authorizationHeader",
    "refreshTokenValue",
    "clientSecretValue",
    "api-key-value",
    "passwordPlaintext",
    "rawBearer",
  ]) {
    assert.equal(findCredentialMaterial({ nested: { [key]: "opaque-value" } }), `trace.nested.${key}`, key);
  }
});

test("keeps digests, identifiers and token metadata that merely contain a credential word", () => {
  assert.equal(
    findCredentialMaterial({
      tokenSha256: "a".repeat(64),
      refreshTokenDigest: "b".repeat(64),
      credentialId: "cred-1",
      recoveryCredentialId: "cred-2",
      token_type: "DPoP",
      tokenEndpoint: "https://as.example/token",
      access_token_kind: "opaque",
      authorizationDetailsCount: "2",
    }),
    null
  );
});
