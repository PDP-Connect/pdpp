// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { findCredentialMaterial } from "../src/harness/lifecycle-wire-trace.ts";

test("rejects raw credential fields in nested archived evidence", () => {
  for (const key of ["Authorization", "client_assertion", "client-assertion", "credential", "apiKey"]) {
    assert.equal(findCredentialMaterial({ nested: { [key]: "inert-value" } }), `trace.nested.${key}`);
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
