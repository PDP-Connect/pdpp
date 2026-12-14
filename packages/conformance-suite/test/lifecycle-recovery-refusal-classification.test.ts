// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyRecoveryRefusal } from "../src/tests/lifecycle-recovery.ts";

test("only a decisive, generic OAuth error shows recovery refusal", () => {
  const fixtureId = "fixture-grant-example";
  const named = [fixtureId];
  const body = { error: "invalid_authorization_details" };
  assert.equal(classifyRecoveryRefusal({ status: 400, body }, named), "refused");
  assert.equal(classifyRecoveryRefusal({ status: 422, body }, named), "refused");

  for (const status of [0, 408, 429, 500, 503]) {
    assert.equal(classifyRecoveryRefusal({ status, body }, named), "undecided");
  }
  assert.equal(classifyRecoveryRefusal({ status: 302, body }, named), "refused");
  assert.equal(classifyRecoveryRefusal({ status: 302, body: { error: "access_denied" } }, named), "wrong");
  assert.equal(classifyRecoveryRefusal({ status: 302, body: {} }, named), "wrong");
  assert.equal(classifyRecoveryRefusal({ status: 307, body }, named), "wrong");
  assert.equal(classifyRecoveryRefusal({ status: 422, body: { error: "invalid_request" } }, named), "wrong");
  assert.equal(classifyRecoveryRefusal({ status: 200, body }, named), "wrong");
  assert.equal(classifyRecoveryRefusal({ status: 503, body, review: {} }, named), "wrong");
  assert.equal(classifyRecoveryRefusal({ status: 422, body, approve: true }, named), "wrong");

  const disclosure = { ...body, error_description: fixtureId };
  assert.equal(classifyRecoveryRefusal({ status: 422, body: disclosure }, named), "wrong");
  assert.equal(classifyRecoveryRefusal({ status: 429, body: disclosure }, named), "wrong");
});
