// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const id = "6.R1091-2";

test("the purpose display proof cites the staged owner review", async () => {
  const deciding = AUTHORIZATION_CASES.find((entry) => entry.caseId === "AS-6a/authorization-family-extension-purpose");
  assert.ok(deciding);
  const record = deciding.requirements.find((candidate) => candidate.id === id);
  assert.ok(record);
  const expected = assertionId(deciding, record);
  const clean = createAuthorizationStandIn(undefined, { pushedRequests: true });
  const missing = createAuthorizationStandIn(undefined, { pushedRequests: true });
  missing.fault("6.R1091-2");
  const outcome = async (authorization: ReturnType<typeof createAuthorizationStandIn>) =>
    (await runFamilyAssertions(deciding, { families: { authorization } })).find(({ caseId }) => caseId === expected);
  const observed = await outcome(clean);
  assert.equal(observed?.outcome, "pass");
  assert.ok(observed?.evidence?.some(({ source }) => source === "OAuth authorization endpoint (GET)"));
  assert.ok(!observed?.evidence?.some(({ source }) => source === "OAuth pushed authorization request endpoint (POST)"));
  assert.equal((await outcome(missing))?.outcome, "fail");
});
