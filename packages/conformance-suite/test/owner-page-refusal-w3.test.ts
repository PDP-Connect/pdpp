// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseContext } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

// What a product's owner page shows when it disables Approve for a date-time window: its own text and the page it served.
const REFUSAL = {
  reason: "Choose valid dates: the start must be before the end.",
  url: "https://account.invalid/pdpp/authorize?client_id=synthetic-client",
};

function run(caseId: string) {
  const scenario = SELECTION_RESOLUTION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(scenario, caseId);
  const fixture: SelectionFixture = {
    clientId: "synthetic-client",
    instanceId: "owner-selected",
    submit: () =>
      Promise.resolve({
        outcome: { status: 200 },
        choose: () =>
          Promise.resolve({
            review: {
              shown: {},
              approve: () => Promise.resolve({ outcome: { status: 0, ownerPageRefusal: REFUSAL } }),
            },
          }),
      }),
  } as never;
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

for (const caseId of [
  "AS-27/instant-bounds-retain-precision-and-offset",
  "AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second",
]) {
  test(`${caseId}: a page that refuses approval of a Core-valid window fails the case for review`, async () => {
    const verdict = await run(caseId);
    assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
    assert.match(verdict.detail ?? "", /fail, under review: product page disables Approve for a Core-valid request/u);
    assert.ok(verdict.detail?.includes(REFUSAL.reason) && verdict.detail.includes(REFUSAL.url));
  });
}

test("a case that needs a grant or a denial stays inconclusive when the page refuses approval", async () => {
  // This case requires a denial after the owner declines a stream: the page's refusal is neither.
  const verdict = await run("AS-53/declining-required-stream-refuses-detail");
  assert.notEqual(verdict.outcome, "fail");
  assert.notEqual(verdict.outcome, "pass");
});

// A target whose owner page cannot carry a narrowed date answers the approval with HTTP 400 invalid_request. Owner
// narrowing is a MAY (Core 1250), so a case that rests on a narrowed grant has nothing to judge.
test("a refused owner time narrowing makes a narrowed-grant case not applicable, not a fail", async () => {
  const scenario = SELECTION_RESOLUTION_CASES.find((c) => c.caseId === "AS-53/unmet-required-time-minimum-denies");
  assert.ok(scenario);
  const fixture = {
    clientId: "synthetic-client",
    instanceId: "owner-selected",
    submit: () =>
      Promise.resolve({
        outcome: { status: 200 },
        choose: () =>
          Promise.resolve({
            review: {
              shown: {},
              approve: () =>
                Promise.resolve({ outcome: { status: 400, errorCode: "invalid_request", body: { error: "invalid_request" } } }),
            },
          }),
      }),
  } as never as SelectionFixture;
  const verdict = await scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
  assert.equal(verdict.outcome, "not-applicable", JSON.stringify(verdict));
  assert.equal(verdict.applicability?.condition?.coreLine, 1250);
});
