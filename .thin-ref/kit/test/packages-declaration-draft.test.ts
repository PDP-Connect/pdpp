// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the package declaration rests on how credentials are stored, not on a single-detail refusal", () => {
  const declaration = JSON.parse(readFileSync(new URL("../statements/declarations/packages.json", import.meta.url), "utf8"));
  assert.equal(declaration.feature, "packages");
  assert.equal(declaration.evidenceMethod, "declaration");
  assert.equal(declaration.status, "ready");
  // The refusal of a two-detail request alone would not show the feature absent; the evidence must also name the single-grant
  // columns that every access token and refresh family is written to, and the one multi-grant credential and why it is not a package.
  assert.match(declaration.evidence, /would not show that no credential covers several grants/);
  for (const needle of ["pdpp-auth.ts:1181-1191", "auth-state.ts:189-201", "auth-state.ts:173-178", "lifecycle-store.ts:90-92"]) {
    assert.ok(declaration.evidence.includes(needle), `evidence names ${needle}`);
  }
  // Each listed test cites only records conditioned on a companion credential binding, so the signing guard ties them.
  assert.deepEqual(declaration.tests, [
    "legacy:AS-32/package-token-result-contains-distinct-immutable-grants",
    "legacy:AS-32/package-refresh-preserves-distinct-immutable-grants",
    "family:AS-26/token-family-shared-credential-ending",
  ]);
});
