// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { capturedExchangeEvidence, capturedExchanges } from "../src/harness/http.ts";

const SECRET = "tok_live_SECRET_VALUE";

test("a capture without the request the adapter made is not an exchange and yields no evidence", () => {
  assert.equal(capturedExchangeEvidence({ status: 200, body: { error: "invalid_request" } }), undefined);
  assert.deepEqual(capturedExchanges({ status: 200 }, undefined, null), []);
});

test("a capture with an unparseable or label-like URL yields no evidence rather than an invented request line", () => {
  assert.equal(
    capturedExchangeEvidence({ status: 200, request: { method: "POST", url: "selection: owner decision" } }),
    undefined
  );
  assert.equal(
    capturedExchangeEvidence({ status: 200, request: { method: "POST", url: "token endpoint" } }),
    undefined
  );
});

test("a capture keeps the real request line, header names and the integer status, never a value", () => {
  const evidence = capturedExchangeEvidence({
    status: 400,
    request: { method: "post", url: "https://as.example/oauth/par", headerNames: ["Content-Type", "Authorization"] },
    headers: [["set-cookie", SECRET]],
    body: JSON.stringify({ error: "invalid_authorization_details", access_token: SECRET, note: SECRET }),
  });
  assert.ok(evidence);
  assert.equal(evidence.request.method, "POST");
  assert.equal(evidence.response.status, 400);
  assert.ok(evidence.request.url.startsWith("<target-origin>/"), "only the configured origin is published");
  assert.deepEqual(
    Object.keys(evidence.request.headers).sort((a, b) => a.localeCompare(b)),
    ["authorization", "content-type"]
  );
  assert.ok(!JSON.stringify(evidence).includes(SECRET), "no secret or free text may reach the evidence");
});

test("a body that is not JSON is recorded as a shape marker, not as text", () => {
  const evidence = capturedExchangeEvidence({
    status: 502,
    request: { method: "GET", url: "https://as.example/introspect" },
    body: `<html>${SECRET}</html>`,
  });
  assert.ok(evidence);
  assert.ok(!JSON.stringify(evidence).includes(SECRET));
  assert.equal(evidence.response.body, "<non-json>");
});

test("capturedExchanges keeps the recorded exchanges in order and drops the rest", () => {
  const evidence = capturedExchanges(
    { status: 200, request: { method: "GET", url: "https://rs.example/v1/streams" } },
    { status: 200 },
    { status: 403, request: { method: "POST", url: "https://as.example/introspect" } }
  );
  assert.deepEqual(
    evidence.map((entry) => [entry.request.method, entry.response.status]),
    [
      ["GET", 200],
      ["POST", 403],
    ]
  );
});

test("a request already redacted by request() on a disposable server's origin is kept as the recorded exchange", () => {
  const sent = { method: "GET", url: "<target-origin>/%3Credacted%3E/%3Credacted%3E/%3Credacted%3E/%3Credacted%3E/%3Credacted%3E" };
  const evidence = capturedExchangeEvidence({ status: 200, request: sent, body: { review: "shown" } });
  assert.ok(evidence);
  assert.equal(evidence.request.url, sent.url);
  assert.equal(evidence.response.status, 200);
  assert.equal(capturedExchanges({ status: 401, request: sent }).length, 1);
});

test("a label that merely resembles the redacted origin is still not an exchange", () => {
  assert.equal(capturedExchangeEvidence({ status: 200, request: { method: "GET", url: "<target-origin>" } }), undefined);
  assert.equal(capturedExchangeEvidence({ status: 200, request: { method: "GET", url: "target-origin/x" } }), undefined);
});
