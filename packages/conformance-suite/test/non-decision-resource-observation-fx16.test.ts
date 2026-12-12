// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { isNonDecision } from "../src/harness/http.ts";
import { Observation } from "../src/tests/resource-family-kit.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

it("classifies protocol non-decisions and leaves ordinary server errors decided", () => {
  for (const status of [0, 302, 408, 429, 502, 503, 504]) {
    assert.equal(isNonDecision(status), true, `${status}`);
  }
  for (const status of [200, 400, 401, 500, 501]) {
    assert.equal(isNonDecision(status), false, `${status}`);
  }
});

it("an unresolved resource leg makes an otherwise clean observation not-verified", () => {
  const observation = new Observation("synthetic resource observation");
  observation.unresolved("the synthetic read response");
  assert.equal(legacyOutcomeName(observation.outcome().outcome), "not-verified");
});

it("an observation with no judged exchanges cannot pass", () => {
  const observation = new Observation("optional resource observation");
  assert.equal(legacyOutcomeName(observation.outcome().outcome), "not-verified");
});

for (const status of [429, 503]) {
  it(`a needed HTTP ${status} leg is not-verified`, () => {
    const observation = new Observation("synthetic resource observation");
    const response = { status } as Parameters<typeof observation.expectResponse>[0];
    observation.expectResponse(
      response,
      false,
      "unexpected",
      "status should fail",
      "the response to the needed resource leg"
    );
    assert.equal(legacyOutcomeName(observation.outcome().outcome), "not-verified");
  });
}

it("a recorded failure wins over a later unresolved resource leg", () => {
  const observation = new Observation("synthetic resource observation");
  observation.expect(false, "unexpected", "decoded leak");
  observation.expectResponse(
    { status: 429 } as Parameters<typeof observation.expectResponse>[0],
    false,
    "unexpected",
    "later response failed",
    "the synthetic follow-up response"
  );
  assert.equal(observation.outcome().outcome, "fail");
});
