// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesConfiguredIssuerInventory } from "../src/tests/resource-metadata.ts";

test("8.L2054b needs agreeing published metadata for a configured enumeration", () => {
  const issuer = "https://issuer.example";
  assert.equal(matchesConfiguredIssuerInventory([issuer], undefined), false);
  assert.equal(matchesConfiguredIssuerInventory([issuer], ["https://other.example"]), false);
  assert.equal(matchesConfiguredIssuerInventory([issuer], [issuer]), true);
});
