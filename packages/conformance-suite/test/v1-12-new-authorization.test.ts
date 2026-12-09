// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyOutcomeName } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { singleGrantEnvelopeExamples as example } from "../src/harness/standins/v1-12-new-authorization.ts";
import { judgeSingleGrantEnvelope, V1_12_AUTHORIZATION_CASES } from "../src/tests/v1-12-new-authorization.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const [candidate] = V1_12_AUTHORIZATION_CASES;
assert.ok(candidate);

test("8.L2001a requires exactly one typed grant in the active one-grant control", () => {
  assert.deepEqual(
    candidate.requirements.map(({ id }) => id),
    ["8.L2001a"]
  );
  assert.equal(judgeSingleGrantEnvelope(example.matching, example.grant).outcome, "pass");
  assert.equal(judgeSingleGrantEnvelope(example.duplicate, example.grant).outcome, "fail");
  assert.equal(judgeSingleGrantEnvelope(example.noGrant, example.grant).outcome, "fail");
  assert.equal(judgeSingleGrantEnvelope(example.wrongShape, example.grant).outcome, "fail");
  assert.equal(legacyOutcomeName(judgeSingleGrantEnvelope(example.notActive, example.grant).outcome), "not-verified");
});

test("the one-grant control obtains a decision from the existing family stand-in", async () => {
  const result = await runLegacyFamilyCase(candidate, { families: { authorization: createAuthorizationStandIn() } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});
