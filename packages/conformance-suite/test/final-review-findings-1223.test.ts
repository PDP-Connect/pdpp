// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a report repeats the owner's private connection ids, a slow but correct history rebuild poisons the
// slice, or a long case loses the last step it reached.

import assert from "node:assert/strict";
import { test } from "node:test";
import { restoreCaseHistory } from "../src/harness/case-product-history.ts";
import { withControlCallLog } from "../src/harness/control-calls.ts";
import { TokenFamilyCapture } from "../src/harness/families/tokens.ts";
import { restoreStage } from "../src/harness/restore-timeline.ts";

test("the owner connection list is reported by shape, never by id", () => {
  const capture = new TokenFamilyCapture();
  capture.ownerConnectionList(200, true, ["private-connection-a", "private-connection-a", { nested: "private-value" }]);
  const said = JSON.stringify(capture);
  assert.doesNotMatch(said, /private-/u);
  assert.match(said, /connections listed=3; distinct=2/u);
});

test("a history that becomes current after many reads is handed back", async () => {
  let reads = 0;
  await restoreCaseHistory({
    readRestoreHistory: async () => ({ status: 200, body: { current: (reads += 1) > 30 } }),
    reestablishHistory: async () => ({ status: 200, body: {} }),
  }, 0);
  assert.equal(reads, 31);
});

test("a long timeline keeps the last step, and a throwing status reader does not replace the step's value", async () => {
  const trace = await withControlCallLog(async () => {
    for (let index = 0; index < 200; index += 1) await restoreStage("product-read", async () => index);
    return await restoreStage("protected-read", async () => "kept", () => { throw new Error("reader"); });
  });
  assert.equal(trace.value, "kept");
  assert.equal(trace.restoreTimeline.at(-1)?.stage, "protected-read");
  assert.equal(trace.restoreTimeline.at(-1)?.result, "returned");
});
