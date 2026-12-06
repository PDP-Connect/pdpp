// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { v1RequiredFieldsStandIn } from "../src/harness/standins/v1-03-migrate-authorization.ts";
import { V1_03_AUTHORIZATION_CASES } from "../src/tests/v1-03-migrate-authorization.ts";

const [candidate] = V1_03_AUTHORIZATION_CASES;
assert.ok(candidate);

test("7.2-2 separates a field omitted from a decoded row from a missing row", async () => {
  assert.deepEqual(
    candidate.requirements.map(({ id }) => id),
    ["7.2-2"]
  );
  const verdict = async (fault: Parameters<typeof v1RequiredFieldsStandIn>[0]) =>
    (await runFamilyCase(candidate, { families: { authorization: v1RequiredFieldsStandIn(fault) } })).outcome;
  assert.equal(await verdict("none"), "pass");
  assert.equal(await verdict("omit-empty"), "fail");
  assert.equal(await verdict("omit-row"), "not-verified");
});
