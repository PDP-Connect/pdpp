// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { notRun, pass } from "../src/harness/runner.ts";
import { reason } from "../src/report/verdict.ts";
import { withRevocationStageOutcomes } from "../src/tests/lifecycle-revocation.ts";

test("AS-44 identifies which stage stopped without copying stage details", () => {
  const stopped = notRun(reason.fixture("recorded-deciding-replies", "Deciding replies required."));
  if (stopped.outcome !== "not-run") assert.fail("Expected a missing prerequisite");
  const sweep = notRun(reason.fixture("recorded-deciding-replies", "PRIVATE-SENTINEL"));
  const result = withRevocationStageOutcomes(stopped, { retry: pass(), sweep });
  assert.deepEqual(result, {
    ...stopped,
    reason: {
      ...stopped.reason,
      text: "Deciding replies required. Stage outcomes: retry=pass; sweep=not-run.",
    },
  });
  const passed = pass();
  assert.equal(withRevocationStageOutcomes(passed, { retry: passed, sweep: passed }), passed);
});
