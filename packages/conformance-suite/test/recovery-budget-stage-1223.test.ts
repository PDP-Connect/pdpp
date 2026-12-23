// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseRecoveryError, withRecoveryBudget } from "../src/harness/case-lifecycle-fence.ts";

test("expired hand-back names its current closed stage and keeps the work fenced by the abort", async () => {
  let aborted = false;
  const never = (signal: AbortSignal) => new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => {
      aborted = true;
      reject(signal.reason);
    }, { once: true });
  });
  await assert.rejects(withRecoveryBudget(never, 10, () => "adopt"), (error) =>
    error instanceof CaseRecoveryError && error.message === "adopt: timed out"
  );
  assert.equal(aborted, true);
});
