// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { caseLifecycleFence, withRecoveryBudget } from "../src/harness/case-lifecycle-fence.ts";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

for (const publishBeforeTimeout of [false, true]) {
  test(`an interrupted boot ${publishBeforeTimeout ? "after" : "before"} credential publication is drained before recovery`, async () => {
    const fence = caseLifecycleFence();
    const entered = gate();
    const finishBoot = gate();
    let product = "old";
    let context = "old";
    const inFlight = fence.enqueue("expired", async () => {
      product = "interrupted-boot";
      if (publishBeforeTimeout) context = product;
      entered.open();
      await finishBoot.promise;
      context = product; // Late adoption from the abandoned action.
    });
    await entered.promise;
    const lateQueued = fence.enqueue("expired", async () => { assert.fail("late action ran"); });
    const denied = assert.rejects(lateQueued, /fenced/);
    let recovered = false;
    const recovery = withRecoveryBudget((signal) => fence.recover("expired", signal, async () => {
      assert.equal(context, "interrupted-boot");
      product = "verified-boot";
      context = product;
      recovered = true;
    }));
    await assert.rejects(fence.enqueue("next", async () => undefined), /fenced/);
    assert.equal(recovered, false);
    finishBoot.open();
    await Promise.all([inFlight, recovery, denied]);
    await assert.rejects(fence.enqueue("expired", async () => undefined), /fenced/);
    assert.equal(await fence.enqueue("next", async () => context), "verified-boot");
  });
}

test("interrupted recovery quarantines the instance even if cleanup eventually resolves", async () => {
  const fence = caseLifecycleFence();
  const entered = gate();
  const finishCleanup = gate();
  const recovered = withRecoveryBudget((signal) => fence.recover("expired", signal, async () => {
    entered.open();
    await finishCleanup.promise;
  }, true), 20);
  const rejected = assert.rejects(recovered, /separate time budget/);
  await entered.promise;
  await rejected;
  await assert.rejects(fence.enqueue("next", async () => undefined), /fenced/);
  finishCleanup.open();
  await fence.drain();
  await assert.rejects(fence.enqueue("next", async () => undefined), /fenced/);
});
