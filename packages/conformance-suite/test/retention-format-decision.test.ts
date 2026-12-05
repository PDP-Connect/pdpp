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
const CASE = RETENTION_FORMAT_CASES.find(({ caseId }) => caseId.startsWith("AS-31/"));

/** A target that accepts the valid P7D control and answers every malformed duration with `malformed`. */
function target(malformed: SelectionOutcome | null): TargetAdapter {
  return {
    submitRetentionSelection: (_request: unknown, duration: unknown) =>
      Promise.resolve(duration === "P7D" ? { status: 201 } : malformed),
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
  assert.equal(await outcomeFor({ status: 201 }), "fail");
  assert.equal(await outcomeFor({ status: 400, errorCode: "invalid_request" }), "fail");
  assert.equal(await outcomeFor({ status: 400, errorCode: "invalid_authorization_details" }), "pass");
});
