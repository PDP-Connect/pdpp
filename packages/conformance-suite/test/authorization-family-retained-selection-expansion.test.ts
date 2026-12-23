// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const testCase = AUTHORIZATION_CASES.find(
  ({ caseId }) => caseId === "6.13-1/authorization-family-retained-selection-expansion-at-review"
);
assert.ok(testCase);

test("the declared preset, view and wildcard expand before owner choices", async () => {
  const authorization = createAuthorizationStandIn();
  const [result] = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(result?.outcome, "pass");
});

test("a declared review refusal fails 6.13-1 and keeps its exchange", async () => {
  const authorization = createAuthorizationStandIn();
  authorization.fault("6.13-1");
  const [result] = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.ok(result?.outcome === "fail");
  assert.ok(result.caseId.startsWith("6.13-1/"));
  assert.equal(result.exchanges?.[0]?.response.status, 400);
});

test("unavailable owner review leaves a named Not run input", async () => {
  const authorization = { ...createAuthorizationStandIn(), review: async () => null };
  const [result] = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.ok(result?.outcome === "not-run");
  assert.equal(result.reason.code, "fixture:authenticated-owner-review");
});
