// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { reason } from "../src/report/verdict.ts";
import { withClaimRevisionEvidence } from "../src/tests/authorization-family-review.ts";
import { observed } from "../src/tests/authorization-family-support.ts";

test("the claim record needs both the approved values and the changed revision witness", () => {
  const clear = observed("captured review", true, "exact claims agreed", "");
  const missing = { outcome: "not-run" as const, reason: reason.fixture("changed-review-revision", "Observed revision for the changed claims.") };
  assert.equal(withClaimRevisionEvidence(clear, missing).outcome, "not-run");
  const changed = observed("second review", true, "revision changed", "");
  assert.equal(withClaimRevisionEvidence(clear, changed).outcome, "pass");
});
