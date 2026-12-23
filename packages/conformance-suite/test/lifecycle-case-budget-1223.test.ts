// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { caseEpoch } from "../src/harness/case-lifecycle-fence.ts";
import { restartStepFits, waitForCaseWallClock } from "../src/harness/case-time-limit.ts";
import { activeRestoreStage, withRestoreTimeline } from "../src/harness/restore-timeline.ts";
import { CaseStop } from "../src/harness/stop.ts";

test("a real-clock wait that cannot fit never starts a timer", async () => {
  let armed = false;
  const controller = new AbortController();
  await assert.rejects(caseEpoch.run({ id: "clock", signal: controller.signal, deadlineAt: Date.now() + 1000 }, () =>
    waitForCaseWallClock(10_000, async () => { armed = true; })
  ), (error: unknown) => error instanceof CaseStop && error.outcome.reason.code === "input:real-wait");
  assert.equal(armed, false);
});

test("a started clock wait inherits cancellation and names its closed stage", async () => {
  const controller = new AbortController();
  const observed = await withRestoreTimeline(async () => caseEpoch.run({
    id: "clock", signal: controller.signal, deadlineAt: Date.now() + 60_000,
  }, async () => {
    await assert.rejects(waitForCaseWallClock(1000, async (_ms, signal) => {
      assert.equal(signal, controller.signal);
      assert.equal(activeRestoreStage(), "clock-step");
      controller.abort(new Error("test reason"));
      signal?.throwIfAborted();
    }), /test reason/u);
  }));
  assert.equal(observed.restoreTimeline[0]?.stage, "clock-step");
  assert.equal(observed.restoreTimeline[0]?.result, "threw");
  assert.doesNotMatch(JSON.stringify(observed.restoreTimeline), /test reason/u);
});

test("a next restart leg is refused against measured cost without weakening the existing case limit", () => {
  const controller = new AbortController();
  const fits = caseEpoch.run({ id: "leg", signal: controller.signal, deadlineAt: Date.now() + 95_000 }, () =>
    [restartStepFits(0, 20_000), restartStepFits(0, 80_000)]
  );
  assert.deepEqual(fits, [true, false]);
});
