// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionOutcome } from "../src/report/result.ts";
import {
  continuousRenewalWitness,
  issuedIntrospectionGrantMatches,
  rfc6749ErrorMatches,
} from "../src/tests/token-family.ts";

const pass: AssertionOutcome = { outcome: "pass", evidence: [{ source: "fixture", observation: "observed" }] };

test("a finite initial token is not proof of its renewed successor", () => {
  assert.equal(continuousRenewalWitness(pass, pass, undefined).outcome, "not-run");
  assert.equal(continuousRenewalWitness(pass, pass, pass).outcome, "pass");
});

test("an introspection detail has to match the independently issued grant", () => {
  const grant = { grant_id: "fixture", streams: [{ name: "records", fields: ["id"] }] };
  const detail = { type: "https://pdpp.dev/data-access", grant };
  assert.equal(issuedIntrospectionGrantMatches({}, [detail]), undefined);
  assert.equal(issuedIntrospectionGrantMatches(grant, [detail]), true);
  assert.equal(issuedIntrospectionGrantMatches(grant, [detail, detail]), false);
  assert.equal(issuedIntrospectionGrantMatches(grant, [{ ...detail, grant: { ...grant, streams: [] } }]), false);
});

test("an RFC 6749 error response needs its status, JSON shape and exact error code", () => {
  const reply = (status: number, json: unknown, contentType = "application/json") => ({
    status,
    json,
    headers: { get: (name: string) => (name === "Content-Type" ? contentType : null) },
  });
  assert.equal(rfc6749ErrorMatches(reply(400, { error: "invalid_request" }), 400, "invalid_request"), true);
  assert.equal(
    rfc6749ErrorMatches(
      reply(401, { error: "invalid_client", error_description: "bad secret", error_uri: "https://example.test/e" }),
      401,
      "invalid_client"
    ),
    true
  );
  // Faults the base malformed-only shape check passed: a wrong code on another leg, a
  // non-string optional member, and a non-JSON body.
  assert.equal(rfc6749ErrorMatches(reply(401, { error: "invalid_token" }), 401, "invalid_client"), false);
  assert.equal(
    rfc6749ErrorMatches(reply(400, { error: "invalid_request", error_description: 7 }), 400, "invalid_request"),
    false
  );
  assert.equal(
    rfc6749ErrorMatches(reply(400, { error: "invalid_request", error_uri: "" }), 400, "invalid_request"),
    false
  );
  assert.equal(
    rfc6749ErrorMatches(reply(400, { error: "invalid_request" }, "text/html"), 400, "invalid_request"),
    false
  );
  assert.equal(rfc6749ErrorMatches(reply(200, { error: "invalid_request" }), 400, "invalid_request"), false);
});
