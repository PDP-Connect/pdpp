// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseContext } from "../src/harness/runner.ts";
import {
  SELECTION_FIXTURE as FIXTURE,
  type SelectionDecision,
  type SelectionFixture,
  type SelectionInstanceBinding,
} from "../src/harness/selection-fixture.ts";
import { DATA_ACCESS, MINIMUM_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

const id = "AS-53/required-ineligible-stream-denies-and-optional-is-unapproved";
const scenario = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId === id);
assert.ok(scenario);
const checkedScenario = scenario;

const clientId = "synthetic-client";
const grantId = "synthetic-grant";
const chosen = "owner-selected";
const other = "owner-unchosen";
const alias = "client-scoped-alias";
const binding: SelectionInstanceBinding = {
  authority: "rs-enforcement",
  clientHandle: alias,
  clientId,
  grantId,
  ownerInstanceId: chosen,
  sourceId: FIXTURE.source,
  stream: FIXTURE.stream,
};
const main = {
  name: FIXTURE.stream,
  fields: [FIXTURE.floor, FIXTURE.minimum],
  required_fields: [FIXTURE.floor],
  instance_ids: [alias],
  time_constraint: { field: FIXTURE.timeField, type: "date", ...MINIMUM_RANGE },
};

function issued(rows: readonly object[], instanceBindings?: readonly SelectionInstanceBinding[]): SelectionDecision {
  return {
    ...(instanceBindings !== undefined && { instanceBindings }),
    outcome: {
      status: 200,
      body: {
        authorization_details: [
          {
            type: DATA_ACCESS,
            grant: {
              grant_id: grantId,
              source: { id: FIXTURE.source },
              source_declaration: { version: FIXTURE.revision },
              streams: rows,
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
}

const refused: SelectionDecision = {
  outcome: { status: 403, errorCode: "access_denied" },
};

function run(fallback: SelectionDecision, required = refused, choices: unknown[] = []) {
  // These are already-decided synthetic projections, not a network transport
  // or a fixture that manufactures a real grant or credential.
  let iteration = 0;
  const fixture: SelectionFixture = {
    clientId,
    instanceId: chosen,
    removeOptionalEligibility: () => Promise.resolve({ eligibleInstanceIds: [] }),
    submit: () => {
      const i = iteration;
      iteration += 1;
      const control = issued([main, { name: FIXTURE.optional }]);
      const decision = [control, required, fallback][i];
      assert.ok(decision, "the case should use only its original three decision observations");
      return Promise.resolve({
        outcome: { status: 200 },
        choose: (choice) => {
          choices.push(choice);
          return Promise.resolve(
            i === 1 ? { refusal: decision } : { review: { shown: {}, approve: () => Promise.resolve(decision) } }
          );
        },
      });
    },
  };
  return checkedScenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

test("AS-53 accepts a client alias when trusted same-grant evidence maps it to the selected owner instance", async () => {
  const verdicts = await Promise.all([
    run(issued([main], [binding])),
    run(issued([main], [{ ...binding, authority: "target-binding" }])),
  ]);
  assert.deepEqual(verdicts.map(({ outcome }) => outcome), ["pass", "pass"]);
});

test("AS-53 still fails a trusted mapping to a different owner instance", async () => {
  const verdict = await run(issued([main], [{ ...binding, ownerInstanceId: other }]));
  assert.equal(verdict.outcome, "fail");
  if (verdict.outcome === "fail") {
    assert.doesNotMatch(verdict.detail, /owner-selected|owner-unchosen|client-scoped-alias/u);
  }
});

test("a missing, stale, unrelated, or ambiguous mapping remains Not run with a named input", async () => {
  const examples = [
    [main, undefined],
    [{ ...main, instance_ids: [chosen] }, undefined],
    [main, [{ ...binding, grantId: "earlier-grant" }]],
    [main, [{ ...binding, clientId: "different-client" }]],
    [main, [{ ...binding, sourceId: "different-source" }]],
    [main, [{ ...binding, stream: "different-stream" }]],
    [main, [{ ...binding, clientHandle: "different-handle" }]],
    [main, [binding, { ...binding, ownerInstanceId: other }]],
  ] as const;
  const verdicts = await Promise.all(examples.map(([row, records]) => run(issued([row], records))));
  for (const verdict of verdicts) {
    assert.equal(verdict.outcome, "not-run");
    if (verdict.outcome === "not-run") {
      assert.equal(verdict.reason.code, "input:selectionFixture.instanceBindings");
    }
  }
});

test("an extra stream, extra instance, changed grant term, or missing required refusal still fails", async () => {
  const results = await Promise.all([
    run(issued([main, { name: FIXTURE.optional }], [binding])),
    run(issued([{ ...main, instance_ids: [alias, "extra"] }], [binding])),
    run(issued([{ ...main, fields: [FIXTURE.floor] }], [binding])),
    run(issued([main], [binding]), { outcome: { status: 400, errorCode: "invalid_authorization_details" } }),
  ]);
  assert.deepEqual(results.map(({ outcome }) => outcome), ["fail", "fail", "fail", "fail"]);
});

test("the owner keeps the ineligible optional stream selected, so its absence is the AS's decision", async () => {
  const choices: unknown[] = [];
  const verdict = await run(issued([main], [binding]), refused, choices);
  assert.equal(verdict.outcome, "pass");
  const names = (choice: unknown) =>
    ((choice as { streams: { name: string }[] }).streams ?? []).map(({ name }) => name);
  // choices[0] is the matched control; the refusal and the optional fallback both keep both streams.
  assert.deepEqual(names(choices[1]), [FIXTURE.stream, FIXTURE.optional]);
  assert.deepEqual(names(choices[2]), [FIXTURE.stream, FIXTURE.optional]);
});
