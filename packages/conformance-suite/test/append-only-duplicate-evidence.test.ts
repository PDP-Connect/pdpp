// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { fail, notRun, pass } from "../src/harness/runner.ts";
import { reason } from "../src/report/verdict.ts";
import { duplicatePreservationVerdict } from "../src/tests/record-operator.ts";

test("matching readback does not make unobserved duplicate history pass", () => {
  const missing = notRun(reason.fixture("duplicate-history-witness", "No retained history witness."));
  assert.equal(duplicatePreservationVerdict(pass(), missing).outcome, "not-run");
  assert.equal(duplicatePreservationVerdict(pass(), fail("A history event was observed.")).outcome, "fail");
  assert.equal(duplicatePreservationVerdict(fail("Stored record changed."), missing).outcome, "fail");
});
