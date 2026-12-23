// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { stopOutcomeOf } from "../src/harness/case-stop.ts";
import { startCaseTimeLimit } from "../src/harness/case-time-limit.ts";
import { sleepUntil } from "../src/tests/lifecycle-real-expiry.ts";

test("a real-clock lifecycle wait beyond the case budget remains unobserved", async () => {
  const limit = startCaseTimeLimit("fixture-real-expiry", 250);
  try {
    await assert.rejects(
      limit.within(() => sleepUntil(Date.now() + 800)),
      (error) => stopOutcomeOf(error)?.outcome === "not-run"
    );
  } finally {
    limit.end();
  }
});
