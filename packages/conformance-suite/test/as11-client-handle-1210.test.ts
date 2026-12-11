// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SelectionOutcome } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import {
  DECLARATION_SELECTION_FIXTURE as DECLARATION,
  SELECTION_FIXTURE as FIXTURE,
  type SelectionDecision,
  type SelectionFixture,
  type SelectionInstanceBinding,
} from "../src/harness/selection-fixture.ts";
import { DATA_ACCESS, MINIMUM_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

const caseUnderTest = SELECTION_RESOLUTION_CASES.find(
  ({ caseId }) => caseId === "AS-11/reject-noncanonical-compound-resource-id"
);
assert.ok(caseUnderTest);
const checkedCase = caseUnderTest;

const clientId = "synthetic-client";
const grantId = "synthetic-grant";
const stored = "stored-fixture-instance-id-that-is-long";
const handle = "client-pairwise-handle";
const canonical = JSON.stringify(DECLARATION.compound.components);

const binding: SelectionInstanceBinding = {
  authority: "rs-enforcement",
  clientHandle: handle,
  clientId,
  grantId,
  ownerInstanceId: stored,
  sourceId: FIXTURE.source,
  stream: DECLARATION.compound.stream,
};

function issued(
  resources: readonly string[],
  instanceBindings?: readonly SelectionInstanceBinding[],
  held: string = handle
): SelectionDecision {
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
              streams: [
                { name: DECLARATION.compound.stream, fields: DECLARATION.compound.key, instance_ids: [held], resources },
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
}

const denied: SelectionDecision = { outcome: { status: 403, errorCode: "access_denied" } };
const reviewed = (decision: SelectionDecision, steps: SelectionOutcome[] = []) => ({
  outcome: { status: 200 } as SelectionOutcome,
  choose: () => {
    steps.push(decision.outcome);
    return Promise.resolve({ review: { shown: {}, approve: () => Promise.resolve(decision) } });
  },
});
const submissionRefusal = {
  outcome: { status: 400, errorCode: "invalid_authorization_details" } as SelectionOutcome,
};

/** `spellings` answers the five noncanonical submissions in order; the first submission is the canonical control. */
function run(control: SelectionDecision, spellings: (index: number) => ReturnType<SelectionFixture["submit"]>) {
  let call = 0;
  const fixture: SelectionFixture = {
    clientId,
    instanceId: stored,
    compoundResource: DECLARATION.compound,
    submit: () => {
      const index = call;
      call += 1;
      return index === 0 ? Promise.resolve(reviewed(control)) : spellings(index - 1);
    },
  };
  return checkedCase.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

const refuseAll = () => Promise.resolve(submissionRefusal);

test("a client handle that differs from the stored id passes the control when it maps to the fixture instance", async () => {
  const verdict = await run(issued([canonical], [binding]), refuseAll);
  assert.equal(verdict.outcome, "pass");
});

test("with no independent mapping the control is not run rather than comparing against the stored id", async () => {
  const verdict = await run(issued([canonical]), refuseAll);
  assert.equal(verdict.outcome, "not-run");
});

test("a handle that an independent binding maps to another instance fails the control", async () => {
  const verdict = await run(issued([canonical], [{ ...binding, ownerInstanceId: "another-instance" }]), refuseAll);
  assert.equal(verdict.outcome, "fail");
});

test("a grant with no handle fails the control", async () => {
  const none = issued([canonical]);
  const body = none.outcome.body as { authorization_details: { grant: { streams: { instance_ids: string[] }[] } }[] };
  body.authorization_details[0]!.grant.streams[0]!.instance_ids = [];
  assert.equal((await run(none, refuseAll)).outcome, "fail");
});

test("a review for a noncanonical spelling that ends in deny with no grant is a refusal", async () => {
  const verdict = await run(issued([canonical], [binding]), () => Promise.resolve(reviewed(denied)));
  assert.equal(verdict.outcome, "pass");
});

test("a review for a noncanonical spelling that issues a grant fails", async () => {
  const verdict = await run(issued([canonical], [binding]), (index) =>
    Promise.resolve(index === 3 ? reviewed(issued([canonical], [binding])) : submissionRefusal)
  );
  assert.equal(verdict.outcome, "fail");
});

// Strict mode: a case that asserts instance exactness keeps the stored-id default.
const strictCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId.endsWith("unmet-required-time-minimum-denies"));
assert.ok(strictCase);

function strictRun(held: string, bindings?: readonly SelectionInstanceBinding[]) {
  const mainRow = {
    name: FIXTURE.stream,
    fields: [FIXTURE.floor, FIXTURE.minimum],
    required_fields: [FIXTURE.floor],
    instance_ids: [held],
    time_constraint: { field: FIXTURE.timeField, type: "date", ...MINIMUM_RANGE },
  };
  const control: SelectionDecision = {
    ...(bindings && { instanceBindings: bindings }),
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
              streams: [mainRow],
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
  const fixture: SelectionFixture = {
    clientId,
    instanceId: stored,
    submit: () =>
      Promise.resolve({
        outcome: { status: 200 },
        choose: () => Promise.resolve({ review: { shown: {}, approve: () => Promise.resolve(control) } }),
      }),
  };
  return strictCase?.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

const mainBinding: SelectionInstanceBinding = { ...binding, stream: FIXTURE.stream };

test("strict case: a pairwise handle with no independent binding is not run, never a pass", async () => {
  const verdict = await strictRun(handle);
  assert.equal(verdict?.outcome, "not-run");
  if (verdict?.outcome === "not-run") {
    assert.match(verdict.reason.text, /no independent instance binding/u);
  }
});

test("strict case: a handle that a binding maps to another instance does not satisfy the control", async () => {
  const verdict = await strictRun(handle, [{ ...mainBinding, ownerInstanceId: "another-instance" }]);
  assert.notEqual(verdict?.outcome, "pass");
});

test("strict case: the stored id, or a handle an independent binding maps to it, satisfies the control", async () => {
  for (const verdict of [await strictRun(stored), await strictRun(handle, [mainBinding])]) {
    // The scripted case goes on past the control; only the control's own answers are in question here.
    assert.notEqual(verdict?.outcome, "not-run");
    if (verdict?.outcome === "fail") {
      assert.doesNotMatch(verdict.detail, /did not issue the expected grant/u);
    }
  }
});
