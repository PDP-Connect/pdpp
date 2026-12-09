// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyOutcomeName } from "../src/harness/runner.ts";
import { v1BearerChallenges as examples } from "../src/harness/standins/v1-06-migrate-resources.ts";
import { judgeBearerChallenge, V1_06_RESOURCE_CASES } from "../src/tests/v1-06-migrate-resources.ts";

test("8.L2036a distinguishes a Bearer scheme from a quoted string or parameter", () => {
  assert.deepEqual(
    V1_06_RESOURCE_CASES[0]?.requirements.map(({ id }) => id),
    ["8.L2036a"]
  );
  assert.equal(judgeBearerChallenge(...examples.normal).outcome, "pass");
  assert.equal(judgeBearerChallenge(...examples.quotedOnly).outcome, "fail");
  assert.equal(judgeBearerChallenge(...examples.parameterOnly).outcome, "fail");
  assert.equal(judgeBearerChallenge(...examples.missing).outcome, "fail");
  assert.equal(legacyOutcomeName(judgeBearerChallenge(...examples.nonDecision).outcome), "not-verified");
});
