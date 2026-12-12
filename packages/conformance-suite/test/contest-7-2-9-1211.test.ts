// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderedClientIdentityCoverage } from "../src/tests/authorization-family-review.ts";

test("display coverage cannot be satisfied by name and links when another member was rendered", () => {
  const shown = { name: "Reader", logo_uri: "https://fixture.invalid/logo" };
  assert.equal(renderedClientIdentityCoverage(shown, { name: "Reader" }).ok, false);
  assert.equal(renderedClientIdentityCoverage(shown, shown).ok, true);
});
