// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const PRIVATE_VALUES = /fixture-client|old grant's terms|delete its old copy/u;

test("both narrowing consequences are shown while the original grant is active", async () => {
  const probe = AUTHORIZATION_CASES.find(
    ({ caseId }) => caseId === "P3-1/authorization-family-prefinal-narrowing-disposition-effects"
  );
  assert.ok(probe);
  const authorization = createAuthorizationStandIn();
  const run = () => runFamilyCase(probe, { families: { authorization } });
  const clean = await run();
  assert.equal(clean.outcome, "pass");
  assert.doesNotMatch(JSON.stringify(clean), PRIVATE_VALUES);
  authorization.fault("P3-1");
  assert.equal((await run()).outcome, "fail");
  authorization.fault("AS-46a");
  assert.equal((await run()).outcome, "fail");
});
