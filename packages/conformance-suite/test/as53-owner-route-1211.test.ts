// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-53, a choice the owner's page does not offer (declining a required stream). The case makes that choice on the server's
// owner route (`chooseRouted`), the route a broker's own consent transport sends owner choices to, and the server's own answer
// decides it. The control arm still goes through the page's `choose`.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseContext } from "../src/harness/runner.ts";
import type { OwnerSelectionResult, SelectionDecision, SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { DATA_ACCESS, DATE_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

const clientId = "synthetic-client";
const chosen = "owner-selected";
const CASE = "AS-53/declining-required-stream-refuses-detail";

const included: SelectionDecision = {
  outcome: {
    status: 200,
    body: {
      authorization_details: [
        {
          type: DATA_ACCESS,
          grant: {
            grant_id: "synthetic-grant",
            source: { id: FIXTURE.source },
            source_declaration: { version: FIXTURE.revision },
            streams: [
              {
                name: FIXTURE.stream,
                fields: [FIXTURE.floor, FIXTURE.minimum],
                required_fields: [FIXTURE.floor],
                instance_ids: [chosen],
                time_constraint: { field: FIXTURE.timeField, type: "date", ...DATE_RANGE },
              },
            ],
            purpose_code: PURPOSE_CODE,
            client: { client_id: clientId },
            retention: RETENTION,
            access_mode: "continuous",
          },
        },
      ],
    },
  },
};
const refused: SelectionDecision = { outcome: { status: 403, errorCode: "access_denied" } };

/** The page carries the control arm and cannot carry the declined stream (`choose` answers null); the route answers it. */
function run(routedAnswer: OwnerSelectionResult | undefined) {
  const scenario = SELECTION_RESOLUTION_CASES.find((candidate) => candidate.caseId === CASE);
  assert.ok(scenario, CASE);
  let submissions = 0;
  const routedChoices: unknown[] = [];
  const fixture: SelectionFixture = {
    clientId,
    instanceId: chosen,
    submit: () => {
      const arm = submissions;
      submissions += 1;
      return Promise.resolve({
        outcome: { status: 200 },
        choose: () =>
          Promise.resolve(arm === 0 ? ({ review: { shown: {}, approve: () => Promise.resolve(included) } } as OwnerSelectionResult) : null),
        ...(routedAnswer
          ? {
              chooseRouted: (choice?: unknown) => {
                routedChoices.push(choice);
                return Promise.resolve(routedAnswer);
              },
            }
          : {}),
      });
    },
  };
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext).then((verdict) => ({ verdict, routedChoices }));
}

test("the declined required stream is made on the server's owner route, and its refusal passes", async () => {
  const { verdict, routedChoices } = await run({ refusal: refused });
  assert.equal(verdict.outcome, "pass");
  assert.equal(routedChoices.length, 1);
});

test("a grant the server issues for the declined required stream fails", async () => {
  const { verdict } = await run({ review: { shown: {}, approve: () => Promise.resolve(included) } });
  assert.equal(verdict.outcome, "fail");
});

test("a surface with no owner route still stops as a control the page does not offer", async () => {
  const { verdict } = await run(undefined);
  assert.equal(verdict.outcome, "not-run");
});
