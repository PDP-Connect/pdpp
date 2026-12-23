// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1828 (7.23-29): the AS shows the owner whether each terminal event is pending or recorded. The history-loss case
// reads the owner's view during the loss (pending) and, once history is back and the delete applied, again (recorded
// or later). A view that keeps showing the applied delete as pending, or drops it, no longer passes.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { LifecycleOwnerView } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

realExpiry.lifetimeMs = 3200;
realExpiry.marginMs = 600;

type Row = LifecycleOwnerView["grants"][number];

async function historyLoss(afterRestore: (row: Row) => Row | undefined) {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/D4-history-loss-pends-owner-action-and-fails-closed")
  );
  assert.ok(scenario);
  let restored = false;
  let readsAfterRestore = 0;
  const result = await runCase(
    scenario,
    makeContext(
      lifecycleTarget((fixture) => {
        const { ownerReview, restoreAuthoritativeHistory } = fixture;
        assert.ok(ownerReview && restoreAuthoritativeHistory);
        return {
          async restoreAuthoritativeHistory() {
            await restoreAuthoritativeHistory();
            restored = true;
          },
          async ownerReview(...args) {
            const review = await ownerReview(...args);
            if (!restored) return review;
            readsAfterRestore += 1;
            return { ...review, grants: review.grants.flatMap((row) => afterRestore(row) ?? []) };
          },
        };
      }),
      []
    )
  );
  return { readsAfterRestore, outcome: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
}

it("7.23-29: the owner view after restore shows the applied delete as recorded, so the case passes", async () => {
  const seen = await historyLoss((row) => row);
  assert.equal(seen.readsAfterRestore, 1);
  assert.equal(seen.outcome, "pass", seen.detail);
});

it("7.23-29: an applied delete still shown as pending after restore fails", async () => {
  const seen = await historyLoss((row) => ({ ...row, stage: "pending" }));
  assert.equal(seen.outcome, "fail", seen.detail);
  assert.match(seen.detail, /showed the event as pending, not recorded/u);
});

it("7.23-29: an applied delete missing from the owner view after restore fails", async () => {
  const seen = await historyLoss(() => undefined);
  assert.equal(seen.outcome, "fail", seen.detail);
  assert.match(seen.detail, /showed the event as absent, not recorded/u);
});
