// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientRequest } from "../src/harness/client-adapter.ts";
import { evaluateWire } from "../src/harness/lifecycle-wire-trace.ts";
import { peerLifecycleTrace } from "../src/harness/peer-lifecycle-trace.ts";

const ISSUER = "http://127.0.0.1:9";
const PATH = "/lifecycle/one";

const lifecycleRequest = (body: string, authorization?: string): ClientRequest => ({
  headers: { "content-type": "application/x-www-form-urlencoded", ...(authorization ? { authorization } : {}) },
  method: "POST",
  path: PATH,
  query: {},
  rawBody: body,
  receivedAtMs: performance.now(),
  responseStatus: 200,
});

const traceOf = (clientType: "public" | "confidential", ...requests: ClientRequest[]) =>
  peerLifecycleTrace({
    clientId: "client",
    clientType,
    grantIds: ["grant-1"],
    issuedAtMs: performance.now() - 1000,
    issuer: ISSUER,
    label: "unit",
    lifecyclePath: PATH,
    requests,
    ...(clientType === "confidential" ? { registeredAuthMethod: "client_secret_basic" } : {}),
  });

const facets = (trace: ReturnType<typeof traceOf>, group: "client-request-shape" | "client-authentication") => {
  const { configuration } = trace;
  assert.ok(configuration);
  const evaluation = evaluateWire(trace, { ...configuration, proofWindowMs: trace.proofWindowMs }, group);
  assert.deepEqual(evaluation.problems, []);
  return Object.fromEntries(evaluation.findings.map(({ facet, state }) => [facet, state]));
};

test("a peer record of a public client naming one grant verifies the grant duty and carries no credential", () => {
  const trace = traceOf("public", lifecycleRequest("grant_id=grant-1&token=secret-value"));
  assert.equal(trace.provenance.origin, "suite-peer-observed");
  assert.ok(!JSON.stringify(trace).includes("secret-value"));
  assert.equal(facets(trace, "client-request-shape")["client-public-names-the-grant-once"], "verified");
});

test("a peer record of a request naming two grants fails the grant duty", () => {
  const trace = traceOf("public", lifecycleRequest("grant_id=grant-1&grant_id=grant-2&token=t"));
  assert.equal(facets(trace, "client-request-shape")["client-public-names-the-grant-once"], "violated");
});

test("a confidential client's method is read from where its credential travelled and compared with its registration", () => {
  const basic = traceOf("confidential", lifecycleRequest("grant_id=grant-1&token=t", "Basic dXNlcjpwYXNz"));
  assert.equal(
    facets(basic, "client-authentication")["client-confidential-authenticates-as-at-token-endpoint"],
    "verified"
  );
  const bare = traceOf("confidential", lifecycleRequest("grant_id=grant-1&token=t"));
  assert.equal(
    facets(bare, "client-authentication")["client-confidential-authenticates-as-at-token-endpoint"],
    "violated"
  );
});

test("an exchange the peer never answered is not evidence", () => {
  const { responseStatus: _unanswered, ...open } = lifecycleRequest("grant_id=grant-1&token=t");
  const trace = traceOf("public", open);
  assert.equal(trace.decisions.length, 0);
});
