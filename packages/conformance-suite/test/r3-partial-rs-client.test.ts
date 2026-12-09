// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { freshnessDeclarationOutcome } from "../src/tests/resource-metadata.ts";

test("an unavailable metadata exchange does not prove the freshness declaration is missing", () => {
  assert.equal(freshnessDeclarationOutcome(undefined, false), "not-verified");
  assert.equal(freshnessDeclarationOutcome({}, true), "fail");
  assert.equal(freshnessDeclarationOutcome(undefined, true), "fail");
  assert.equal(freshnessDeclarationOutcome({ pdpp_freshness_granularity_seconds: 3600 }, true), "pass");
});
