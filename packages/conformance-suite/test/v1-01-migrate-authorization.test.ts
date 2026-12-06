// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { v1AuthorizationViewFixture } from "../src/harness/standins/v1-01-migrate-authorization.ts";
import { V1_01_AUTHORIZATION_CASES } from "../src/tests/v1-01-migrate-authorization.ts";

const [candidate] = V1_01_AUTHORIZATION_CASES;
assert.ok(candidate);

test("5.8-2 judges only its own evidence", async () => {
  assert.deepEqual(
    candidate.requirements.map(({ id }) => id),
    ["5.8-2"]
  );
  const verdict = async (...args: Parameters<typeof v1AuthorizationViewFixture>) =>
    (await runFamilyCase(candidate, { families: { authorization: v1AuthorizationViewFixture(...args) } })).outcome;
  assert.equal(await verdict("accepted"), "fail");
  assert.equal(await verdict("rejected"), "pass");
  assert.equal(await verdict("violation"), "not-verified");
  assert.equal(await verdict("rejected", "rejected"), "not-verified");
  assert.equal(await verdict("rejected", "accepted", false), "not-verified");
});
