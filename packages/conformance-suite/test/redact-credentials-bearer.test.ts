// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a refusal text or a captured body is redacted so far that ordinary prose about a bearer is rewritten
// ("The bearer for this operation is optional" becoming "The Bearer [redacted] this operation is optional"), or so little
// that a bearer credential survives. A credential is removed whatever its shape in a header, a field or free text. Plain
// prose is left alone, in a text body and in the string members of a JSON body alike.

// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { redactCredentials } from "../src/harness/adapter.ts";

const PROSE = [
  "The bearer for this operation is optional",
  "A bearer is not needed to read public metadata.",
  "Bearer tokens are optional here.",
  "Send the bearer Authorization header only to the resource.",
  "Neither bearer nor DPoP proof is required",
];

const OPAQUE = "rTk3Q9xZ7vW2mN5pL8cD";
const JWT = ["eyJhbGciOiJSUzI1NiJ9", "eyJzdWIiOiJvd25lciJ9", "c2lnbmF0dXJlLXZhbHVl"].join(".");
const CREDENTIALS = [
  `Bearer ${OPAQUE}`,
  `bearer ${OPAQUE}`,
  `BEARER ${OPAQUE}`,
  "Bearer tok_live_a1b2c3",
  "Bearer abc123",
  "Bearer pdpp-test-token",
  "Bearer secretSentinel",
  `Bearer ${JWT}`,
  "Bearer abcdefghijklmnop",
];

test("plain prose about a bearer is unchanged", () => {
  for (const sentence of PROSE) {
    assert.equal(redactCredentials(sentence), sentence);
  }
});

test("plain prose inside JSON string members is unchanged, and the structure is kept", () => {
  for (const sentence of PROSE) {
    const body = JSON.stringify({ error: { code: "invalid_request", message: sentence }, hint: [sentence] });
    assert.equal(redactCredentials(body), body);
  }
});

test("a bearer credential is removed from free text, whatever its shape", () => {
  for (const credential of CREDENTIALS) {
    const output = redactCredentials(`The server refused ${credential} because it expired`);
    assert.equal(output, "The server refused Bearer [redacted] because it expired", credential);
  }
});

test("a bearer credential is removed from JSON string members too", () => {
  for (const credential of CREDENTIALS) {
    const output = redactCredentials(
      JSON.stringify({ message: `Rejected ${credential}.`, error: { code: "invalid_request" } })
    );
    assert.equal(output.includes(OPAQUE), false, output);
    assert.equal(output.includes("a1b2c3"), false, output);
    assert.equal(output.includes("pdpp-test-token"), false, output);
    assert.equal(output.includes("secretSentinel"), false, output);
    assert.equal(output.includes(JWT), false, output);
    assert.match(output, /Bearer \[redacted\]\./u);
    assert.equal((JSON.parse(output) as { error: { code: string } }).error.code, "invalid_request");
  }
});

test("a sentence's closing punctuation survives the redaction of the credential before it", () => {
  assert.equal(redactCredentials("Use Bearer abc123."), "Use Bearer [redacted].");
});

test("Authorization and Cookie headers, credential fields and JWTs are still fully redacted", () => {
  const header = redactCredentials(`Authorization: Bearer ${OPAQUE}`);
  assert.equal(header, 'Authorization: "[redacted]"');
  assert.equal(redactCredentials("Authorization: Basic dXNlcjpwYXNz"), 'Authorization: "[redacted]"');
  assert.equal(redactCredentials("authorization: bearer for"), 'Authorization: "[redacted]"');
  assert.equal(redactCredentials("Cookie: sid=sentinel-session").includes("sentinel-session"), false);
  const fields = redactCredentials(
    JSON.stringify({
      bearer: "word",
      access_token: "sentinel-access",
      cookie: "sentinel-cookie",
      error: { code: "invalid_request" },
    })
  );
  assert.equal(
    fields,
    '{"bearer":"[redacted]","access_token":"[redacted]","cookie":"[redacted]","error":{"code":"invalid_request"}}'
  );
  assert.equal(redactCredentials(`token ${JWT} was refused`).includes(JWT), false);
});
