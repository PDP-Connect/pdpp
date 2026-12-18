// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseContext } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE, type SelectionDecision } from "../src/harness/selection-fixture.ts";
import { DATA_ACCESS, ORDINARY_INSTANT_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";

const scenario = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId === "AS-53/empty-stream-permission-minimum");
assert.ok(scenario);
const checkedScenario = scenario;
const clientId = "synthetic-client";
const instanceId = "owner-selected";
const row = {
  name: FIXTURE.dateTime,
  fields: [FIXTURE.floor, FIXTURE.instantField],
  required_fields: [FIXTURE.floor],
  instance_ids: [instanceId],
  time_constraint: { field: FIXTURE.instantField, type: "date-time", ...ORDINARY_INSTANT_RANGE },
};

function issued(grant: Record<string, unknown> = {}, rows: readonly object[] = [row]): SelectionDecision {
  return {
    outcome: {
      status: 200,
      body: {
        authorization_details: [
          {
            type: DATA_ACCESS,
            grant: {
              grant_id: "g",
              source: { id: FIXTURE.source },
              source_declaration: { version: FIXTURE.revision },
              streams: rows,
              purpose_code: PURPOSE_CODE,
              client: { client_id: clientId },
              retention: RETENTION,
              access_mode: "continuous",
              ...grant,
            },
          },
        ],
      },
    },
  };
}

function run(decision: SelectionDecision, count: number | null = 0) {
  const fixture = {
    clientId,
    instanceId,
    countRecords: () => Promise.resolve(count),
    submit: () =>
      Promise.resolve({
        outcome: { status: 200 },
        choose: () => Promise.resolve({ review: { shown: {}, approve: () => Promise.resolve(decision) } }),
      }),
  };
  return checkedScenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as unknown as CaseContext);
}

test("an empty stream that still issues the exact narrowed selection passes", async () => {
  assert.equal((await run(issued())).outcome, "pass");
});

test("terms the case does not concern (retention, access mode, purpose text) cannot fail it", async () => {
  const verdict = await run(
    issued({ retention: { max_duration: "P1D", on_expiry: "delete" }, access_mode: "single_use", purpose_code: "other" })
  );
  assert.equal(verdict.outcome, "pass");
});

test("a refusal on the empty stream fails, and a changed stream row fails", async () => {
  const refused: SelectionDecision = { outcome: { status: 403, errorCode: "access_denied" } };
  assert.equal((await run(refused)).outcome, "fail");
  assert.equal((await run(issued({}, [{ ...row, fields: [FIXTURE.floor] }]))).outcome, "fail");
});

test("a 503 or 429 answer decides nothing", async () => {
  for (const status of [503, 429]) {
    assert.equal((await run({ outcome: { status } })).outcome, "inconclusive");
  }
});

test("a stream that is not observed empty stays Not run", async () => {
  assert.equal((await run(issued(), 3)).outcome, "not-run");
});

test("the request names only fields the date-time stream declares, as the product refuses a minimum outside the request's own fields", async () => {
  let asked: unknown;
  const fixture = {
    clientId,
    instanceId,
    countRecords: () => Promise.resolve(0),
    submit: (requests: unknown[]) => {
      asked = requests[0];
      return Promise.resolve({ outcome: { status: 200 }, choose: () => Promise.resolve({ review: { shown: {}, approve: () => Promise.resolve(issued()) } }) });
    },
  };
  await checkedScenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as unknown as CaseContext);
  const [stream] = (asked as { streams: { fields: string[]; minimum: { fields: string[] } }[] }).streams;
  assert.deepEqual(stream!.fields, [FIXTURE.instantField]);
  assert.deepEqual(stream!.minimum.fields, [FIXTURE.instantField]);
});
