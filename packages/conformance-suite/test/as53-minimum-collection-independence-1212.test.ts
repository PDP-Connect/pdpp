// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-53/minimum-ignores-collection-completeness (Core 1270): the same exact-minimum approval on an empty stream, before
// and after the deployment records that stream's collection complete. A target whose decision changes with the receipt
// fails; one without the hook, or whose receipt is not of an empty complete collection, is Not run.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseContext } from "../src/harness/runner.ts";
import type { OwnerSelectionResult, SelectionDecision, SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { MINIMUM_COLLECTION_INDEPENDENCE_CASES } from "../src/tests/minimum-collection-independence.ts";
import { DATA_ACCESS, ORDINARY_INSTANT_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";

const issued: SelectionDecision = {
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
                name: FIXTURE.dateTime,
                fields: [FIXTURE.floor, FIXTURE.instantField],
                time_constraint: { field: FIXTURE.instantField, type: "date-time", ...ORDINARY_INSTANT_RANGE },
              },
            ],
            purpose_code: PURPOSE_CODE,
            client: { client_id: "synthetic-client" },
            retention: RETENTION,
            access_mode: "continuous",
          },
        },
      ],
    },
  },
};
const refused: SelectionDecision = { outcome: { status: 403, errorCode: "access_denied" } };

/** The same grant with a different minimum: the owner's window is widened by an hour. */
const otherMinimum: SelectionDecision = JSON.parse(
  JSON.stringify(issued).replace(ORDINARY_INSTANT_RANGE.until, "2026-01-01T02:00:00.000Z")
) as SelectionDecision;

function run(options: {
  afterReceipt: SelectionDecision;
  receipt?: { liveCount: number } | null;
  hook?: boolean;
  status?: (complete: boolean) => "complete" | "not-complete" | null;
  reads?: () => readonly string[];
}) {
  const [scenario] = MINIMUM_COLLECTION_INDEPENDENCE_CASES;
  assert.ok(scenario);
  let complete = false;
  const fixture: SelectionFixture = {
    clientId: "synthetic-client",
    instanceId: "owner-instance",
    countRecords: () => Promise.resolve(0),
    ...(options.hook === false
      ? {}
      : {
          recordStreamComplete: () => {
            complete = true;
            return Promise.resolve(options.receipt === undefined ? { liveCount: 0 } : options.receipt);
          },
          readStreamCompleteness: () =>
            Promise.resolve((options.status ?? ((done) => (done ? "complete" : "not-complete")))(complete)),
          ...(options.reads && { streamCompletenessReads: options.reads }),
        }),
    submit: () =>
      Promise.resolve({
        outcome: { status: 200 },
        choose: () =>
          Promise.resolve({
            review: { shown: {}, approve: () => Promise.resolve(complete ? options.afterReceipt : issued) },
          } as OwnerSelectionResult),
      }),
  };
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

test("the same grant before and after the completion receipt passes", async () => {
  assert.equal((await run({ afterReceipt: issued })).outcome, "pass");
});

test("a refusal once the stream is recorded complete fails", async () => {
  assert.equal((await run({ afterReceipt: refused })).outcome, "fail");
});

test("two approvals that issue different minima fail", async () => {
  assert.equal((await run({ afterReceipt: otherMinimum })).outcome, "fail");
});

test("a stream already served as complete before the completion is Not run", async () => {
  assert.equal((await run({ afterReceipt: issued, status: () => "complete" })).outcome, "not-run");
});

test("no readable status, or one that does not turn complete, is Not run", async () => {
  assert.equal((await run({ afterReceipt: issued, status: () => null })).outcome, "not-run");
  assert.equal((await run({ afterReceipt: issued, status: () => "not-complete" })).outcome, "not-run");
});

test("no completion hook, or no receipt of an empty complete collection, is Not run", async () => {
  assert.equal((await run({ afterReceipt: issued, hook: false })).outcome, "not-run");
  assert.equal((await run({ afterReceipt: issued, receipt: null })).outcome, "not-run");
  assert.equal((await run({ afterReceipt: issued, receipt: { liveCount: 1 } })).outcome, "not-run");
});

test("a completeness read by an isolated control is named on the row with what it read", async () => {
  const reads = ["store row absent", "store row present"];
  const verdict = await run({ afterReceipt: issued, reads: () => reads });
  assert.equal(verdict.outcome, "pass");
  assert.match(verdict.observation?.provenanceNote ?? "", /isolated control, not a deployment route: store row absent \| store row present/);
  assert.equal((await run({ afterReceipt: issued })).observation, undefined);
});
