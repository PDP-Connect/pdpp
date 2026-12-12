// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import {
  SELECTION_FIXTURE as FIXTURE,
  type SelectionDecision,
  type SelectionFixture,
  type SelectionInstanceBinding,
} from "../src/harness/selection-fixture.ts";
import { DATA_ACCESS, DATE_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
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
  fields: [FIXTURE.floor, FIXTURE.minimum, FIXTURE.removable],
  required_fields: [FIXTURE.floor],
  instance_ids: [alias],
  time_constraint: { field: FIXTURE.timeField, type: "date", ...DATE_RANGE },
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

// Core does not require a handle-to-instance mapping (2d70eea39f): without a usable one, the grant's omission of the
// ineligible stream decides. A mapping that names this grant and handle still catches a different instance (above).
test("a missing, stale, unrelated, or ambiguous mapping does not decide the instance, so the omitted stream decides", async () => {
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
    assert.equal(verdict.outcome, "pass");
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

test("the owner approves each review as presented, so the optional stream's absence is the AS's decision", async () => {
  const choices: unknown[] = [];
  const verdict = await run(issued([main], [binding]), refused, choices);
  assert.equal(verdict.outcome, "pass");
  // choices[0] is the matched control; the refusal and the optional fallback are approved as presented too.
  assert.deepEqual(choices, [undefined, undefined, undefined]);
});

// Each step of the record (control, required-ineligible arm, optional fallback) is run on its own, so an owner review the
// product answers with a 4xx names the step that produced it.
function runWithReviewRefusedAt(step: number) {
  let iteration = 0;
  const fixture: SelectionFixture = {
    clientId,
    instanceId: chosen,
    removeOptionalEligibility: () => Promise.resolve({ eligibleInstanceIds: [] }),
    submit: () => {
      const i = iteration;
      iteration += 1;
      return Promise.resolve({
        outcome: { status: 200 },
        choose: () => {
          if (i === step) {
            return Promise.reject(
              new ProductAnswer("authorization.review", {
                status: 400,
                body: { error: "access_denied", error_description: "stream is required and not eligible" },
                request: { method: "GET", url: "https://target.example/review" },
              })
            );
          }
          const decision = i === 0 ? issued([main, { name: FIXTURE.optional }]) : refused;
          return Promise.resolve(
            i === 1 ? { refusal: decision } : { review: { shown: {}, approve: () => Promise.resolve(decision) } }
          );
        },
      });
    },
  };
  return checkedScenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

test("AS-53 fails by observation when the required-ineligible arm's owner review answers 400, and names that step", async () => {
  const verdict = await runWithReviewRefusedAt(1);
  assert.equal(verdict.outcome, "fail");
  if (verdict.outcome === "fail") {
    assert.match(verdict.detail, /required-ineligible arm/u);
    assert.match(verdict.detail, /HTTP 400 access_denied/u);
  }
});

test("AS-53 does not judge the arms when the matched control's owner review answers 400, and names the control", async () => {
  const verdict = await runWithReviewRefusedAt(0);
  assert.equal(verdict.outcome, "inconclusive");
  if (verdict.outcome === "inconclusive") {
    assert.match(verdict.reason.text, /control/u);
  }
});

test("AS-53 fails when the optional fallback's owner review answers 400, and names that step", async () => {
  const verdict = await runWithReviewRefusedAt(2);
  assert.equal(verdict.outcome, "fail");
  if (verdict.outcome === "fail") {
    assert.match(verdict.detail, /optional fallback/u);
  }
});
