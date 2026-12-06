// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenDecision } from "../src/tests/lifecycle-issuance.ts";

test("a token exchange outage is not a decided rejection", () => {
  assert.equal(tokenDecision(503, { error: "temporarily_unavailable" }), "undecided");
  assert.equal(tokenDecision(408, { error: "invalid_grant" }), "undecided");
  assert.equal(tokenDecision(429, { error: "invalid_grant" }), "undecided");
  assert.equal(tokenDecision(400, { error: "opaque custom text" }), "undecided");
});

test("a decoded token payload wins even on an error; a known error can decide refusal", () => {
  assert.equal(tokenDecision(503, { refresh_token: "synthetic", error: "temporarily_unavailable" }), "issued");
  assert.equal(tokenDecision(400, { error: "invalid_grant" }), "refused");
  assert.equal(tokenDecision(200, {}), "undecided");
});
