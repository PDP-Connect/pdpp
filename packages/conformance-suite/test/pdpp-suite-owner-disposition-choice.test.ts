// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

test("the owner is offered keep and delete with neither selected before confirmation", async () => {
  const probe = AUTHORIZATION_CASES.find(
    ({ caseId }) => caseId === "7.15-10/authorization-family-owner-ending-disposition-choice"
  );
  assert.ok(probe);
  const authorization = createAuthorizationStandIn();
  const clean = await runLegacyFamilyCase(probe, { families: { authorization } });
  assert.equal(clean.outcome, "pass");
  authorization.fault("7.15-10");
  assert.equal((await runLegacyFamilyCase(probe, { families: { authorization } })).outcome, "fail");
  const { narrowing: _omitted, ...withoutReview } = authorization;
  assert.equal(
    (await runLegacyFamilyCase(probe, { families: { authorization: withoutReview } })).outcome,
    "not-verified"
  );
});
