// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SeededStream, SelectionOutcome, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { RETENTION_FORMAT_CASES } from "../src/tests/retention-format.ts";

const STREAM: SeededStream = {
  name: "entries",
  fields: ["id"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "mutable_state",
};
const CONTROL: SelectionOutcome = {
  status: 201,
  body: JSON.stringify({ request_uri: "urn:ietf:params:oauth:request_uri:1", expires_in: 60 }),
};
const CASE = RETENTION_FORMAT_CASES.find(({ caseId }) => caseId.startsWith("AS-31/"));

/** A target that accepts the valid P7D control and answers every malformed duration with `malformed`. */
function target(malformed: SelectionOutcome | null): TargetAdapter {
  return {
    submitRetentionSelection: (_request: unknown, duration: unknown) =>
      Promise.resolve(duration === "P7D" ? CONTROL : malformed),
  } as unknown as TargetAdapter;
}

async function outcomeFor(malformed: SelectionOutcome | null) {
  assert.ok(CASE);
  return (await runCase(CASE, makeContext(target(malformed), [STREAM]))).outcome;
}

it("AS-31 retention is not failed by a response that is not a decision", async () => {
  for (const status of [503, 502, 302, 307]) {
    // biome-ignore lint/performance/noAwaitInLoops: Small fixed table.
    assert.equal(await outcomeFor({ status }), "not-verified", `status ${status}`);
  }
});

it("AS-31 retention still fails an observed wrong decision", async () => {
  assert.equal(await outcomeFor(CONTROL), "fail");
  assert.equal(await outcomeFor({ status: 201 }), "not-verified");
  assert.equal(await outcomeFor({ status: 400, errorCode: "invalid_request" }), "fail");
  assert.equal(await outcomeFor({ status: 400, errorCode: "invalid_authorization_details" }), "pass");
});

it("AS-31 retention does not take a status-only 2xx as the positive control", async () => {
  assert.ok(CASE);
  for (const control of [
    { status: 200 },
    { status: 201 },
    { status: 201, body: "{}" },
    { status: 201, body: "not json" },
  ]) {
    const adapter = {
      submitRetentionSelection: (_r: unknown, duration: unknown) =>
        Promise.resolve(duration === "P7D" ? control : { status: 400, errorCode: "invalid_authorization_details" }),
    } as unknown as TargetAdapter;
    // biome-ignore lint/performance/noAwaitInLoops: Small fixed table.
    const { outcome } = await runCase(CASE, makeContext(adapter, [STREAM]));
    assert.equal(outcome, "not-verified", JSON.stringify(control));
  }
});

it("AS-31 retention keeps probing after one inconclusive duration and lets a fail win", async () => {
  assert.ok(CASE);
  const answers = (inconclusive: unknown, later: SelectionOutcome) =>
    ({
      submitRetentionSelection: (_r: unknown, duration: unknown) => {
        if (duration === "P7D") {
          return Promise.resolve(CONTROL);
        }
        if (duration === inconclusive) {
          return Promise.resolve({ status: 500 });
        }
        return Promise.resolve(
          duration === "P1Y" ? later : { status: 400, errorCode: "invalid_authorization_details" }
        );
      },
    }) as unknown as TargetAdapter;
  const accepted = await runCase(CASE, makeContext(answers("P1M", CONTROL), [STREAM]));
  assert.equal(accepted.outcome, "fail");
  const clean = await runCase(
    CASE,
    makeContext(answers("P1M", { status: 400, errorCode: "invalid_authorization_details" }), [STREAM])
  );
  assert.equal(clean.outcome, "not-verified");
});

it("AS-31 does not treat an authentication, authorization or route failure as a duration decision", async () => {
  const replies = [
    { status: 401, errorCode: "invalid_client" },
    { status: 403, errorCode: "forbidden" },
    { status: 404, errorCode: "not_found" },
  ];
  const results = await Promise.all(replies.map(outcomeFor));
  assert.deepEqual(
    results,
    replies.map(() => "not-verified")
  );
});
