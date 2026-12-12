// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { reason } from "../src/report/verdict.ts";
import { judgeAttributedClaimsRegister } from "../src/tests/authorization-family-review.ts";
import { observed } from "../src/tests/authorization-family-support.ts";

test("AS-7b-mn needs a separate register as well as attribution", () => {
  const attribution = observed("Owner review", true, "Attributed to the requester.", "No attribution.");
  const missing = { outcome: "not-run" as const, reason: reason.fixture("claim-register", "A bound register reading.") };
  assert.notEqual(judgeAttributedClaimsRegister(attribution, missing).outcome, "pass");
  const separate = observed("Rendered owner review", true, "Claims are in their own register.", "Claims are mixed.");
  assert.equal(judgeAttributedClaimsRegister(attribution, separate).outcome, "pass");
  const mixed = observed("Rendered owner review", false, "Claims are in their own register.", "Claims are mixed.");
  assert.equal(judgeAttributedClaimsRegister(attribution, mixed).outcome, "fail");
});
