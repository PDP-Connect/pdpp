// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const RECORD = "8.L2255b";
// The `wire` copy of an exchange is the private record (a87682c53f); every public view drops it, so the leak check reads the rest.
const withoutWire = (value: unknown) => JSON.stringify(value, (key, member: unknown) => (key === "wire" ? undefined : member));
const CONTINUATION_CAPTURE = /cursor present: true/u;
const NEXT_SESSION_OBSERVED = /The next session surfaced/u;

test("late inserts are held until the next sync and a synthetic early insert fails", async () => {
  const testCase = RESOURCE_CASES.find(
    ({ caseId }) => caseId === "8.L2255b/mid-session-insert-waits-for-terminal-checkpoint"
  );
  assert.ok(testCase, "the resumed-session insertion case must be registered");
  for (const fault of [undefined, RECORD] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Isolated clean and faulty stores.
    const peer = await startResourceStandIn();
    try {
      peer.fault(fault);
      const results: readonly AssertionResult[] = await runFamilyAssertions(testCase, {
        families: { resources: peer },
      });
      assert.equal(results.length, 2);
      const result = results.find(({ caseId }) => caseId.endsWith(`@${RECORD}`));
      assert.equal(result?.outcome, fault ? "fail" : "pass");
      assert.match(JSON.stringify(result), CONTINUATION_CAPTURE);
      assert.ok(!withoutWire(result).includes("synthetic write after page one"));
      if (fault === undefined) {
        assert.match(JSON.stringify(result), NEXT_SESSION_OBSERVED);
      }
    } finally {
      await peer.close();
    }
  }
});
